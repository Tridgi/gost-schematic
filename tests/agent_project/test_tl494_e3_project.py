"""MCP-TL494-01 stage 2: TL494 E695 v2 reference -> E3 typed project.

Conversion invariants are proven directly; the unrouted v2 topology is then
fed to the real ProjectService import and REJECTED by the existing
ExternalWireGraph ERC. Nothing is bypassed or softened: this test records the
exact diagnostics and the minimal prerequisite (routed conductors).
"""
import asyncio
import json
import os
import sys
from collections import Counter
from pathlib import Path

import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import TextContent

from gost_schematic.agent_project import ProjectError, ProjectService
from gost_schematic.agent_project.contracts import SchematicProject
from gost_schematic.agent_project.tl494_reference import (
    build_reference_circuit,
    import_reference_project,
    load_v2_source,
    non_electrical_items,
)
from gost_schematic.validation.circuit_checks import validate_circuit
from gost_schematic.validation.external_wire_checks import validate_external_wires

PID = "9f0b8a3f-cf1e-5c4c-9910-fac27d489273"
KEY = "b1a2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d"

EXPECTED_COMPONENTS = 23
EXPECTED_NETS = 15
EXPECTED_MEMBERSHIPS = 62
EXPECTED_DA1_PINS = 16


def _source_and_conversion():
    source = load_v2_source()
    circuit, graph = build_reference_circuit(source)
    return source, circuit, graph


def _catalog_geometry(workspace: Path, circuit):
    service = ProjectService.for_workspace(workspace)
    part_ids = sorted({c.part_id for c in circuit.components})
    return service, service.catalog.verify(
        [service.catalog.lock(part_id) for part_id in part_ids],
    )


def test_v2_to_e3_conversion_invariants(tmp_path: Path):
    source, circuit, graph = _source_and_conversion()
    project_record = source["project"]

    assert len(circuit.components) == EXPECTED_COMPONENTS
    assert len(circuit.nets) == EXPECTED_NETS
    assert sum(len(net.members) for net in circuit.nets) == EXPECTED_MEMBERSHIPS
    assert graph.segments == () and graph.junctions == ()

    # Every v2 component id maps to the same refdes, part and sheet transform.
    instances = {row["component_id"]: row
                 for row in project_record["sheets"][0]["instances"]}
    assert len(instances) == EXPECTED_COMPONENTS
    refdes_by_id = {row["id"]: row["refdes"] for row in project_record["components"]}
    for component in circuit.components:
        component_id = next(cid for cid, ref in refdes_by_id.items()
                            if ref == component.reference)
        instance = instances[component_id]
        assert component.part_id == next(
            row["part_id"] for row in project_record["components"]
            if row["id"] == component_id
        )
        assert (component.origin.x, component.origin.y) == tuple(instance["origin_um"])
        assert component.transform.rotation == instance["rotation_deg"]
        assert component.transform.mirror_x == instance["mirror_x"]

    # Every PinRef resolves through component_id -> refdes.
    for net in circuit.nets:
        for member in net.members:
            assert member.reference in set(refdes_by_id.values())
            assert member.number.isdigit()

    # DA1 is the real TL494CN reference with 16 physical pins.
    da1 = next(c for c in circuit.components if c.reference == "DA1")
    assert da1.part_id == "reference.tl494cn"
    assert (da1.origin.x, da1.origin.y) == (292000, 186000)
    _, (parts, symbols) = _catalog_geometry(tmp_path / "catalog", circuit)
    part = parts["reference.tl494cn"]
    symbol = symbols[part.symbol_id]
    assert len(part.pins) == EXPECTED_DA1_PINS
    assert len(symbol.pins) == EXPECTED_DA1_PINS
    assert set(da1.pin_positions(symbol)) == {str(i) for i in range(1, 17)}
    # All 11 distinct part types of the fixture resolve in the installed catalog.
    assert len(parts) == 11

    # Provenance agrees with the converted model.
    assert project_record["provenance"]["expected_counts"] == {
        "components": 23, "nets": 15, "memberships": 62,
        "da1_pins": 16, "b_graphics": 2,
    }


def test_non_electrical_b_items_are_absent_from_e3_model(tmp_path: Path):
    source, circuit, graph = _source_and_conversion()
    items = non_electrical_items(source)
    # The v2 visual "b" continuation: two drawing graphics plus one visual label.
    assert len(items["graphics"]) == 2
    assert {row["kind"] for row in items["graphics"]} == {"source_b_continuation"}
    assert len(items["labels"]) == 1
    assert items["labels"][0]["text"] == "b"
    assert items["labels"][0]["role"] == "visual"

    # E3 has no field for sheet drawing graphics or visual text labels. Its only
    # labels are refdes labels generated from components, and its graph holds
    # only electrical wires/junctions (empty here).
    project = SchematicProject.from_circuit(
        PID, "TL494 source E695 inventory, unrouted", circuit, graph,
        ProjectService.for_workspace(tmp_path / "catalog").catalog,
        strokes_um=(), source_tag="tl494-e695-v2",
    )
    record = project.to_record()
    assert len(record["labels"]) == EXPECTED_COMPONENTS
    assert {row["text"] for row in record["labels"]} == {
        c.reference for c in circuit.components
    }
    assert "b" not in {row["text"] for row in record["labels"]}
    assert record["wires"] == [] and record["junctions"] == []
    serialized = json.dumps(record, ensure_ascii=False)
    assert "source_b_continuation" not in serialized
    assert "source-b-graphic" not in serialized
    assert "label-source-b" not in serialized


def test_import_rejected_by_external_wire_erc_without_writes(tmp_path: Path):
    source, circuit, graph = _source_and_conversion()
    workspace = tmp_path / "workspace"
    service, (parts, symbols) = _catalog_geometry(workspace, circuit)

    # Circuit ERC itself is clean of errors (only DRAFT/polarity warnings).
    circuit_diagnostics = validate_circuit(circuit, parts, symbols)
    circuit_counts = Counter(d.code for d in circuit_diagnostics)
    assert not any(d.severity.value == "error" for d in circuit_diagnostics)
    assert circuit_counts["UNAPPROVED_SYMBOL"] == 23
    assert circuit_counts["POLARITY_UNVERIFIABLE"] == 5

    # The blocker is exclusively ExternalWireGraph: every one of the 15
    # multi-pin nets is unrouted, so each of the 62 memberships has no
    # conductor and each net fails the single-island rule.
    external_diagnostics = validate_external_wires(circuit, graph, parts, symbols)
    external_counts = Counter(d.code for d in external_diagnostics)
    assert set(external_counts) == {"WIRE_PIN_UNWIRED", "WIRE_NET_DISCONNECTED"}
    assert external_counts["WIRE_PIN_UNWIRED"] == EXPECTED_MEMBERSHIPS
    assert external_counts["WIRE_NET_DISCONNECTED"] == EXPECTED_NETS
    assert all(d.severity.value == "error" for d in external_diagnostics)
    assert {d.subject for d in external_diagnostics
            if d.code == "WIRE_NET_DISCONNECTED"} == {net.name for net in circuit.nets}

    # The real import runs the same ERC and rejects; no workspace bytes appear.
    with pytest.raises(ProjectError) as rejected:
        import_reference_project(
            workspace, project_id=PID, idempotency_key=KEY,
        )
    assert rejected.value.code == "VALIDATION_REJECTED"
    assert list((workspace / "projects").iterdir()) == []
    assert service.list_projects((PID,))["count"] == 0
    assert not (workspace / "artifacts").exists()
    assert source["project"]["id"] == PID


def _env(workspace: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("GSE_P11_")}
    env["GSE_P11_READONLY_ENABLED"] = "1"
    env["GSE_P11_WORKSPACE"] = str(workspace)
    env["GSE_P11_ALLOWED_PROJECT_IDS"] = PID
    return env


def _object(response) -> dict:
    assert not response.isError, response
    texts = [item.text for item in response.content if isinstance(item, TextContent)]
    assert texts
    return json.loads(texts[0])


def test_mcp_stdio_sees_no_partial_project_after_rejected_import(tmp_path: Path):
    """MCP read chain is blocked only at open: no project was persisted.

    The requested describe/validate/render checks require a committed E3
    project; until conductors exist the import fails closed before MCP. This
    stdio session proves the server itself is healthy and the workspace empty.
    """
    workspace = tmp_path / "workspace"
    with pytest.raises(ProjectError):
        import_reference_project(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        params = StdioServerParameters(
            command=sys.executable, args=["-m", "gost_schematic.mcp_server"],
            env=_env(workspace),
        )
        async with stdio_client(params) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                listed = _object(await session.call_tool("schematic_list_projects", {}))
                assert listed["count"] == 0
                opened = await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                )
                assert opened.isError
                assert "PROJECT_NOT_FOUND" in " ".join(
                    item.text for item in opened.content
                    if isinstance(item, TextContent)
                )
    asyncio.run(verify())
