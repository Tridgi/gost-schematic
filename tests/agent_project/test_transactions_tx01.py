"""P0 transaction gate (MCP-TXN-01): typed commands, CAS, idempotency, rollback."""
import copy
import uuid
from pathlib import Path

import pytest

from gost_schematic.agent_project import (
    AddComponentCommand,
    AttachPinToNetCommand,
    ConnectPinsCommand,
    DisconnectPinsCommand,
    MoveComponentCommand,
    ProjectError,
    ProjectService,
    RouteTwoPinsCommand,
)
from gost_schematic.agent_project.commands import command_from_dict
from gost_schematic.agent_project.contracts import SchematicProject
from gost_schematic.agent_project.trusted_import import import_six_part
from gost_schematic.core.geometry import Box, Point
from gost_schematic.model.circuit import Circuit, ComponentInstance, Net, PinRef
from gost_schematic.validation.external_wire_checks import (
    ExternalWireGraph,
    WireSegment,
)

PID = "cf26bf02-8bf1-43bf-86aa-5f6a84bbcc51"
KEY = "72f3a7e5-272e-4323-a77b-5cf1c66fe77d"


@pytest.fixture
def saved(tmp_path: Path):
    imported = import_six_part(tmp_path, project_id=PID, idempotency_key=KEY)
    return tmp_path, imported


def _service(workspace: Path) -> ProjectService:
    return ProjectService.for_workspace(workspace)


def test_add_component_transaction_happy_path(saved):
    workspace, imported = saved
    service = _service(workspace)
    head_before = imported.head
    result = service.apply_transaction(
        PID, head_before.revision, head_before.generation, str(uuid.uuid4()),
        [AddComponentCommand(part_id="resistor.fixed", reference="R9",
                             origin_um=(150000, 150000), rotation=90)],
    )
    assert result.head.generation == 2
    assert result.head.revision != head_before.revision
    assert [c.reference for c in result.project.circuit.components][-1] == "R9"
    assert result.project.circuit.components[-1].transform.rotation == 90
    # Reload cold from disk proves durability.
    reloaded = service.open_project(PID)
    assert reloaded.head == result.head
    assert [c.reference for c in reloaded.project.circuit.components][-1] == "R9"
    assert reloaded.project.revision == result.head.revision


def test_move_component_without_conductors_happy_path(saved):
    workspace, imported = saved
    service = _service(workspace)
    # Add a free component (no wires), then move it.
    added = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
        [AddComponentCommand(part_id="resistor.fixed", reference="R9",
                             origin_um=(150000, 150000), rotation=90)],
    )
    result = service.apply_transaction(
        PID, added.head.revision, added.head.generation, str(uuid.uuid4()),
        [MoveComponentCommand(reference="R9", origin_um=(180000, 160000))],
    )
    r9 = next(c for c in result.project.circuit.components if c.reference == "R9")
    assert (r9.origin.x, r9.origin.y) == (180000, 160000)
    assert r9.transform.rotation == 90
    # All other components unchanged.
    assert [c.reference for c in result.project.circuit.components][:-1] == [
        c.reference for c in imported.project.circuit.components
    ]
    other = next(c for c in result.project.circuit.components if c.reference == "R1")
    assert (other.origin.x, other.origin.y) == (20000, 20000)
    # Graph unchanged: no attached conductors were moved.
    assert len(result.project.graph.segments) == 16


def test_move_component_with_branching_nets_reroutes_tails(saved):
    workspace, imported = saved
    service = _service(workspace)
    # C3 hangs on TOP and RIGHT, both shared (branching) nets: only the pin
    # tails are re-routed, the kept topology and junctions stay put.
    result = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
        [MoveComponentCommand(reference="C3", origin_um=(111000, 91000))],
    )
    assert result.head.generation == 2
    assert result.project.graph.junctions == imported.project.graph.junctions
    c3 = next(c for c in result.project.circuit.components if c.reference == "C3")
    assert (c3.origin.x, c3.origin.y) == (111000, 91000)
    segments = [(s.net_name, (s.start.x, s.start.y), (s.end.x, s.end.y))
                for s in result.project.graph.segments]
    # RIGHT tail: a single straight run from the new pin 2 to its anchor.
    assert ("RIGHT", (120000, 91000), (120000, 80000)) in segments
    # TOP tail: a chain from the new pin 1 to the kept anchor (40000, 80000).
    chain = [seg for seg in segments if seg[0] == "TOP"]
    reached: set[tuple[int, int]] = {(102000, 91000)}
    changed = True
    while changed:
        changed = False
        for _, a, b in chain:
            if a in reached and b not in reached:
                reached.add(b)
                changed = True
            elif b in reached and a not in reached:
                reached.add(a)
                changed = True
    assert (40000, 80000) in reached
    # The rest of the model was kept: 16 original segments, 1 replaced by 2.
    assert len(result.project.graph.segments) == len(imported.project.graph.segments) + 1
    assert any(
        (s.net_name, (s.start.x, s.start.y), (s.end.x, s.end.y))
        == ("TOP", (40000, 40000), (40000, 80000))
        for s in result.project.graph.segments
    )


def test_transaction_preserves_unchanged_graph_and_strokes(saved):
    workspace, imported = saved
    service = _service(workspace)
    result = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
        [AddComponentCommand(part_id="capacitor.fixed", reference="C9",
                             origin_um=(200000, 200000))],
    )
    assert result.project.graph == imported.project.graph
    assert result.project.stroke_widths_um == imported.project.stroke_widths_um
    assert len(result.project.graph.segments) == 16


def test_conflict_revision_and_generation_failed_no_write(saved):
    workspace, imported = saved
    service = _service(workspace)
    # Advance once with a guaranteed-valid free component add.
    first = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
        [AddComponentCommand(part_id="resistor.fixed", reference="R9",
                             origin_um=(150000, 150000))],
    )
    # Second agent using stale revision+generation must get CONFLICT.
    with pytest.raises(ProjectError, match="CONFLICT"):
        service.apply_transaction(
            PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
            [AddComponentCommand(part_id="resistor.fixed", reference="R8",
                                 origin_um=(160000, 160000))],
        )
    # Even with a matching revision but wrong generation it must fail.
    with pytest.raises(ProjectError, match="CONFLICT"):
        service.apply_transaction(
            PID, first.head.revision, imported.head.generation, str(uuid.uuid4()),
            [AddComponentCommand(part_id="resistor.fixed", reference="R8",
                                 origin_um=(160000, 160000))],
        )
    # HEAD stays at the first committed state.
    final = service.open_project(PID)
    assert final.head == first.head
    assert [c.reference for c in final.project.circuit.components] == [
        *[c.reference for c in imported.project.circuit.components], "R9",
    ]


def test_idempotency_replay_returns_same_head_no_second_write(saved):
    workspace, imported = saved
    service = _service(workspace)
    key = str(uuid.uuid4())
    command = [AddComponentCommand(part_id="resistor.fixed", reference="R9",
                                   origin_um=(150000, 150000))]
    first = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation, key, command,
    )
    # Same key + same parent -> idempotent replay.
    replay = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation, key, command,
    )
    assert replay.head == first.head
    assert service.open_project(PID).head == first.head
    # Same key with *different* data -> IDEMPOTENCY_CONFLICT, no write.
    with pytest.raises(ProjectError, match="IDEMPOTENCY_CONFLICT"):
        service.apply_transaction(
            PID, imported.head.revision, imported.head.generation, key,
            [AddComponentCommand(part_id="resistor.fixed", reference="R9",
                                 origin_um=(99999, 99999))],
        )
    assert service.open_project(PID).head == first.head


def test_failed_validation_rolls_back_without_head_change(saved):
    workspace, _imported = saved
    service = _service(workspace)
    head_before = service.open_project(PID).head
    # Duplicate reference must fail validation and leave no bytes.
    with pytest.raises(ProjectError, match="REFERENCE_CONFLICT"):
        service.apply_transaction(
            PID, head_before.revision, head_before.generation, str(uuid.uuid4()),
            [AddComponentCommand(part_id="resistor.fixed", reference="R1",
                                 origin_um=(100000, 100000))],
        )
    assert service.open_project(PID).head == head_before
    # Unknown part fails during command application.
    with pytest.raises(ProjectError, match="CATALOG_PART_MISSING"):
        service.apply_transaction(
            PID, head_before.revision, head_before.generation, str(uuid.uuid4()),
            [AddComponentCommand(part_id="no.such.part", reference="R9",
                                 origin_um=(100000, 100000))],
        )
    assert service.open_project(PID).head == head_before
    # Unknown component for move fails.
    with pytest.raises(ProjectError, match="UNKNOWN_COMPONENT"):
        service.apply_transaction(
            PID, head_before.revision, head_before.generation, str(uuid.uuid4()),
            [MoveComponentCommand(reference="ZZZ", origin_um=(100000, 100000))],
        )
    assert service.open_project(PID).head == head_before


def test_connect_pins_new_net_and_merge_denied(saved):
    workspace, imported = saved
    service = _service(workspace)
    head = imported.head
    # R9 free-pin connection to C9 free-pin creates a brand new net.
    result = service.apply_transaction(
        PID, head.revision, head.generation, str(uuid.uuid4()),
        [
            AddComponentCommand(part_id="resistor.fixed", reference="R9",
                                origin_um=(150000, 150000)),
            AddComponentCommand(part_id="capacitor.fixed", reference="C9",
                                origin_um=(200000, 200000)),
        ],
    )
    head2 = result.head
    connected = service.apply_transaction(
        PID, head2.revision, head2.generation, str(uuid.uuid4()),
        [ConnectPinsCommand(
            pins=(("R9", "1"), ("C9", "1")), net_name="NEWNET",
        )],
    )
    assert "NEWNET" in {n.name for n in connected.project.circuit.nets}
    newnet = next(n for n in connected.project.circuit.nets if n.name == "NEWNET")
    assert {p.reference for p in newnet.members} == {"R9", "C9"}
    # Merging two existing different nets is refused, no write.
    with pytest.raises(ProjectError, match="NET_MERGE_DENIED"):
        service.apply_transaction(
            PID, head2.revision, head2.generation, str(uuid.uuid4()),
            [ConnectPinsCommand(pins=(("R1", "2"), ("C2", "2")))],
        )
    assert service.open_project(PID).head == connected.head


def test_connect_pins_without_net_name_denied(saved):
    workspace, imported = saved
    service = _service(workspace)
    head = imported.head
    result = service.apply_transaction(
        PID, head.revision, head.generation, str(uuid.uuid4()),
        [
            AddComponentCommand(part_id="resistor.fixed", reference="R9",
                                origin_um=(150000, 150000)),
            AddComponentCommand(part_id="capacitor.fixed", reference="C9",
                                origin_um=(200000, 200000)),
        ],
    )
    head2 = result.head
    with pytest.raises(ProjectError, match="NET_NAME_REQUIRED"):
        service.apply_transaction(
            PID, head2.revision, head2.generation, str(uuid.uuid4()),
            [ConnectPinsCommand(pins=(("R9", "1"), ("C9", "1")))],
        )
    assert service.open_project(PID).head == head2


def test_disconnect_of_shared_route_fails_closed_without_write(saved):
    workspace, imported = saved
    service = _service(workspace)
    head = imported.head
    # TOP's conductors are one shared island (C1.1/L1.1/C3.1/R1.2): explicit
    # junctions join the branch through the segment interiors. Removing just
    # the member pair must either produce a valid remaining island or be
    # rejected; it must never write a partial/invalid graph.
    before = service.open_project(PID).head
    try:
        result = service.apply_transaction(
            PID, head.revision, head.generation, str(uuid.uuid4()),
            [DisconnectPinsCommand(pins=(("C1", "1"), ("L1", "1")))],
        )
        assert "TOP" in {n.name for n in result.project.circuit.nets}
    except ProjectError as exc:
        # Removing the whole junction-connected island leaves declared
        # junctions without any wire, which is rejected before commit.
        assert exc.code in (
            "VALIDATION_REJECTED", "PIN_NOT_CONNECTED", "JUNCTION_OWNER_AMBIGUOUS",
        )
    assert service.open_project(PID).head == before
    assert service.open_project(PID).project.revision == before.revision


def test_disconnect_cannot_drop_scenario_net(saved):
    workspace, imported = saved
    service = _service(workspace)
    head = imported.head
    # LEFT is referenced by the potential scenario; dropping it must fail
    # closed without writing.
    with pytest.raises(ProjectError, match="SCENARIO_NET_INVALID"):
        service.apply_transaction(
            PID, head.revision, head.generation, str(uuid.uuid4()),
            [DisconnectPinsCommand(pins=(("R1", "1"), ("R2", "1")))],
            # Two-pin pair removal would empty the net; scenario protects it.
        )
    assert service.open_project(PID).head == head


def test_connect_disconnect_roundtrip_preserves_rest(saved):
    workspace, imported = saved
    service = _service(workspace)
    head = imported.head
    # Add a free pair, connect, then disconnect -> same project shape as after add.
    r9 = AddComponentCommand(part_id="resistor.fixed", reference="R9",
                             origin_um=(150000, 150000))
    c9 = AddComponentCommand(part_id="capacitor.fixed", reference="C9",
                             origin_um=(200000, 200000))
    added = service.apply_transaction(
        PID, head.revision, head.generation, str(uuid.uuid4()), [r9, c9],
    )
    connected = service.apply_transaction(
        PID, added.head.revision, added.head.generation, str(uuid.uuid4()),
        [ConnectPinsCommand(pins=(("R9", "1"), ("C9", "1")), net_name="NEWNET")],
    )
    assert "NEWNET" in {n.name for n in connected.project.circuit.nets}
    disconnected = service.apply_transaction(
        PID, connected.head.revision, connected.head.generation, str(uuid.uuid4()),
        [DisconnectPinsCommand(pins=(("R9", "1"), ("C9", "1")))],
    )
    names = {n.name for n in disconnected.project.circuit.nets}
    assert "NEWNET" not in names
    assert len(disconnected.project.circuit.nets) == len(added.project.circuit.nets)
    assert disconnected.project.circuit.nets == added.project.circuit.nets
    # Topology of the original nets stays intact.
    tops = {n.name: sorted(str(p) for p in n.members)
            for n in disconnected.project.circuit.nets}
    assert tops["TOP"] == ["PinRef(reference='C1', number='1')",
                           "PinRef(reference='C3', number='1')",
                           "PinRef(reference='L1', number='1')",
                           "PinRef(reference='R1', number='2')"]


def test_wrong_idempotency_key_type_and_no_commands_rejected(saved):
    workspace, imported = saved
    service = _service(workspace)
    with pytest.raises(ProjectError, match="INVALID_ARGUMENT"):
        service.apply_transaction(
            PID, imported.head.revision, imported.head.generation, "not-a-uuid",
            [MoveComponentCommand(reference="R1", origin_um=(20000, 20000))],
        )
    with pytest.raises(ProjectError, match="INVALID_ARGUMENT"):
        service.apply_transaction(
            PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()), [],
        )


def test_invalid_command_envelope_rejected_before_work(saved):
    workspace, imported = saved
    service = _service(workspace)
    with pytest.raises(ProjectError, match="INVALID_COMMAND"):
        service.apply_transaction(
            PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
            [{"type": "RawPatch"}],  # type: ignore[list-item]
        )
    with pytest.raises(ProjectError, match="INVALID_COMMAND"):
        service.apply_transaction(
            PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
            [AddComponentCommand(part_id="", reference="R9",
                                 origin_um=(100000, 100000))],
        )
    assert service.open_project(PID).head == imported.head


def test_generation_grows_with_each_commit(saved):
    workspace, imported = saved
    service = _service(workspace)
    current = imported.head
    for index in range(3):
        current = service.apply_transaction(
            PID, current.revision, current.generation, str(uuid.uuid4()),
            [AddComponentCommand(
                part_id="resistor.fixed", reference=f"R{10 + index}",
                origin_um=(210000 + index * 1000, 20000))],
        ).head
        assert current.generation == index + 2
    final = service.open_project(PID)
    assert final.head.generation == 4
    assert final.head.revision == current.revision


def test_applying_commands_does_not_mutate_source_project(saved):
    workspace, imported = saved
    service = _service(workspace)
    before_record = copy.deepcopy(imported.project.to_record())
    service._apply_commands(imported.project, [
        AddComponentCommand(part_id="resistor.fixed", reference="R9",
                            origin_um=(150000, 150000)),
    ])
    assert imported.project.to_record() == before_record

def test_connect_pins_routes_orthogonally_and_disconnect_removes_route(saved):
    """MCP-ROUTE-01: ConnectPins builds an orthogonal route; DisconnectPins
    removes the whole routed path, restoring the original segment count."""
    workspace, imported = saved
    service = _service(workspace)
    head = imported.head
    added = service.apply_transaction(
        PID, head.revision, head.generation, str(uuid.uuid4()),
        [
            AddComponentCommand(part_id="resistor.fixed", reference="R9",
                                origin_um=(150000, 150000)),
            AddComponentCommand(part_id="capacitor.fixed", reference="C9",
                                origin_um=(200000, 200000)),
        ],
    )
    h2 = added.head
    assert len(added.project.graph.segments) == 16
    connected = service.apply_transaction(
        PID, h2.revision, h2.generation, str(uuid.uuid4()),
        [ConnectPinsCommand(pins=(("R9", "1"), ("C9", "1")), net_name="NEWNET")],
    )
    routed = [s for s in connected.project.graph.segments if s.net_name == "NEWNET"]
    assert len(routed) >= 2, "router must not fall back to a straight diagonal"
    assert all(s.start.x == s.end.x or s.start.y == s.end.y for s in routed)
    assert len(connected.project.graph.segments) == 16 + len(routed)
    disconnected = service.apply_transaction(
        PID, connected.head.revision, connected.head.generation, str(uuid.uuid4()),
        [DisconnectPinsCommand(pins=(("R9", "1"), ("C9", "1")))],
    )
    assert "NEWNET" not in {n.name for n in disconnected.project.circuit.nets}
    assert len(disconnected.project.graph.segments) == 16
    assert service.open_project(PID).head == disconnected.head


def test_move_component_with_two_contact_net_reroutes(saved):
    """MCP-ROUTE-01: a component attached to a two-contact net can be moved;
    its conductor is re-routed orthogonally and the model stays valid."""
    workspace, imported = saved
    service = _service(workspace)
    head = imported.head
    added = service.apply_transaction(
        PID, head.revision, head.generation, str(uuid.uuid4()),
        [
            AddComponentCommand(part_id="resistor.fixed", reference="R9",
                                origin_um=(150000, 150000)),
            AddComponentCommand(part_id="capacitor.fixed", reference="C9",
                                origin_um=(200000, 200000)),
        ],
    )
    h2 = added.head
    connected = service.apply_transaction(
        PID, h2.revision, h2.generation, str(uuid.uuid4()),
        [ConnectPinsCommand(pins=(("R9", "1"), ("C9", "1")), net_name="NEWNET")],
    )
    moved = service.apply_transaction(
        PID, connected.head.revision, connected.head.generation, str(uuid.uuid4()),
        [MoveComponentCommand(reference="R9", origin_um=(160000, 160000))],
    )
    r9 = next(c for c in moved.project.circuit.components if c.reference == "R9")
    assert (r9.origin.x, r9.origin.y) == (160000, 160000)
    segs = [s for s in moved.project.graph.segments if s.net_name == "NEWNET"]
    assert len(segs) >= 2
    assert all(s.start.x == s.end.x or s.start.y == s.end.y for s in segs)
    # Route must end at the moved pin and at the fixed pin of the net.
    endpoints = {pt for s in segs for pt in (s.start, s.end)}
    assert Point(152000, 160000) in endpoints
    assert Point(192000, 200000) in endpoints
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])


def _connected_two_pin_project(saved):
    """Project with R9/C9 and a two-contact NEWNET routed between them."""
    workspace, imported = saved
    service = _service(workspace)
    head = imported.head
    added = service.apply_transaction(
        PID, head.revision, head.generation, str(uuid.uuid4()),
        [
            AddComponentCommand(part_id="resistor.fixed", reference="R9",
                                origin_um=(150000, 150000)),
            AddComponentCommand(part_id="capacitor.fixed", reference="C9",
                                origin_um=(200000, 200000)),
        ],
    )
    connected = service.apply_transaction(
        PID, added.head.revision, added.head.generation, str(uuid.uuid4()),
        [ConnectPinsCommand(pins=(("R9", "1"), ("C9", "1")), net_name="NEWNET")],
    )
    return service, connected


def test_route_two_pins_replaces_path_and_keeps_rest_valid(saved):
    """MCP-ROUTE-01: RouteTwoPins re-routes an existing two-contact net."""
    service, connected = _connected_two_pin_project(saved)
    before_segments = connected.project.graph.segments
    old_route = [s for s in before_segments if s.net_name == "NEWNET"]
    assert old_route
    rerouted = service.apply_transaction(
        PID, connected.head.revision, connected.head.generation, str(uuid.uuid4()),
        [RouteTwoPinsCommand(pins=(("R9", "1"), ("C9", "1")))],
    )
    # The deterministic router produced the same orthogonal path as
    # ConnectPins, so the revision is a no-op (the service returns the current
    # head unchanged). A different path is exercised below on TAP.
    new_route = [s for s in rerouted.project.graph.segments if s.net_name == "NEWNET"]
    assert new_route, "the net must keep a conductor path"
    assert all(s.start.x == s.end.x or s.start.y == s.end.y for s in new_route)
    # The route still joins exactly the two pins (R9.1 at 152000,150000 and
    # C9.1 at 202000,200000; the adapter stops at the pin anchor corridor).
    endpoints = {pt for s in new_route for pt in (s.start, s.end)}
    assert Point(142000, 150000) in endpoints
    assert Point(192000, 200000) in endpoints
    # The rest of the graph is untouched.
    rest_before = [s for s in before_segments if s.net_name != "NEWNET"]
    rest_after = [s for s in rerouted.project.graph.segments if s.net_name != "NEWNET"]
    assert rest_after == rest_before
    net = next(n for n in rerouted.project.circuit.nets if n.name == "NEWNET")
    assert {(m.reference, m.number) for m in net.members} == {("R9", "1"), ("C9", "1")}
    assert rerouted.project.graph.junctions == connected.project.graph.junctions
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])


def test_move_component_with_two_two_contact_nets_keeps_each_stroke(saved):
    """A component attached to two two-contact nets re-routes both, stacking
    each new route as a foreign obstacle, and keeps each net's own stroke."""
    workspace, imported = saved
    service = _service(workspace)
    head = imported.head
    added = service.apply_transaction(
        PID, head.revision, head.generation, str(uuid.uuid4()),
        [
            AddComponentCommand(part_id="resistor.fixed", reference="R9",
                                origin_um=(150000, 150000), rotation=90),
            AddComponentCommand(part_id="capacitor.fixed", reference="C9",
                                origin_um=(150000, 210000), rotation=90),
            AddComponentCommand(part_id="capacitor.fixed", reference="C10",
                                origin_um=(150000, 90000), rotation=90),
        ],
    )
    connected = service.apply_transaction(
        PID, added.head.revision, added.head.generation, str(uuid.uuid4()),
        [ConnectPinsCommand(pins=(("R9", "2"), ("C9", "1")), net_name="NET_A")],
    )
    connected = service.apply_transaction(
        PID, connected.head.revision, connected.head.generation, str(uuid.uuid4()),
        [ConnectPinsCommand(pins=(("R9", "1"), ("C10", "2")), net_name="NET_B")],
    )
    project = connected.project
    strokes = [
        400 if segment.net_name == "NET_A"
        else 500 if segment.net_name == "NET_B"
        else 300
        for segment in project.graph.segments
    ]
    edited = SchematicProject.from_circuit(
        project.project_id, project.title, project.circuit, project.graph,
        service.catalog, strokes_um=tuple(strokes),
        scenario=project.scenario, source_tag=project.source_tag,
    )
    commit = service.repository.commit_transaction(
        PID, connected.head, edited, str(uuid.uuid4()),
    )
    moved = service.apply_transaction(
        PID, commit.revision, commit.generation, str(uuid.uuid4()),
        [MoveComponentCommand(reference="R9", origin_um=(170000, 150000))],
    )
    net_a = [
        value for segment, value in zip(
            moved.project.graph.segments, moved.project.stroke_widths_um,
        )
        if segment.net_name == "NET_A"
    ]
    net_b = [
        value for segment, value in zip(
            moved.project.graph.segments, moved.project.stroke_widths_um,
        )
        if segment.net_name == "NET_B"
    ]
    assert net_a and all(value == 400 for value in net_a)
    assert net_b and all(value == 500 for value in net_b)
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])


def test_branching_move_keeps_each_replaced_tail_stroke(saved):
    """MoveComponent on branching nets uses the stroke of each replaced tail."""
    workspace, imported = saved
    service = _service(workspace)
    project = imported.project
    strokes = [
        410 if segment.net_name == "TOP"
        else 420 if segment.net_name == "RIGHT"
        else 300
        for segment in project.graph.segments
    ]
    edited = SchematicProject.from_circuit(
        project.project_id, project.title, project.circuit, project.graph,
        service.catalog, strokes_um=tuple(strokes),
        scenario=project.scenario, source_tag=project.source_tag,
    )
    commit = service.repository.commit_transaction(
        PID, imported.head, edited, str(uuid.uuid4()),
    )
    moved = service.apply_transaction(
        PID, commit.revision, commit.generation, str(uuid.uuid4()),
        [MoveComponentCommand(reference="C3", origin_um=(111000, 91000))],
    )
    top = [
        value for segment, value in zip(
            moved.project.graph.segments, moved.project.stroke_widths_um,
        )
        if segment.net_name == "TOP"
    ]
    right = [
        value for segment, value in zip(
            moved.project.graph.segments, moved.project.stroke_widths_um,
        )
        if segment.net_name == "RIGHT"
    ]
    assert top and all(value == 410 for value in top)
    assert right and all(value == 420 for value in right)
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])


def test_route_two_pins_preserves_replaced_stroke(saved):
    """RouteTwoPins keeps the stroke of the replaced conductor, not the first
    unrelated segment still on the sheet."""
    service, connected = _connected_two_pin_project(saved)
    project = connected.project
    strokes = [
        450 if segment.net_name == "NEWNET" else 300
        for segment in project.graph.segments
    ]
    edited = SchematicProject.from_circuit(
        project.project_id, project.title, project.circuit, project.graph,
        service.catalog, strokes_um=tuple(strokes),
        scenario=project.scenario, source_tag=project.source_tag,
    )
    commit = service.repository.commit_transaction(
        PID, connected.head, edited, str(uuid.uuid4()),
    )
    rerouted = service.apply_transaction(
        PID, commit.revision, commit.generation, str(uuid.uuid4()),
        [RouteTwoPinsCommand(pins=(("R9", "1"), ("C9", "1")))],
    )
    net_strokes = [
        value for segment, value in zip(
            rerouted.project.graph.segments, rerouted.project.stroke_widths_um,
        )
        if segment.net_name == "NEWNET"
    ]
    assert net_strokes and all(value == 450 for value in net_strokes)
    assert rerouted.project.stroke_widths_um[0] == 300
    assert rerouted.project.graph.junctions == project.graph.junctions
    assert service.open_project(PID).head == rerouted.head


def test_connected_segments_use_explicit_junctions_only():
    """Junction traversal joins endpoints touching a junction interior and
    interior crossings only when the coordinate is explicitly listed."""
    from gost_schematic.agent_project.service import _connected_segments_between

    horizontal = WireSegment(Point(0, 0), Point(10000, 0), "N")
    abutting = WireSegment(Point(5000, 0), Point(5000, 10000), "N")
    crossing = WireSegment(Point(5000, 7000), Point(15000, 7000), "N")
    segments = (horizontal, abutting, crossing)
    assert _connected_segments_between(
        segments, Point(0, 0), Point(5000, 10000), "N",
        junctions=(Point(5000, 0),),
    ) == frozenset({horizontal, abutting})
    assert _connected_segments_between(
        segments, Point(0, 0), Point(5000, 10000), "N",
    ) == frozenset()
    assert _connected_segments_between(
        segments, Point(0, 0), Point(15000, 7000), "N",
        junctions=(Point(5000, 0), Point(5000, 7000)),
    ) == frozenset(segments)


def test_route_two_pins_fails_closed_when_router_refuses(saved):
    """RouteTwoPins surfaces router refusal as ROUTE_FAILED, no partial write."""
    workspace, imported = saved
    service = _service(workspace)
    # TAP is a two-contact net (C1.2 -> L1.3) whose authored path is bent at
    # (98000, 20000). Detour it around the right side through (108000, 20000)
    # to simulate a sloppy manual edit. The authored path is already the
    # canonical route, so with whole-sheet search bounds the router proves
    # there is no alternative path and fails closed with ROUTE_NO_PATH.
    head = imported.head
    project = imported.project
    segments: list[WireSegment] = []
    strokes: list[int] = []
    tap_stroke = 300
    for segment, stroke in zip(project.graph.segments, project.stroke_widths_um):
        if segment.net_name != "TAP":
            segments.append(segment)
            strokes.append(stroke)
    segments.extend([
        WireSegment(Point(68000, 20000), Point(108000, 20000), "TAP"),
        WireSegment(Point(108000, 20000), Point(108000, 31000), "TAP"),
        WireSegment(Point(108000, 31000), Point(98000, 31000), "TAP"),
    ])
    strokes.extend([tap_stroke] * 3)
    edited = SchematicProject.from_circuit(
        project.project_id, project.title, project.circuit,
        ExternalWireGraph(tuple(segments), project.graph.junctions),
        service.catalog, strokes_um=tuple(strokes),
        scenario=project.scenario, source_tag=project.source_tag,
    )
    commit = service.repository.commit_transaction(
        PID, head, edited, str(uuid.uuid4()),
    )
    assert commit.generation == head.generation + 1
    with pytest.raises(ProjectError, match="ROUTE_FAILED") as excinfo:
        service.apply_transaction(
            PID, commit.revision, commit.generation, str(uuid.uuid4()),
            [RouteTwoPinsCommand(pins=(("C1", "2"), ("L1", "3")))],
        )
    assert "ROUTE_NO_PATH" in str(excinfo.value)
    # Nothing was committed: the head is still the edited revision.
    assert service.open_project(PID).head.revision == commit.revision


def _net_connects(segments, net_name: str, start: Point, target: Point) -> bool:
    """Endpoint-walk over same-net segments to check a routed tail."""
    same = [s for s in segments if s.net_name == net_name]
    reached = {start}
    changed = True
    while changed:
        changed = False
        for segment in same:
            if segment.start in reached and segment.end not in reached:
                reached.add(segment.end)
                changed = True
            elif segment.end in reached and segment.start not in reached:
                reached.add(segment.start)
                changed = True
    return target in reached


def test_move_r1_splits_shared_top_at_t_junction_and_keeps_left_pin_anchor(saved):
    """R1 move: TOP tail ends at the T-junction (40000,20000) with the far part
    kept as a remainder; LEFT tail anchors on the foreign pin R2.1."""
    workspace, imported = saved
    service = _service(workspace)
    result = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
        [MoveComponentCommand(reference="R1", origin_um=(12000, 22000))],
    )
    assert result.head.generation == 2
    r1 = next(c for c in result.project.circuit.components if c.reference == "R1")
    assert (r1.origin.x, r1.origin.y) == (12000, 22000)
    assert result.project.circuit.nets == imported.project.circuit.nets
    assert result.project.graph.junctions == imported.project.graph.junctions
    segments = result.project.graph.segments
    # 16 original - 2 replaced tails + 1 TOP remainder + 4 route segments.
    assert len(segments) == 19
    assert any(
        (s.net_name, s.start, s.end)
        == ("TOP", Point(40000, 20000), Point(52000, 20000))
        for s in segments
    )
    # New R1.2 (20000,22000) reaches the T-junction anchor through TOP.
    assert _net_connects(segments, "TOP", Point(20000, 22000), Point(40000, 20000))
    # New R1.1 (4000,22000) reaches the foreign R2.1 pin anchor through LEFT.
    assert _net_connects(segments, "LEFT", Point(4000, 22000), Point(12000, 60000))
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])
    assert service.open_project(PID).head == result.head


def test_move_c1_splits_shared_top_at_t_junction_and_keeps_tap_bend(saved):
    """C1 move: TOP tail ends at the T-junction (40000,20000) with the far part
    kept as a remainder; TAP tail anchors on its kept bend (98000,20000)."""
    workspace, imported = saved
    service = _service(workspace)
    result = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
        [MoveComponentCommand(reference="C1", origin_um=(52000, 22000))],
    )
    assert result.head.generation == 2
    c1 = next(c for c in result.project.circuit.components if c.reference == "C1")
    assert (c1.origin.x, c1.origin.y) == (52000, 22000)
    assert result.project.circuit.nets == imported.project.circuit.nets
    assert result.project.graph.junctions == imported.project.graph.junctions
    segments = result.project.graph.segments
    # 16 original - 2 replaced tails + 1 TOP remainder + 4 route segments.
    assert len(segments) == 19
    assert any(
        (s.net_name, s.start, s.end)
        == ("TOP", Point(28000, 20000), Point(40000, 20000))
        for s in segments
    )
    # The TAP bend segment to L1.3 is untouched.
    assert any(
        (s.net_name, s.start, s.end)
        == ("TAP", Point(98000, 20000), Point(98000, 31000))
        for s in segments
    )
    # New C1.1 (44000,22000) reaches the T-junction anchor through TOP.
    assert _net_connects(segments, "TOP", Point(44000, 22000), Point(40000, 20000))
    # New C1.2 (60000,22000) reaches the kept TAP bend anchor.
    assert _net_connects(segments, "TAP", Point(60000, 22000), Point(98000, 20000))
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])
    assert service.open_project(PID).head == result.head


def test_route_two_pins_rejects_unknown_or_multi_member_net(saved):
    """MCP-ROUTE-01: RouteTwoPins fails closed for non two-contact nets."""
    service, connected = _connected_two_pin_project(saved)
    # Pins that are not in the same net.
    with pytest.raises(ProjectError, match="PIN_NOT_CONNECTED"):
        service.apply_transaction(
            PID, connected.head.revision, connected.head.generation, str(uuid.uuid4()),
            [RouteTwoPinsCommand(pins=(("R9", "1"), ("C9", "2")))],
        )
    # A shared (branching) net has more than two members.
    head = connected.head
    with pytest.raises(ProjectError, match="ROUTE_NET_NOT_TWO_CONTACT"):
        service.apply_transaction(
            PID, head.revision, head.generation, str(uuid.uuid4()),
            [RouteTwoPinsCommand(pins=(("R1", "2"), ("C1", "1")))],
        )
    # Nothing was written by the failed attempts.
    assert service.open_project(PID).head == connected.head


def _attachable_new_net_project(saved):
    """Project with R9/C9/R10 and a routed two-contact NEWNET."""
    workspace, imported = saved
    service = _service(workspace)
    added = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation, str(uuid.uuid4()),
        [
            AddComponentCommand(part_id="resistor.fixed", reference="R9",
                                origin_um=(150000, 150000)),
            AddComponentCommand(part_id="capacitor.fixed", reference="C9",
                                origin_um=(200000, 200000)),
            AddComponentCommand(part_id="resistor.fixed", reference="R10",
                                origin_um=(160000, 180000)),
        ],
    )
    connected = service.apply_transaction(
        PID, added.head.revision, added.head.generation, str(uuid.uuid4()),
        [ConnectPinsCommand(pins=(("R9", "1"), ("C9", "1")), net_name="NEWNET")],
    )
    return service, imported, connected


def _collinear_overlap_um(first: WireSegment, second: WireSegment) -> int:
    """Strictly positive collinear overlap length (µm), else 0."""
    if (
        first.start.y == first.end.y
        and second.start.y == second.end.y
        and first.start.y == second.start.y
    ):
        low = max(min(first.start.x, first.end.x), min(second.start.x, second.end.x))
        high = min(max(first.start.x, first.end.x), max(second.start.x, second.end.x))
        return max(0, high - low)
    if (
        first.start.x == first.end.x
        and second.start.x == second.end.x
        and first.start.x == second.start.x
    ):
        low = max(min(first.start.y, first.end.y), min(second.start.y, second.end.y))
        high = min(max(first.start.y, first.end.y), max(second.start.y, second.end.y))
        return max(0, high - low)
    return 0


def _same_net_is_one_island(segments, junctions, net_name: str) -> bool:
    same = [s for s in segments if s.net_name == net_name]
    if not same:
        return False

    def on_wire(segment, point: Point) -> bool:
        return (
            (segment.end.x - segment.start.x) * (point.y - segment.start.y)
            == (segment.end.y - segment.start.y) * (point.x - segment.start.x)
            and min(segment.start.x, segment.end.x)
            <= point.x <= max(segment.start.x, segment.end.x)
            and min(segment.start.y, segment.end.y)
            <= point.y <= max(segment.start.y, segment.end.y)
        )

    explicit = tuple(junctions)
    reached = {0}
    stack = [0]
    while stack:
        current = same[stack.pop()]
        for j, other in enumerate(same):
            if j in reached:
                continue
            connected = (
                other.start in (current.start, current.end)
                or other.end in (current.start, current.end)
                or any(
                    on_wire(current, point) and on_wire(other, point)
                    for point in explicit
                )
            )
            if connected:
                reached.add(j)
                stack.append(j)
    return len(reached) == len(same)


def test_attach_pin_to_existing_net_routes_branch_with_junction(saved):
    """MCP-TL494-01/MCP-ROUTE-01: a free pin joins an existing multi-contact
    net through a routed branch and a new T-junction; ERC stays clean."""
    service, _imported, connected = _attachable_new_net_project(saved)
    # The MCP envelope parses into the typed command and applies identically.
    command = command_from_dict({
        "type": "AttachPinToNet", "pin": ["R10", "1"], "net_name": "NEWNET",
    })
    assert command == AttachPinToNetCommand(pin=("R10", "1"), net_name="NEWNET")
    attached = service.apply_transaction(
        PID, connected.head.revision, connected.head.generation,
        str(uuid.uuid4()), [command],
    )
    assert attached.head.generation == connected.head.generation + 1
    newnet = next(n for n in attached.project.circuit.nets if n.name == "NEWNET")
    assert {(m.reference, m.number) for m in newnet.members} == {
        ("R9", "1"), ("C9", "1"), ("R10", "1"),
    }
    # Other declared nets are untouched.
    others_before = {n.name: n.members for n in connected.project.circuit.nets
                     if n.name != "NEWNET"}
    others_after = {n.name: n.members for n in attached.project.circuit.nets
                    if n.name != "NEWNET"}
    assert others_after == others_before
    # Branch geometry: orthogonal and electrically one island.
    segments = attached.project.graph.segments
    net_segments = [s for s in segments if s.net_name == "NEWNET"]
    assert all(s.start.x == s.end.x or s.start.y == s.end.y for s in net_segments)
    endpoints = {pt for s in net_segments for pt in (s.start, s.end)}
    assert Point(152000, 180000) in endpoints
    assert _same_net_is_one_island(
        segments, attached.project.graph.junctions, "NEWNET",
    )
    # A T-junction anchor was added on the existing conductor.
    old_junctions = set(connected.project.graph.junctions)
    new_junctions = [
        point for point in attached.project.graph.junctions
        if point not in old_junctions
    ]
    assert len(new_junctions) == 1
    junction = new_junctions[0]
    assert any(
        (s.start.y == s.end.y == junction.y
         and min(s.start.x, s.end.x) <= junction.x <= max(s.start.x, s.end.x))
        or (s.start.x == s.end.x == junction.x
            and min(s.start.y, s.end.y) <= junction.y <= max(s.start.y, s.end.y))
        for s in net_segments
    )
    assert len(attached.project.stroke_widths_um) == len(segments)
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])
    assert service.open_project(PID).head == attached.head


def test_attach_pin_to_net_failures_are_fail_closed(saved):
    """Unknown net/pin/component and already-connected pins are refused with
    no partial write, including when another command precedes the failure."""
    service, _imported, connected = _attachable_new_net_project(saved)
    head = connected.head
    cases = [
        (AttachPinToNetCommand(("R10", "1"), "NO_SUCH_NET"), "UNKNOWN_NET"),
        (AttachPinToNetCommand(("R10", "9"), "NEWNET"), "UNKNOWN_PIN"),
        (AttachPinToNetCommand(("ZZZ", "1"), "NEWNET"), "UNKNOWN_COMPONENT"),
        # Pin already in another net (LEFT).
        (AttachPinToNetCommand(("R1", "1"), "NEWNET"), "PIN_ALREADY_CONNECTED"),
        # Pin already in the target net: explicit safe refusal, no no-op.
        (AttachPinToNetCommand(("R9", "1"), "NEWNET"), "PIN_ALREADY_CONNECTED"),
    ]
    for command, code in cases:
        with pytest.raises(ProjectError, match=code):
            service.apply_transaction(
                PID, head.revision, head.generation, str(uuid.uuid4()),
                [command],
            )
        assert service.open_project(PID).head == head
    # A valid AddComponent followed by a failing AttachPinToNet commits nothing.
    with pytest.raises(ProjectError, match="UNKNOWN_NET"):
        service.apply_transaction(
            PID, head.revision, head.generation, str(uuid.uuid4()),
            [
                AddComponentCommand(part_id="resistor.fixed", reference="R11",
                                    origin_um=(150000, 220000)),
                AttachPinToNetCommand(("R11", "1"), "NO_SUCH_NET"),
            ],
        )
    reloaded = service.open_project(PID)
    assert reloaded.head == head
    assert "R11" not in {c.reference for c in reloaded.project.circuit.components}


def test_attach_pin_to_interior_anchor_approaches_perpendicular_without_overlap(saved):
    """MCP-ROUTE-02 (a): attaching to an interior T-junction anchor must
    approach the old conductor perpendicularly and add no collinear duplicate."""
    service, _imported, connected = _attachable_new_net_project(saved)
    before = [
        s for s in connected.project.graph.segments if s.net_name == "NEWNET"
    ]
    old_junctions = set(connected.project.graph.junctions)
    attached = service.apply_transaction(
        PID, connected.head.revision, connected.head.generation,
        str(uuid.uuid4()),
        [AttachPinToNetCommand(("R10", "1"), "NEWNET")],
    )
    after = [
        s for s in attached.project.graph.segments if s.net_name == "NEWNET"
    ]
    new_segments = [s for s in after if s not in before]
    assert new_segments
    assert all(
        s.start.x == s.end.x or s.start.y == s.end.y for s in new_segments
    )
    anchor = Point(142000, 180000)
    # Anchor is the interior projection of R10.1 onto the vertical segment
    # (142000,150000)-(142000,200000); it needs an explicit junction.
    assert anchor not in old_junctions
    assert anchor in attached.project.graph.junctions
    assert any(
        s.start.x == s.end.x == 142000
        and min(s.start.y, s.end.y) < 180000 < max(s.start.y, s.end.y)
        for s in before
    )
    # The new branch enters the anchor horizontally (perpendicular to the
    # vertical existing conductor), never along its axis.
    assert any(
        anchor in (s.start, s.end)
        and s.start.y == s.end.y == anchor.y
        and s.start.x != s.end.x
        for s in new_segments
    )
    assert all(
        _collinear_overlap_um(new, old) == 0
        for new in new_segments
        for old in before
    )
    assert all(
        _collinear_overlap_um(new, other) == 0
        for index, new in enumerate(new_segments)
        for other in new_segments[:index]
    )
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])


def test_attach_pin_to_endpoint_anchor_does_not_ride_old_wire(saved):
    """MCP-ROUTE-02 (b): attaching to an endpoint anchor must not run along
    the existing conductor (no duplicate ink inside its span)."""
    service, _imported, connected = _attachable_new_net_project(saved)
    before = [
        s for s in connected.project.graph.segments if s.net_name == "NEWNET"
    ]
    old_junctions = set(connected.project.graph.junctions)
    attached = service.apply_transaction(
        PID, connected.head.revision, connected.head.generation,
        str(uuid.uuid4()),
        [
            AddComponentCommand(
                part_id="resistor.fixed", reference="R11",
                origin_um=(188000, 150000),
            ),
            AttachPinToNetCommand(("R11", "1"), "NEWNET"),
        ],
    )
    after = [
        s for s in attached.project.graph.segments if s.net_name == "NEWNET"
    ]
    new_segments = [s for s in after if s not in before]
    assert new_segments
    anchor = Point(142000, 150000)
    assert any(
        anchor in (s.start, s.end) for s in new_segments
    )
    # Endpoint anchor connects by shared endpoint (no new junction).
    assert set(attached.project.graph.junctions) == old_junctions
    # No new ink lies inside the old vertical conductor span (150000..200000)
    # and no positive collinear overlap exists with any old same-net segment.
    assert all(
        _collinear_overlap_um(new, old) == 0
        for new in new_segments
        for old in before
    )
    for segment in new_segments:
        for end in (segment.start, segment.end):
            if end.x == 142000:
                assert not (150000 < end.y < 200000), end
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])


def test_attach_pin_on_interior_of_net_segment_adds_junction_only(saved):
    """MCP-ROUTE-02 (c): a pin already lying strictly inside a target-net
    conductor is attached with a junction at the pin and no new segments."""
    service, _imported, connected = _attachable_new_net_project(saved)
    before_segments = connected.project.graph.segments
    before_junctions = set(connected.project.graph.junctions)
    attached = service.apply_transaction(
        PID, connected.head.revision, connected.head.generation,
        str(uuid.uuid4()),
        [
            AddComponentCommand(
                part_id="resistor.fixed", reference="R12",
                origin_um=(150000, 165000),
            ),
            AttachPinToNetCommand(("R12", "1"), "NEWNET"),
        ],
    )
    pin = Point(142000, 165000)
    assert any(
        s.start.x == s.end.x == 142000
        and min(s.start.y, s.end.y) < pin.y < max(s.start.y, s.end.y)
        for s in before_segments
    )
    assert attached.project.graph.segments == before_segments
    assert set(attached.project.graph.junctions) - before_junctions == {pin}
    assert len(attached.project.graph.junctions) == len(before_junctions) + 1
    assert len(attached.project.stroke_widths_um) == len(before_segments)
    net = next(n for n in attached.project.circuit.nets if n.name == "NEWNET")
    assert {(m.reference, m.number) for m in net.members} == {
        ("R9", "1"), ("C9", "1"), ("R12", "1"),
    }
    report = service.validate_project(PID)
    assert not any(d["severity"] == "error" for d in report["diagnostics"])


def test_attach_pin_command_from_dict_rejects_bad_envelopes():
    """The untrusted MCP envelope is parsed fail-closed."""
    with pytest.raises(ValueError, match="Missing required fields"):
        command_from_dict({"type": "AttachPinToNet", "pin": ["R9", "2"]})
    with pytest.raises(ValueError, match="Unexpected fields"):
        command_from_dict({
            "type": "AttachPinToNet", "pin": ["R9", "2"], "net_name": "N",
            "extra": 1,
        })
    with pytest.raises(ValueError, match="pin must be"):
        command_from_dict({
            "type": "AttachPinToNet", "pin": ["R9"], "net_name": "N",
        })
    with pytest.raises(ValueError, match="pin must be"):
        command_from_dict({
            "type": "AttachPinToNet", "pin": ["R9", 2], "net_name": "N",
        })
    with pytest.raises(ValueError, match="net_name"):
        command_from_dict({
            "type": "AttachPinToNet", "pin": ["R9", "2"], "net_name": "",
        })
    with pytest.raises(ValueError, match="Unknown mutation command"):
        command_from_dict({"type": "AttachPin", "pin": ["R9", "2"],
                           "net_name": "N"})


def _sheet_with_enclosed_pin(saved):
    """Commit a sheet where R9.1 is caged by a closed WALL wire loop."""
    workspace, imported = saved
    service = _service(workspace)
    project = imported.project
    components = (
        *project.circuit.components,
        ComponentInstance("R9", "resistor.fixed", origin=Point(200000, 200000)),
        ComponentInstance("C9", "capacitor.fixed", origin=Point(240000, 200000)),
        ComponentInstance("R10", "resistor.fixed", origin=Point(198000, 198000)),
    )
    nets = (*project.circuit.nets, Net("WALL", (PinRef("R10", "1"),)))
    wall = (
        WireSegment(Point(190000, 198000), Point(194000, 198000), "WALL"),
        WireSegment(Point(194000, 198000), Point(194000, 202000), "WALL"),
        WireSegment(Point(194000, 202000), Point(190000, 202000), "WALL"),
        WireSegment(Point(190000, 202000), Point(190000, 198000), "WALL"),
    )
    edited = SchematicProject.from_circuit(
        project.project_id, project.title, Circuit(components, nets),
        ExternalWireGraph((*project.graph.segments, *wall), project.graph.junctions),
        service.catalog,
        strokes_um=(*project.stroke_widths_um, 300, 300, 300, 300),
        scenario=project.scenario, source_tag=project.source_tag,
    )
    commit = service.repository.commit_transaction(
        PID, imported.head, edited, str(uuid.uuid4()),
    )
    return service, commit


def test_connect_and_attach_fail_with_no_path_on_enclosed_sheet(saved):
    """Whole-sheet bounds report ROUTE_NO_PATH (not ROUTE_CELL_LIMIT) when the
    pin really is unreachable; ConnectPins and AttachPinToNet commit nothing."""
    service, commit = _sheet_with_enclosed_pin(saved)
    for command in (
        ConnectPinsCommand(pins=(("R9", "1"), ("C9", "1")), net_name="NEWNET"),
        AttachPinToNetCommand(("R9", "1"), "TOP"),
    ):
        with pytest.raises(ProjectError, match="ROUTE_FAILED") as excinfo:
            service.apply_transaction(
                PID, commit.revision, commit.generation, str(uuid.uuid4()),
                [command],
            )
        assert "ROUTE_NO_PATH" in str(excinfo.value)
        assert service.open_project(PID).head.revision == commit.revision


def test_sheet_route_bounds_cell_budget_and_margin_fallback(saved):
    """The helper picks the widest margin whose grid cell count fits max_cells
    and falls back to None when even margin 0 exceeds the budget."""
    from gost_schematic.agent_project.service import (
        _route_window_cells,
        _sheet_geometry_box,
        _sheet_route_bounds,
    )

    workspace, imported = saved
    service = _service(workspace)
    project = imported.project
    components = list(project.circuit.components)
    graph = project.graph
    strokes = list(project.stroke_widths_um)
    base = _sheet_geometry_box(components, graph, strokes, service.catalog)
    assert base is not None
    for component in components:
        _, symbol = service.catalog.resolve(component.part_id)
        for point in component.pin_positions(symbol).values():
            assert base.includes(point)
    for segment in graph.segments:
        assert base.includes(segment.start)
        assert base.includes(segment.end)

    wide_cells = _route_window_cells(base.expanded(10_000))
    mid_cells = _route_window_cells(base.expanded(4_000))
    tight_cells = _route_window_cells(base.expanded(0))
    assert 0 < tight_cells < mid_cells < wide_cells

    assert _sheet_route_bounds(
        components, graph, strokes, service.catalog, max_cells=wide_cells,
    ) == base.expanded(10_000)
    assert _sheet_route_bounds(
        components, graph, strokes, service.catalog, max_cells=mid_cells,
    ) == base.expanded(4_000)
    assert _sheet_route_bounds(
        components, graph, strokes, service.catalog, max_cells=tight_cells,
    ) == base.expanded(0)
    assert _sheet_route_bounds(
        components, graph, strokes, service.catalog, max_cells=tight_cells - 1,
    ) is None
    assert _sheet_route_bounds(
        [], ExternalWireGraph(()), [], service.catalog, max_cells=1000,
    ) is None


def test_route_window_cells_matches_floor_and_ceil_for_negative_coordinates():
    """Cell counting matches _search: ceil for minima, floor for maxima."""
    from gost_schematic.agent_project.service import _route_window_cells

    # ceil(-1500/1000) = -1, floor(1500/1000) = 1 -> 3 x 3 = 9 cells.
    assert _route_window_cells(Box(-1500, -1500, 1500, 1500)) == 9
    # ceil(-2500/1000) = -2, floor(-1500/1000) = -2 -> a single vertex.
    assert _route_window_cells(Box(-2500, -2500, -1500, -1500)) == 1
    # No grid vertex inside the box: rejected, never returned as bounds.
    assert _route_window_cells(Box(1001, 1001, 1002, 1002)) == 0
