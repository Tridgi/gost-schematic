"""Typed ProjectService P1.1; controlled import, immutable read, real ERC and images.

No component mutations or arbitrary JSON writes are exposed at this gate.
"""
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from gost_schematic.core.geometry import (
    Box,
    Line,
    Point,
    primitive_bounds,
    primitive_stroke_width,
)
from gost_schematic.core.transforms import Transform
from gost_schematic.engines.ports import pin_corridors_for_component
from gost_schematic.engines.routing.two_pin_orthogonal import route_two_pins
from gost_schematic.engines.routing.two_pin_sheet import route_circuit_two_pins
from gost_schematic.model.circuit import Circuit, ComponentInstance, Net, PinRef
from gost_schematic.model.obstacles import WireObstacle
from gost_schematic.model.potentials import PotentialScenario
from gost_schematic.model.quantities import Quantity
from gost_schematic.validation.circuit_checks import validate_circuit
from gost_schematic.validation.external_wire_checks import (
    ExternalWireGraph,
    WireSegment,
    validate_external_wires,
)

from .catalog import CatalogResolver, ProjectError, canonical_bytes, digest
from .commands import (
    AddComponentCommand,
    AttachPinToNetCommand,
    ConnectPinsCommand,
    DisconnectPinsCommand,
    MoveComponentCommand,
    MutationCommand,
    RouteTwoPinsCommand,
    validate_mutation_command,
)
from .contracts import SchematicProject, project_uuid
from .repository import LocalProjectStore, ProjectHead, ProjectRepository
from .view import ProjectView, render

# Search budget for interactive connection routing (ConnectPins/AttachPinToNet).
# The low-level default of 50_000 cells rejects legitimate detours around wide
# keepout clusters: the TL494 benchmark TRANSFER net needs ~114k cells.
_CONNECTION_ROUTE_MAX_CELLS = 120_000
# Clearance used by route_two_pins when AttachPinToNet keeps the anchor of an
# existing same-net conductor free of obstacles (matches its default).
_ROUTE_CLEARANCE_UM = 400


@dataclass(frozen=True, slots=True)
class ProjectSnapshot:
    head: ProjectHead
    project: SchematicProject


class ProjectService:
    """Only in-process trusted import is writable in P1.1."""

    def __init__(self, repository: ProjectRepository, catalog: CatalogResolver | None = None):
        self.repository = repository
        self.catalog = catalog if catalog is not None else CatalogResolver()

    @classmethod
    def for_workspace(cls, trusted_root: Path) -> "ProjectService":
        return cls(LocalProjectStore(trusted_root))

    def import_circuit(
        self, circuit: Circuit, graph: ExternalWireGraph, *,
        project_id: str, idempotency_key: str, title: str,
        strokes_um: tuple[int, ...], scenario: PotentialScenario | None = None,
        source_tag: str = "trusted-inprocess-e3",
    ) -> ProjectSnapshot:
        """Trusted in-process use only; not bound as a public MCP tool."""
        project = SchematicProject.from_circuit(
            project_id, title, circuit, graph, self.catalog,
            strokes_um=strokes_um, scenario=scenario, source_tag=source_tag,
        )
        report = self._report(project, generation=1)
        if any(item["severity"] == "error" for item in report["diagnostics"]):
            raise ProjectError("VALIDATION_REJECTED", "Source Circuit/Graph has ERC errors")
        head = self.repository.create_initial(project, idempotency_key)
        return ProjectSnapshot(head, project)

    def create_empty_project(
        self, *, project_id: str, title: str, idempotency_key: str,
        source_tag: str = "trusted-inprocess-e3",
    ) -> ProjectSnapshot:
        """Create a new empty persisted E3 project (generation 1).

        The project is an immutable initial revision holding an empty Circuit
        and ExternalWireGraph. project_id and idempotency_key must be canonical
        UUIDs; title follows the same rules as import_circuit. Replaying the
        same idempotency_key with the same inputs returns the existing HEAD;
        a different key for an existing project_id raises
        PROJECT_ALREADY_EXISTS, and the same key with different data raises
        IDEMPOTENCY_CONFLICT.
        """
        project_uuid(project_id)
        try:
            project_uuid(idempotency_key)
        except ProjectError as exc:
            raise ProjectError(
                "INVALID_ARGUMENT", "idempotency_key must be a canonical UUID",
            ) from exc
        if type(title) is not str or not title or len(title) > 256:
            raise ProjectError(
                "INVALID_ARGUMENT", "title must be a bounded non-empty string",
            )
        return self.import_circuit(
            Circuit((), ()), ExternalWireGraph((), ()),
            project_id=project_id, idempotency_key=idempotency_key,
            title=title, strokes_um=(), scenario=None, source_tag=source_tag,
        )

    def open_project(self, project_id: str, revision: str | None = None
                     ) -> ProjectSnapshot:
        head, record = self.repository.read(project_id, revision)
        project = SchematicProject.from_record(record, self.catalog)
        requested = revision if revision is not None else head.revision
        if project.revision != requested:
            raise ProjectError("STORAGE_CORRUPT", "Loaded project identity disagrees with revision")
        if any(item["severity"] == "error" for item in self._report(
            project, generation=head.generation
        )["diagnostics"]):
            raise ProjectError("VALIDATION_REJECTED", "Stored model ERC failed")
        return ProjectSnapshot(head, project)

    def get_snapshot(self, project_id: str, revision: str | None = None
                     ) -> ProjectSnapshot:
        return self.open_project(project_id, revision)

    def validate_project(self, project_id: str, revision: str | None = None
                         ) -> dict[str, Any]:
        snapshot = self.open_project(project_id, revision)
        return self._report(snapshot.project, snapshot.head.generation)

    @staticmethod
    def _summary(snapshot: ProjectSnapshot) -> dict[str, Any]:
        project = snapshot.project
        return {
            "schema_version": 1,
            "project_kind": "E3",
            "project_id": project.project_id,
            "project_revision": project.revision,
            "head_revision": snapshot.head.revision,
            "generation": snapshot.head.generation,
            "title": project.title,
            "component_count": len(project.circuit.components),
            "net_count": len(project.circuit.nets),
            "wire_segment_count": len(project.graph.segments),
            "junction_count": len(project.graph.junctions),
            "catalog_part_count": len(project.catalog_lock),
            "read_only": True,
        }

    def open_project_info(self, project_id: str,
                          revision: str | None = None) -> dict[str, Any]:
        """Typed summary; actual model is loaded and independently validated."""
        return self._summary(self.open_project(project_id, revision))

    def list_projects(self, project_ids: tuple[str, ...]) -> dict[str, Any]:
        """Discover ONLY operator-allowed UUIDs, never scan workspace files."""
        if not isinstance(project_ids, tuple) or len(project_ids) > 32:
            raise ProjectError("PROJECT_ACCESS_DENIED", "Invalid bounded project scope")
        projects: list[dict[str, Any]] = []
        for project_id in sorted(set(project_ids)):
            try:
                projects.append(self.open_project_info(project_id))
            except ProjectError as exc:
                if exc.code != "PROJECT_NOT_FOUND":
                    raise
        return {"schema_version": 1, "project_kind": "E3",
                "read_only": True, "count": len(projects), "projects": projects}

    def describe_project(self, project_id: str,
                         revision: str | None = None) -> dict[str, Any]:
        """Exact original model, physical contacts, actual net/wire geometry."""
        from .evidence import model_manifest

        snapshot = self.open_project(project_id, revision)
        manifest = model_manifest(snapshot.project, self.catalog)
        return {**self._summary(snapshot), "model": manifest}

    def render_project(
        self, project_id: str, revision: str, *, mode: str = "clean",
        reference: str | None = None, target_dpi: int = 500,
    ) -> ProjectView:
        if revision is None:
            raise ProjectError("REVISION_REQUIRED", "Render must use an immutable SHA")
        snapshot = self.open_project(project_id, revision)
        visual = render(snapshot.project, self.catalog, mode=mode,
                        reference=reference, target_dpi=target_dpi)
        return ProjectView(visual.svg, visual.png, {
            **visual.metadata, "generation": snapshot.head.generation,
            "diagnostics_revision": snapshot.project.revision,
        })

    def export_project_view(
        self, project_id: str, revision: str, *, mode: str = "clean",
        reference: str | None = None, target_dpi: int = 500,
    ) -> dict[str, Any]:
        """Trusted local export; no user-selected filesystem path.

        The saved SVG/PNG are derived artifacts of the exact immutable
        revision, never an alternative source of electrical topology.
        No general MCP write endpoint exposes this operation.
        """
        view = self.render_project(
            project_id, revision, mode=mode, reference=reference,
            target_dpi=target_dpi,
        )
        artifacts = self.repository.write_view(
            project_id, revision, view.metadata["view_id"], view.svg, view.png,
        )
        return {**view.metadata, "artifacts": artifacts}

    def apply_transaction(
        self, project_id: str, expected_revision: str, expected_generation: int,
        idempotency_key: str, commands: list[MutationCommand],
    ) -> ProjectSnapshot:
        """Atomically apply validated typed mutation commands to a project.

        CAS semantics: the caller must present the exact HEAD revision and
        generation they read. If another agent advanced the project first,
        ProjectError(CONFLICT) is raised and no bytes change. Idempotency is
        guaranteed by the durable idempotency_key recorded in HEAD: replaying
        the same key against the same parent returns the already committed
        result. Commands are applied to an in-memory copy; the model is fully
        revalidated (Circuit and ExternalWireGraph) before any write.
        """
        if not isinstance(expected_generation, int) or expected_generation < 1:
            raise ProjectError("INVALID_ARGUMENT", "expected_generation must be >= 1")
        if not isinstance(idempotency_key, str) or not idempotency_key:
            raise ProjectError("INVALID_ARGUMENT", "idempotency_key is required")
        try:
            project_uuid(idempotency_key)
        except ProjectError as exc:
            raise ProjectError("INVALID_ARGUMENT", "idempotency_key must be a canonical UUID") from exc
        if not isinstance(commands, list) or not commands:
            raise ProjectError("INVALID_ARGUMENT", "At least one mutation command is required")
        for command in commands:
            try:
                validate_mutation_command(command)
            except (TypeError, ValueError) as exc:
                raise ProjectError("INVALID_COMMAND", str(exc)) from exc

        snapshot = self.open_project(project_id, expected_revision)
        next_project = self._apply_commands(snapshot.project, commands)
        if next_project.revision == snapshot.head.revision:
            # No-op transaction: no bytes change, treat as a successful
            # idempotent read of the current head.
            return snapshot
        if snapshot.head.generation != expected_generation:
            # The caller's generation is stale. This is only acceptable for an
            # idempotent replay: same idempotency key that already advanced
            # this same parent and committed the identical request.
            current = self.open_project(project_id)
            request_sha = digest(canonical_bytes({
                "revision": next_project.revision, "project": project_id,
            }))
            head_record = self.repository.read_head(project_id)
            if head_record.get("idempotency_key") == idempotency_key:
                if head_record.get("request_sha256") == request_sha:
                    return current
                raise ProjectError(
                    "IDEMPOTENCY_CONFLICT", "Key reused for different data",
                )
            raise ProjectError(
                "CONFLICT", "Generation changed since the caller read the project",
            )
        report = self._report(next_project, expected_generation + 1)
        if any(item["severity"] == "error" for item in report["diagnostics"]):
            raise ProjectError("VALIDATION_REJECTED", "Transaction would produce ERC errors")
        head = self.repository.commit_transaction(
            project_id, snapshot.head, next_project, idempotency_key,
        )
        return ProjectSnapshot(head, next_project)

    def _apply_commands(
        self, project: SchematicProject, commands: list[MutationCommand],
    ) -> SchematicProject:
        """Apply commands to immutable model copies; never mutate the source."""
        components = list(project.circuit.components)
        nets = list(project.circuit.nets)
        current_graph = project.graph
        strokes = list(project.stroke_widths_um)
        references = {c.reference for c in components}
        net_by_name = {n.name: n for n in nets}

        for command in commands:
            if isinstance(command, AddComponentCommand):
                if command.reference in references:
                    raise ProjectError("REFERENCE_CONFLICT", command.reference)
                part, symbol = self.catalog.resolve(command.part_id)
                nominal = None
                if command.nominal is not None:
                    nominal = Quantity.from_record(command.nominal)
                    if nominal.kind != part.nominal_kind:
                        raise ProjectError("NOMINAL_MISMATCH", command.reference)
                components.append(ComponentInstance(
                    command.reference, command.part_id,
                    Point(*command.origin_um),
                    Transform(command.rotation, command.mirror_x), nominal,
                ))
                references.add(command.reference)
            elif isinstance(command, MoveComponentCommand):
                component = next(
                    (c for c in components if c.reference == command.reference), None,
                )
                if component is None:
                    raise ProjectError("UNKNOWN_COMPONENT", command.reference)
                rotation = component.transform.rotation if command.rotation is None else command.rotation
                mirror = component.transform.mirror_x if command.mirror_x is None else command.mirror_x
                original_index = components.index(component)
                moved = ComponentInstance(
                    component.reference, component.part_id,
                    Point(*command.origin_um), Transform(rotation, mirror),
                    component.nominal,
                )
                # Moving a component with attached conductors: only the
                # two-contact nets whose members are exactly the moved pin
                # and one fixed pin can be re-routed by the sheet adapter
                # (MCP-ROUTE-01). Anything else (branching shared nets,
                # same-component pairs, multi-segment foreign topologies)
                # fails closed with WIRE_MOVE_BLOCKED: no junction authoring.
                _, symbol = self.catalog.resolve(component.part_id)
                old_pins = component.pin_positions(symbol)
                old_positions = set(old_pins.values())
                new_pins = moved.pin_positions(symbol)
                attached = [
                    s for s in current_graph.segments
                    if s.start in old_positions or s.end in old_positions
                ]
                branch_plan = None
                planned = None
                if attached:
                    planned = _plan_move_reroutes(
                        components, nets, current_graph.segments, strokes,
                        self.catalog, project.catalog_lock, component,
                        moved, old_pins, new_pins, attached,
                        junctions=current_graph.junctions,
                    )
                    if planned is None:
                        branch_plan = _plan_branch_move(
                            components, nets, current_graph.segments, strokes,
                            self.catalog, project.catalog_lock, component, moved,
                            old_pins, new_pins, attached,
                            junctions=current_graph.junctions,
                        )
                if attached and branch_plan is not None:
                    # Branching shared nets (TOP/RIGHT): keep the untouched
                    # topology and junctions, replace only the tail segment of
                    # each pin up to its anchor (a bend or a junction) with a
                    # fresh low-level orthogonal route. The full candidate is
                    # validated afterwards; failure commits nothing.
                    branch_routes, remaining_segments, remaining_strokes = branch_plan
                    branch_components = list(components)
                    branch_components[original_index] = moved
                    keepouts = _move_keepouts(
                        branch_components, self.catalog, old_pins, old_positions,
                        set(old_pins.values()) | set(new_pins.values()),
                        [anchor for _, anchor, _, _ in branch_routes]
                        + [new_pins[number] for number, _, _, _ in branch_routes],
                    )
                    new_segments: list[tuple[WireSegment, int]] = []
                    planned_wires: list[WireObstacle] = []
                    branch_bounds = _sheet_route_bounds(
                        branch_components, current_graph, strokes, self.catalog,
                        max_cells=50_000,
                    )
                    for moved_pin_number, anchor, net_name, stroke in branch_routes:
                        start = new_pins[moved_pin_number]
                        # The kept remainder of the same branch touches the
                        # anchor (e.g. a wire running to a junction at the bend).
                        # Its centerline meets the anchor by construction, so
                        # treating it as a foreign obstacle would block the
                        # anchor itself with ROUTE_PORT_BLOCKED. Exclude every
                        # same-net segment incident to the anchor; the final
                        # candidate still passes validate_external_wires.
                        obstacles = [
                            (segment, value)
                            for segment, value in zip(remaining_segments, remaining_strokes, strict=False)
                            if not (
                                segment.net_name == net_name
                                and anchor in (segment.start, segment.end)
                            )
                        ]
                        foreign = tuple(
                            [
                                WireObstacle(
                                    f"project-wire-{i}", Line(segment.start, segment.end),
                                    stroke_um=value, net_name=None,
                                )
                                for i, (segment, value) in enumerate(obstacles)
                            ] + planned_wires
                        )
                        route = route_two_pins(
                            start, anchor, keepouts=keepouts, foreign_wires=foreign,
                            stroke_um=stroke, bounds=branch_bounds,
                        )
                        if not route.ok:
                            codes = ", ".join(sorted({d.code for d in route.diagnostics}))
                            raise ProjectError(
                                "ROUTE_FAILED",
                                f"MoveComponent cannot re-route {net_name} for "
                                f"{command.reference}: {codes}",
                            )
                        for a, b in zip(route.points, route.points[1:], strict=False):
                            segment = WireSegment(a, b, net_name)
                            new_segments.append((segment, stroke))
                            planned_wires.append(
                                WireObstacle(
                                    f"planned-{len(planned_wires)}",
                                    Line(a, b), stroke_um=stroke, net_name=None,
                                )
                            )
                    kept_segments = list(remaining_segments)
                    kept_strokes = list(remaining_strokes)
                    kept_segments.extend(s for s, _ in new_segments)
                    kept_strokes.extend(v for _, v in new_segments)
                    current_graph = ExternalWireGraph(
                        tuple(kept_segments), current_graph.junctions,
                    )
                    strokes = kept_strokes
                elif attached:
                    if planned is None:
                        raise ProjectError(
                            "WIRE_MOVE_BLOCKED",
                            f"{command.reference} has attached conductors; route required",
                        )
                    reroute_nets, route_foreign, route_stroke = planned
                    candidate_components = list(components)
                    candidate_components[original_index] = moved
                    candidate_circuit = Circuit(
                        tuple(candidate_components), tuple(nets),
                    )
                    parts, symbols = self.catalog.verify(list(project.catalog_lock))
                    foreign_obstacles = [
                        WireObstacle(
                            f"project-wire-{i}", Line(segment.start, segment.end),
                            stroke_um=value, net_name=None,
                        )
                        for i, (segment, value) in enumerate(
                            zip(route_foreign, route_stroke, strict=False),
                        )
                    ]
                    new_segments: list[tuple[WireSegment, int]] = []
                    move_bounds = _sheet_route_bounds(
                        candidate_components, current_graph, strokes,
                        self.catalog, max_cells=50_000,
                    )
                    for net_name, (pin_a, pin_b), stroke in reroute_nets:
                        route = route_circuit_two_pins(
                            candidate_circuit, parts, symbols, pin_a, pin_b,
                            net_name=net_name,
                            foreign_wires=tuple(foreign_obstacles),
                            stroke_um=stroke, bounds=move_bounds,
                        )
                        if not route.ok:
                            codes = ", ".join(sorted({d.code for d in route.diagnostics}))
                            raise ProjectError(
                                "ROUTE_FAILED",
                                f"MoveComponent cannot re-route {net_name} for "
                                f"{command.reference}: {codes}",
                            )
                        for a, b in zip(route.points, route.points[1:], strict=False):
                            segment = WireSegment(a, b, net_name)
                            new_segments.append((segment, stroke))
                            foreign_obstacles.append(
                                WireObstacle(
                                    f"planned-{len(foreign_obstacles)}",
                                    Line(a, b), stroke_um=stroke, net_name=None,
                                )
                            )
                    kept_segments: list[WireSegment] = []
                    kept_strokes: list[int] = []
                    for segment, value in zip(
                        route_foreign, route_stroke, strict=False,
                    ):
                        kept_segments.append(segment)
                        kept_strokes.append(value)
                    kept_segments.extend(s for s, _ in new_segments)
                    kept_strokes.extend(v for _, v in new_segments)
                    current_graph = ExternalWireGraph(
                        tuple(kept_segments), current_graph.junctions,
                    )
                    strokes = kept_strokes
                components[original_index] = moved
            elif isinstance(command, ConnectPinsCommand):
                first, second = (PinRef(ref, num) for ref, num in command.pins)
                first_net = next((n for n in nets if first in n.members), None)
                second_net = next((n for n in nets if second in n.members), None)
                if first_net is not None and second_net is not None:
                    if first_net.name == second_net.name:
                        continue
                    raise ProjectError(
                        "NET_MERGE_DENIED",
                        "ConnectPins would merge two distinct Nets",
                    )
                if first_net is not None or second_net is not None:
                    raise ProjectError(
                        "NET_MERGE_DENIED",
                        "One pin is already in a Net; explicit merge is not allowed",
                    )
                target = command.net_name
                if not target:
                    raise ProjectError("NET_NAME_REQUIRED", "A new Net needs an explicit name")
                if target in net_by_name:
                    raise ProjectError("NET_NAME_CONFLICT", target)
                first_pos = _pin_world_position(components, self.catalog, first)
                second_pos = _pin_world_position(components, self.catalog, second)
                if first_pos == second_pos:
                    raise ProjectError("COINCIDENT_PINS", "Pins share the same world position")
                nets.append(Net(target, (first, second)))
                net_by_name[target] = nets[-1]
                # Physical implementation of the new connection: an orthogonal
                # route from the sheet-aware adapter (all other contacts and
                # catalog keepouts are forbidden, existing wires are foreign
                # obstacles, the generated wire is electrically re-checked).
                # Fail closed: if no route is found, nothing is committed.
                stroke = strokes[0] if strokes else 300
                candidate = Circuit(tuple(components), tuple(nets))
                parts, symbols = self.catalog.verify(list(project.catalog_lock))
                # Geometry-only obstacles: the sheet adapter rejects foreign
                # wires that claim a declared net (it cannot verify ownership
                # from geometry alone), so existing routes are passed without
                # net_name. Electrical soundness is proven by the final
                # ExternalWireGraph validation of the whole candidate.
                foreign = tuple(
                    WireObstacle(
                        f"project-wire-{i}", Line(segment.start, segment.end),
                        stroke_um=value, net_name=None,
                    )
                    for i, (segment, value) in enumerate(
                        zip(current_graph.segments, strokes, strict=False),
                    )
                )
                route = route_circuit_two_pins(
                    candidate, parts, symbols, first, second,
                    net_name=target, foreign_wires=foreign, stroke_um=stroke,
                    bounds=_sheet_route_bounds(
                        components, current_graph, strokes, self.catalog,
                        max_cells=_CONNECTION_ROUTE_MAX_CELLS,
                    ),
                    max_cells=_CONNECTION_ROUTE_MAX_CELLS,
                )
                if not route.ok:
                    codes = ", ".join(sorted({d.code for d in route.diagnostics}))
                    raise ProjectError(
                        "ROUTE_FAILED",
                        f"ConnectPins cannot be routed between {first.reference}.{first.number} "
                        f"and {second.reference}.{second.number}: {codes}",
                    )
                routed_segments = tuple(
                    WireSegment(a, b, target)
                    for a, b in zip(route.points, route.points[1:], strict=False)
                )
                current_graph = ExternalWireGraph(
                    (*current_graph.segments, *routed_segments),
                    current_graph.junctions,
                )
                strokes.extend([stroke] * len(routed_segments))
            elif isinstance(command, DisconnectPinsCommand):
                first, second = (PinRef(ref, num) for ref, num in command.pins)
                first_net = next((n for n in nets if first in n.members), None)
                second_net = next((n for n in nets if second in n.members), None)
                if first_net is None or second_net is None or first_net.name != second_net.name:
                    raise ProjectError("PIN_NOT_CONNECTED", "Pins are not in the same Net")
                remaining = tuple(p for p in first_net.members if p not in (first, second))
                index = nets.index(first_net)
                if not remaining:
                    del nets[index]
                    net_by_name.pop(first_net.name, None)
                else:
                    nets[index] = Net(first_net.name, remaining)
                # Remove the conductor(s) that implemented this pin pair. The
                # route may be a single straight segment or a multi-segment
                # orthogonal path: walk connected same-net segments from the
                # two pin points and drop only the component containing both.
                first_pos = _pin_world_position(components, self.catalog, first)
                second_pos = _pin_world_position(components, self.catalog, second)
                removed = _connected_segments_between(
                    current_graph.segments, first_pos, second_pos, first_net.name,
                    junctions=current_graph.junctions,
                )
                kept_segments: list[WireSegment] = []
                kept_strokes: list[int] = []
                for segment, stroke_value in zip(
                    current_graph.segments, strokes, strict=False,
                ):
                    if segment in removed:
                        continue
                    kept_segments.append(segment)
                    kept_strokes.append(stroke_value)
                current_graph = ExternalWireGraph(tuple(kept_segments), current_graph.junctions)
                strokes = kept_strokes
            elif isinstance(command, RouteTwoPinsCommand):
                first, second = (PinRef(ref, num) for ref, num in command.pins)
                first_net = next((n for n in nets if first in n.members), None)
                second_net = next((n for n in nets if second in n.members), None)
                if first_net is None or second_net is None or first_net.name != second_net.name:
                    raise ProjectError("PIN_NOT_CONNECTED", "Pins are not in the same Net")
                if len(first_net.members) != 2:
                    raise ProjectError(
                        "ROUTE_NET_NOT_TWO_CONTACT",
                        f"Net {first_net.name} must contain exactly the two pins",
                    )
                # Remove the old conductor path of this net first: the sheet
                # adapter treats any foreign wire as an obstacle, and the net's
                # own segments connect its two pins by construction.
                first_pos = _pin_world_position(components, self.catalog, first)
                second_pos = _pin_world_position(components, self.catalog, second)
                removed = _connected_segments_between(
                    current_graph.segments, first_pos, second_pos, first_net.name,
                    junctions=current_graph.junctions,
                )
                # Keep the stroke of the conductor being replaced, not that of
                # the first unrelated segment that remains on the sheet.
                replaced_strokes = [
                    stroke_value
                    for segment, stroke_value in zip(
                        current_graph.segments, strokes, strict=False,
                    )
                    if segment in removed
                ]
                stroke = (
                    replaced_strokes[0] if replaced_strokes
                    else (strokes[0] if strokes else 300)
                )
                kept_segments: list[WireSegment] = []
                kept_strokes: list[int] = []
                for segment, stroke_value in zip(
                    current_graph.segments, strokes, strict=False,
                ):
                    if segment in removed:
                        continue
                    kept_segments.append(segment)
                    kept_strokes.append(stroke_value)
                foreign = tuple(
                    WireObstacle(
                        f"project-wire-{i}", Line(segment.start, segment.end),
                        stroke_um=value, net_name=None,
                    )
                    for i, (segment, value) in enumerate(
                        zip(kept_segments, kept_strokes, strict=False),
                    )
                )
                candidate = Circuit(tuple(components), tuple(nets))
                parts, symbols = self.catalog.verify(list(project.catalog_lock))
                route = route_circuit_two_pins(
                    candidate, parts, symbols, first, second,
                    net_name=first_net.name, foreign_wires=foreign,
                    stroke_um=stroke, bounds=_sheet_route_bounds(
                        components, current_graph, strokes, self.catalog,
                        max_cells=50_000,
                    ),
                )
                if not route.ok:
                    codes = ", ".join(sorted({d.code for d in route.diagnostics}))
                    raise ProjectError(
                        "ROUTE_FAILED",
                        f"RouteTwoPins cannot route {first_net.name} between "
                        f"{first.reference}.{first.number} and "
                        f"{second.reference}.{second.number}: {codes}",
                    )
                routed_segments = tuple(
                    WireSegment(a, b, first_net.name)
                    for a, b in zip(route.points, route.points[1:], strict=False)
                )
                if not routed_segments:
                    raise ProjectError(
                        "ROUTE_FAILED",
                        f"RouteTwoPins produced an empty route for {first_net.name}",
                    )
                current_graph = ExternalWireGraph(
                    (*kept_segments, *routed_segments), current_graph.junctions,
                )
                strokes = kept_strokes + [stroke] * len(routed_segments)
            elif isinstance(command, AttachPinToNetCommand):
                pin = PinRef(*command.pin)
                target_net = net_by_name.get(command.net_name)
                if target_net is None:
                    raise ProjectError("UNKNOWN_NET", command.net_name)
                pin_pos = _pin_world_position(components, self.catalog, pin)
                owner = next((n for n in nets if pin in n.members), None)
                if owner is not None:
                    raise ProjectError(
                        "PIN_ALREADY_CONNECTED",
                        f"{pin.reference}.{pin.number} is already in Net {owner.name}",
                    )
                same_net_segments = [
                    (segment, value)
                    for segment, value in zip(
                        current_graph.segments, strokes, strict=False,
                    )
                    if segment.net_name == target_net.name
                ]
                if not same_net_segments:
                    raise ProjectError(
                        "ROUTE_FAILED",
                        f"AttachPinToNet: Net {target_net.name} has no existing conductor",
                    )
                # MCP-ROUTE-02 guard: if the pin already lies strictly inside
                # a conductor of the target net, it is physically attached
                # there. Declare the T-junction at the pin and add no new
                # (duplicate) wire. A foreign conductor touching the pin would
                # short two nets, so fall through to the normal fail-closed
                # route instead.
                pin_on_target_interior = any(
                    _point_on_segment(segment, pin_pos)
                    and pin_pos not in (segment.start, segment.end)
                    for segment, _ in same_net_segments
                ) and not any(
                    segment.net_name != target_net.name
                    and _point_on_segment(segment, pin_pos)
                    for segment in current_graph.segments
                )
                if pin_on_target_interior:
                    junctions = current_graph.junctions
                    if pin_pos not in junctions:
                        junctions = (*junctions, pin_pos)
                    current_graph = ExternalWireGraph(
                        current_graph.segments, junctions,
                    )
                    index = nets.index(target_net)
                    nets[index] = Net(target_net.name, (*target_net.members, pin))
                    net_by_name[target_net.name] = nets[index]
                    continue
                # Anchor candidates on the existing conductor: segment ends
                # (pins and bends) plus declared junctions lying on the net.
                candidate_points: set[Point] = set()
                for segment, _ in same_net_segments:
                    candidate_points.add(segment.start)
                    candidate_points.add(segment.end)
                    # Grid-aligned orthogonal projection for a T-junction
                    # anchor on the conductor interior.
                    if segment.start.y == segment.end.y:
                        low = min(segment.start.x, segment.end.x)
                        high = max(segment.start.x, segment.end.x)
                        candidate_points.add(Point(
                            min(max(pin_pos.x, low), high), segment.start.y,
                        ))
                    elif segment.start.x == segment.end.x:
                        low = min(segment.start.y, segment.end.y)
                        high = max(segment.start.y, segment.end.y)
                        candidate_points.add(Point(
                            segment.start.x, min(max(pin_pos.y, low), high),
                        ))
                for junction in current_graph.junctions:
                    if any(
                        _point_on_segment(segment, junction)
                        for segment, _ in same_net_segments
                    ):
                        candidate_points.add(junction)
                # A new branch must never anchor on a foreign net's conductor:
                # adding a junction there would short two declared nets.
                candidate_points = {
                    point for point in candidate_points
                    if not any(
                        segment.net_name != target_net.name
                        and _point_on_segment(segment, point)
                        for segment in current_graph.segments
                    )
                }
                candidate_points.discard(pin_pos)
                candidates = sorted(
                    candidate_points,
                    key=lambda point: (
                        abs(point.x - pin_pos.x) + abs(point.y - pin_pos.y),
                        point.x, point.y,
                    ),
                )
                existing_junctions = set(current_graph.junctions)
                stroke = same_net_segments[0][1] if same_net_segments else (
                    strokes[0] if strokes else 300
                )
                routed_segments: tuple[WireSegment, ...] | None = None
                chosen_junction: Point | None = None
                last_codes = "NO_ANCHOR"
                attach_bounds = _sheet_route_bounds(
                    components, current_graph, strokes, self.catalog,
                    max_cells=_CONNECTION_ROUTE_MAX_CELLS,
                )
                for anchor in candidates:
                    # A new branch ending at the interior of an existing
                    # conductor needs an explicit junction; an end/bend or an
                    # already declared junction connects by shared endpoint.
                    needs_junction = (
                        anchor not in existing_junctions
                        and any(
                            _point_on_segment(segment, anchor)
                            and anchor not in (segment.start, segment.end)
                            for segment, _ in same_net_segments
                        )
                    )
                    # Same keepout policy as the move-tail router: every other
                    # physical pin and its escape corridor, plus UGO bodies.
                    allowed = [pin_pos, anchor]
                    keepouts = list(_move_keepouts(
                        components, self.catalog, {}, set(), set(), allowed,
                    ))
                    for instance in components:
                        _, other_symbol = self.catalog.resolve(instance.part_id)
                        keepouts.extend(
                            instance.transform.box(box).translated(instance.origin)
                            for box in other_symbol.routing_boxes
                        )
                    # Existing wires are geometry-only foreign obstacles (the
                    # full candidate graph proves electrical soundness). A
                    # same-net segment containing the anchor is not dropped
                    # entirely: its tail stays an obstacle with a one-grid gap
                    # around the anchor. The anchor itself is therefore free
                    # (no ROUTE_PORT_BLOCKED), but A* cannot ride along the
                    # existing conductor axis into an interior T-junction or
                    # an endpoint and duplicate ink (MCP-ROUTE-02).
                    obstacles: list[WireObstacle] = []
                    for index, (segment, value) in enumerate(
                        zip(current_graph.segments, strokes, strict=False),
                    ):
                        if (
                            segment.net_name == target_net.name
                            and _point_on_segment(segment, anchor)
                        ):
                            gap = _anchor_gap_um(stroke, value)
                            for part_index, line in enumerate(
                                _same_net_obstacle_lines(segment, anchor, gap),
                            ):
                                obstacles.append(WireObstacle(
                                    f"project-wire-{index}-{part_index}", line,
                                    stroke_um=value, net_name=None,
                                ))
                        else:
                            obstacles.append(WireObstacle(
                                f"project-wire-{index}",
                                Line(segment.start, segment.end),
                                stroke_um=value, net_name=None,
                            ))
                    foreign_obstacles = tuple(obstacles)
                    route = route_two_pins(
                        pin_pos, anchor, keepouts=tuple(keepouts),
                        foreign_wires=foreign_obstacles, stroke_um=stroke,
                        bounds=attach_bounds,
                        max_cells=_CONNECTION_ROUTE_MAX_CELLS,
                    )
                    if not route.ok:
                        last_codes = ", ".join(
                            sorted({d.code for d in route.diagnostics})
                        )
                        continue
                    candidate_segments = tuple(
                        WireSegment(a, b, target_net.name)
                        for a, b in zip(route.points, route.points[1:], strict=False)
                    )
                    # Cheap final guard: never accept a branch whose new
                    # segment duplicates existing same-net ink (or itself).
                    if _route_creates_same_net_overlap(
                        candidate_segments,
                        tuple(segment for segment, _ in same_net_segments),
                    ):
                        last_codes = "SAME_NET_OVERLAP"
                        continue
                    chosen_junction = anchor if needs_junction else None
                    routed_segments = candidate_segments
                    break
                if routed_segments is None:
                    raise ProjectError(
                        "ROUTE_FAILED",
                        f"AttachPinToNet cannot route {pin.reference}.{pin.number} "
                        f"to {target_net.name}: {last_codes}",
                    )
                junctions = current_graph.junctions
                if chosen_junction is not None and chosen_junction not in junctions:
                    junctions = (*junctions, chosen_junction)
                current_graph = ExternalWireGraph(
                    (*current_graph.segments, *routed_segments), junctions,
                )
                strokes.extend([stroke] * len(routed_segments))
                index = nets.index(target_net)
                nets[index] = Net(target_net.name, (*target_net.members, pin))
                net_by_name[target_net.name] = nets[index]

        circuit = Circuit(tuple(components), tuple(nets))
        return SchematicProject.from_circuit(
            project.project_id, project.title, circuit, current_graph,
            self.catalog, strokes_um=tuple(strokes),
            scenario=project.scenario, source_tag=project.source_tag,
        )

    def _report(self, project: SchematicProject, generation: int) -> dict[str, Any]:
        parts, symbols = self.catalog.verify(list(project.catalog_lock))
        diagnostics = [
            {"code": d.code, "severity": d.severity.value, "source": label,
             "subject": d.subject, "message": d.message}
            for label, found in (
                ("ExternalWireGraph", validate_external_wires(
                    project.circuit, project.graph, parts, symbols)),
                ("Circuit", validate_circuit(
                    project.circuit, parts, symbols, scenario=project.scenario)),
            )
            for d in found
        ]
        diagnostics.sort(key=lambda d: (
            d["source"], d["code"], str(d["subject"]), d["message"]
        ))
        return {
            "schema_version": 1, "project_id": project.project_id,
            "project_revision": project.revision, "project_kind": "E3",
            "generation": generation,
            "component_count": len(project.circuit.components),
            "net_count": len(project.circuit.nets),
            "wire_segment_count": len(project.graph.segments),
            "junction_count": len(project.graph.junctions),
            "status": ("ERROR" if any(d["severity"] == "error" for d in diagnostics)
                       else "WARN" if diagnostics else "PASS"),
            "diagnostics": diagnostics,
            "labels_check_status": "NOT_IMPLEMENTED",
            "normative_status": "DRAFT / NOT ESKD APPROVED",
        }


# Search-window margins tried, in order, for a whole-sheet route bounds box.
_SHEET_ROUTE_MARGINS_UM = (10_000, 4_000, 0)
_ROUTE_GRID_UM = 1000


def _route_window_cells(bounds: Box, grid_um: int = _ROUTE_GRID_UM) -> int:
    """Grid vertex count of a route window, matching two_pin_orthogonal._search."""
    xmin = -(-bounds.min_x // grid_um)
    ymin = -(-bounds.min_y // grid_um)
    xmax = bounds.max_x // grid_um
    ymax = bounds.max_y // grid_um
    width = xmax - xmin + 1
    height = ymax - ymin + 1
    if width <= 0 or height <= 0:
        return 0
    return width * height


def _sheet_geometry_box(
    components: list[ComponentInstance],
    graph: ExternalWireGraph,
    strokes: list[int],
    catalog: CatalogResolver,
) -> Box | None:
    """Union bbox of all sheet geometry: components, wires and junctions."""
    boxes: list[Box] = []
    for instance in components:
        _, symbol = catalog.resolve(instance.part_id)
        boxes.append(
            instance.transform.box(symbol.body_keepout).translated(instance.origin)
        )
        boxes.extend(
            instance.transform.box(box).translated(instance.origin)
            for box in symbol.routing_keepouts
        )
        for primitive in symbol.graphics:
            transformed = instance.transform.primitive(primitive, instance.origin)
            half = (
                primitive_stroke_width(primitive, symbol.line_width_um) + 1
            ) // 2
            boxes.append(primitive_bounds(transformed).expanded(half))
        for point in instance.pin_positions(symbol).values():
            boxes.append(Box(
                point.x - 1, point.y - 1, point.x + 1, point.y + 1,
            ))
    for segment, stroke in zip(graph.segments, strokes, strict=False):
        half = (stroke + 1) // 2
        boxes.append(Box(
            min(segment.start.x, segment.end.x),
            min(segment.start.y, segment.end.y),
            max(segment.start.x, segment.end.x) + 1,
            max(segment.start.y, segment.end.y) + 1,
        ).expanded(half))
    for junction in graph.junctions:
        boxes.append(Box(
            junction.x - 1, junction.y - 1, junction.x + 1, junction.y + 1,
        ))
    if not boxes:
        return None
    return Box(
        min(box.min_x for box in boxes),
        min(box.min_y for box in boxes),
        max(box.max_x for box in boxes),
        max(box.max_y for box in boxes),
    )


def _sheet_route_bounds(
    components: list[ComponentInstance],
    graph: ExternalWireGraph,
    strokes: list[int],
    catalog: CatalogResolver,
    *,
    max_cells: int,
    grid_um: int = _ROUTE_GRID_UM,
) -> Box | None:
    """Whole-sheet search bounds with the widest margin that fits max_cells.

    Tries margins 10_000, 4_000 and 0 µm and returns the first window whose
    grid cell count (counted exactly as _search does) is within max_cells.
    Returns None when even margin 0 exceeds max_cells, so the caller keeps the
    legacy endpoint-local adaptive window search.
    """
    base = _sheet_geometry_box(components, graph, strokes, catalog)
    if base is None:
        return None
    for margin in _SHEET_ROUTE_MARGINS_UM:
        candidate = base.expanded(margin)
        cells = _route_window_cells(candidate, grid_um)
        if 0 < cells <= max_cells:
            return candidate
    return None


def _plan_move_reroutes(
    components: list[ComponentInstance],
    nets: list[Net],
    segments: tuple[WireSegment, ...],
    strokes: list[int],
    catalog: CatalogResolver,
    catalog_lock: tuple[dict[str, Any], ...],
    old_component: ComponentInstance,
    moved: ComponentInstance,
    old_pins: dict[str, Point],
    new_pins: dict[str, Point],
    attached: list[WireSegment],
    junctions: tuple[Point, ...] = (),
) -> tuple[list[tuple[str, tuple[PinRef, PinRef], int]], list[WireSegment], list[int]] | None:
    """Validate that every attached conductor can be re-routed after a move.

    Supported case: each attached segment belongs to a two-contact declared
    net whose members are the moved physical pin and one pin of another
    component, and each such net has exactly one attached segment (no
    branches, no junctions, no same-component loops). Returns the list of
    (net_name, (moved_pin, fixed_pin), stroke_um) to re-route plus the
    remaining segment/stroke lists that stay as foreign obstacles. Returns
    None when the geometry cannot be safely represented (fail-closed
    WIRE_MOVE_BLOCKED).
    """
    stroke_by_id = {
        id(segment): value
        for segment, value in zip(segments, strokes, strict=False)
    }
    point_to_pin: dict[Point, PinRef] = {}
    for instance in components:
        if instance.reference == old_component.reference:
            pin_positions = old_pins
        else:
            _, other_symbol = catalog.resolve(instance.part_id)
            pin_positions = instance.pin_positions(other_symbol)
        for number, point in pin_positions.items():
            point_to_pin[point] = PinRef(instance.reference, number)
    net_members = {net.name: net.members for net in nets}
    net_segments: dict[str, list[WireSegment]] = {}
    for segment in segments:
        net_segments.setdefault(segment.net_name, []).append(segment)

    reroutes: list[tuple[str, tuple[PinRef, PinRef], int]] = []
    seen_nets: set[str] = set()
    replaced_ids: set[int] = set()
    for segment in attached:
        net_name = segment.net_name
        if net_name in seen_nets:
            continue
        seen_nets.add(net_name)
        members = net_members.get(net_name)
        # Only a two-contact net (the moved pin + one fixed pin of another
        # component) can be re-routed by the sheet adapter. Shared branching
        # nets would need junction authoring, which is not implemented.
        if members is None or len(members) != 2:
            return None
        moved_refs = [
            member for member in members
            if member.reference == old_component.reference
        ]
        fixed_refs = [
            member for member in members
            if member.reference != old_component.reference
        ]
        if len(moved_refs) != 1 or len(fixed_refs) != 1:
            return None
        moved_ref = moved_refs[0]
        fixed_ref = fixed_refs[0]
        if moved_ref.number not in old_pins or moved_ref.number not in new_pins:
            return None
        # The fixed end must resolve to a real physical pin of another component.
        if point_to_pin.get(old_pins[moved_ref.number]) != moved_ref:
            return None
        if not any(
            ref == fixed_ref for ref in point_to_pin.values()
        ):
            return None
        # The whole net must be one connected conductor island whose only
        # endpoints are the two pins (no extra junction stubs, no branch).
        own_segments = net_segments.get(net_name, [])
        if not any(s is segment for s in own_segments):
            return None
        island = _connected_segments_between(
            segments, old_pins[moved_ref.number],
            point_to_pin_fixed(fixed_ref, point_to_pin), net_name,
            junctions=junctions,
        )
        if island != frozenset(own_segments):
            return None
        stroke = stroke_by_id.get(id(segment), strokes[0] if strokes else 300)
        reroutes.append((net_name, (moved_ref, fixed_ref), stroke))
        replaced_ids.update(id(s) for s in own_segments)
    if not reroutes:
        return None
    remaining_segments = [
        segment for segment in segments if id(segment) not in replaced_ids
    ]
    remaining_strokes = [
        value for segment, value in zip(segments, strokes, strict=False)
        if id(segment) not in replaced_ids
    ]
    return reroutes, remaining_segments, remaining_strokes


def point_to_pin_fixed(ref: PinRef, point_to_pin: dict[Point, PinRef]) -> Point:
    """World point of a physical pin from the pre-move pin map."""
    for point, pin in point_to_pin.items():
        if pin == ref:
            return point
    raise ProjectError("UNKNOWN_PIN", f"{ref.reference}.{ref.number}")


def _plan_branch_move(
    components: list[ComponentInstance],
    nets: list[Net],
    segments: tuple[WireSegment, ...],
    strokes: list[int],
    catalog: CatalogResolver,
    catalog_lock: tuple[dict[str, Any], ...],
    old_component: ComponentInstance,
    moved: ComponentInstance,
    old_pins: dict[str, Point],
    new_pins: dict[str, Point],
    attached: list[WireSegment],
    junctions: tuple[Point, ...] = (),
) -> tuple[list[tuple[str, Point, str, int]], list[WireSegment], list[int]] | None:
    """Plan tail re-routes for a component moved with branching/shared nets.

    For each attached segment, find the nearest T-point from the moved pin:
    an interior point where another segment of the same net abuts, or a
    declared junction. The tail from the pin to that anchor is replaced and
    the rest of the segment (anchor to far end) is kept as a remainder
    segment with the same net and stroke. When no T-point exists, the far end
    of the segment is the anchor, provided it is a bend/junction of the same
    net or a physical pin of another component. Returns None when the
    topology cannot be represented safely (fail-closed).
    """
    if len(attached) != len(old_pins):
        return None
    stroke_by_id = {
        id(segment): value
        for segment, value in zip(segments, strokes, strict=False)
    }
    foreign_pins: set[Point] = set()
    for instance in components:
        if instance.reference == old_component.reference:
            continue
        _, other_symbol = catalog.resolve(instance.part_id)
        foreign_pins.update(instance.pin_positions(other_symbol).values())
    pin_by_point = {point: number for number, point in old_pins.items()}
    routes: list[tuple[int, Point, str, int]] = []
    replaced_ids: set[int] = set()
    remainder_segments: list[tuple[WireSegment, int]] = []
    for segment in attached:
        start_pin = pin_by_point.get(segment.start)
        end_pin = pin_by_point.get(segment.end)
        if start_pin is not None and end_pin is not None:
            return None
        if start_pin is not None:
            pin_number = start_pin
            pin_point = segment.start
            far_point = segment.end
            pin_is_start = True
        elif end_pin is not None:
            pin_number = end_pin
            pin_point = segment.end
            far_point = segment.start
            pin_is_start = False
        else:
            return None
        if pin_number not in old_pins or pin_number not in new_pins:
            return None
        same_net = [s for s in segments if s.net_name == segment.net_name]
        candidates: list[Point] = []
        for other in same_net:
            if other is segment:
                continue
            for point in (other.start, other.end):
                if point != pin_point and _point_on_segment(segment, point):
                    candidates.append(point)
        for junction in junctions:
            if junction != pin_point and _point_on_segment(segment, junction):
                candidates.append(junction)
        if candidates:
            anchor = min(
                candidates,
                key=lambda p: abs(p.x - pin_point.x) + abs(p.y - pin_point.y),
            )
        else:
            anchor = far_point
            # The far end must be a real bend/junction of the same net or a
            # physical pin of another component; otherwise the tail cannot be
            # reattached safely.
            anchor_touch = [
                s for s in same_net
                if s is not segment and anchor in (s.start, s.end)
            ]
            if not anchor_touch and anchor not in foreign_pins:
                return None
        if anchor in old_pins.values() and anchor != pin_point:
            return None
        stroke = stroke_by_id.get(id(segment), strokes[0] if strokes else 300)
        # Replace only the tail; the rest of the segment stays as a remainder.
        replaced_ids.add(id(segment))
        routes.append((pin_number, anchor, segment.net_name, stroke))
        if anchor != far_point:
            remainder = (
                WireSegment(anchor, far_point, segment.net_name)
                if pin_is_start
                else WireSegment(far_point, anchor, segment.net_name)
            )
            remainder_segments.append((remainder, stroke))
    if len(replaced_ids) != len(attached):
        return None
    remaining_segments = [
        segment for segment in segments if id(segment) not in replaced_ids
    ]
    remaining_strokes = [
        value for segment, value in zip(segments, strokes, strict=False)
        if id(segment) not in replaced_ids
    ]
    remaining_segments.extend(s for s, _ in remainder_segments)
    remaining_strokes.extend(v for _, v in remainder_segments)
    return routes, remaining_segments, remaining_strokes


def _move_keepouts(
    components: list[ComponentInstance],
    catalog: CatalogResolver,
    old_pins: dict[str, Point],
    old_positions: set[Point],
    moved_pins: set[Point],
    allowed: list[Point],
) -> tuple[Box, ...]:
    """Forbidden boxes for a re-routed tail: all other pins and corridors."""
    allowed_set = set(allowed)
    boxes: list[Box] = []
    for instance in components:
        _, symbol = catalog.resolve(instance.part_id)
        positions = instance.pin_positions(symbol)
        corridors = pin_corridors_for_component(symbol, instance)
        for number, point in positions.items():
            if point in allowed_set:
                continue
            boxes.append(Box(point.x - 1, point.y - 1, point.x + 1, point.y + 1))
            for corridor in corridors:
                if corridor.pin.number == number:
                    boxes.append(corridor.box)
    return tuple(boxes)


def _anchor_gap_um(stroke_um: int, foreign_stroke_um: int) -> int:
    """Gap around an anchor that keeps it outside the foreign-wire margin.

    route_two_pins expands each foreign wire bounding box by clearance plus
    both half-strokes; the cut of a same-net tail must leave the anchor (and
    its perpendicular grid approach) outside that closed box.
    """
    margin = (
        _ROUTE_CLEARANCE_UM
        + (stroke_um + 1) // 2
        + (foreign_stroke_um + 1) // 2
    )
    return max(_ROUTE_GRID_UM, margin + 1)


def _same_net_obstacle_lines(
    segment: WireSegment, anchor: Point, gap_um: int,
) -> tuple[Line, ...]:
    """Obstacle pieces of a same-net segment with a gap around the anchor.

    The anchor is a route contact and must stay free; the rest of the old
    conductor remains an obstacle so a branch cannot enter along its axis.
    """
    if segment.start.y == segment.end.y:
        low = min(segment.start.x, segment.end.x)
        high = max(segment.start.x, segment.end.x)
        lines: list[Line] = []
        if anchor.x - gap_um > low:
            lines.append(Line(
                Point(low, segment.start.y), Point(anchor.x - gap_um, segment.start.y),
            ))
        if anchor.x + gap_um < high:
            lines.append(Line(
                Point(anchor.x + gap_um, segment.start.y), Point(high, segment.start.y),
            ))
        return tuple(lines)
    if segment.start.x == segment.end.x:
        low = min(segment.start.y, segment.end.y)
        high = max(segment.start.y, segment.end.y)
        lines = []
        if anchor.y - gap_um > low:
            lines.append(Line(
                Point(segment.start.x, low), Point(segment.start.x, anchor.y - gap_um),
            ))
        if anchor.y + gap_um < high:
            lines.append(Line(
                Point(segment.start.x, anchor.y + gap_um), Point(segment.start.x, high),
            ))
        return tuple(lines)
    return (Line(segment.start, segment.end),)


def _segments_collinear_overlap(first: WireSegment, second: WireSegment) -> bool:
    """Strictly positive collinear overlap of two axis-aligned segments."""
    if (
        first.start.y == first.end.y
        and second.start.y == second.end.y
        and first.start.y == second.start.y
    ):
        return max(
            min(first.start.x, first.end.x), min(second.start.x, second.end.x),
        ) < min(
            max(first.start.x, first.end.x), max(second.start.x, second.end.x),
        )
    if (
        first.start.x == first.end.x
        and second.start.x == second.end.x
        and first.start.x == second.start.x
    ):
        return max(
            min(first.start.y, first.end.y), min(second.start.y, second.end.y),
        ) < min(
            max(first.start.y, first.end.y), max(second.start.y, second.end.y),
        )
    return False


def _route_creates_same_net_overlap(
    new_segments: tuple[WireSegment, ...],
    existing_segments: tuple[WireSegment, ...],
) -> bool:
    """True when a new route duplicates existing same-net or its own ink."""
    for index, segment in enumerate(new_segments):
        if any(
            _segments_collinear_overlap(segment, other)
            for other in existing_segments
        ):
            return True
        if any(
            _segments_collinear_overlap(segment, other)
            for other in new_segments[:index]
        ):
            return True
    return False


def _point_on_segment(segment: WireSegment, point: Point) -> bool:
    """Exact point-on-segment test with ValidateExternalWires ``_on_wire`` semantics."""
    return (
        (segment.end.x - segment.start.x) * (point.y - segment.start.y)
        - (segment.end.y - segment.start.y) * (point.x - segment.start.x)
        == 0
        and min(segment.start.x, segment.end.x)
        <= point.x
        <= max(segment.start.x, segment.end.x)
        and min(segment.start.y, segment.end.y)
        <= point.y
        <= max(segment.start.y, segment.end.y)
    )


def _connected_segments_between(
    segments: tuple[WireSegment, ...],
    first_pos: Point,
    second_pos: Point,
    net_name: str,
    junctions: tuple[Point, ...] = (),
) -> frozenset[WireSegment]:
    """Segments of a connected route that joins the two pin points.

    The ConnectPins route may be one straight segment or an orthogonal
    multi-segment path. Starting from same-net segments touching first_pos,
    walk adjacent segments: those sharing an endpoint, or those that both
    contain the same explicit junction point from ``junctions`` (an endpoint
    or an interior point of either segment, matching the external wire
    validator). If the reached component does not touch second_pos, return an
    empty set: the resulting model is still validated by the caller and fails
    closed there without a new error code.
    """
    same_net = [s for s in segments if s.net_name == net_name]
    if not same_net:
        return frozenset()
    explicit = tuple(junctions)
    visited: set[WireSegment] = set()
    stack = [s for s in same_net if first_pos in (s.start, s.end)]
    while stack:
        current = stack.pop()
        if current in visited:
            continue
        visited.add(current)
        endpoints = (current.start, current.end)
        shared_points = tuple(
            point for point in explicit if _point_on_segment(current, point)
        )
        # Join segments that share an endpoint, or that both contain the same
        # explicit junction point (conductive contact). No implicit T-junction
        # inference: only declared junctions connect crossing/abutting ends.
        stack.extend(
            other for other in same_net
            if other not in visited and (
                other.start in endpoints
                or other.end in endpoints
                or any(_point_on_segment(other, point) for point in shared_points)
            )
        )
    reaches = any(second_pos in (s.start, s.end) for s in visited)
    if not reaches:
        return frozenset()
    return frozenset(visited)


def _pin_world_position(
    components: list[ComponentInstance],
    catalog: CatalogResolver,
    pin: PinRef,
) -> Point:
    """World position of a physical pin through the locked symbol geometry."""
    component = next((c for c in components if c.reference == pin.reference), None)
    if component is None:
        raise ProjectError("UNKNOWN_COMPONENT", pin.reference)
    _, symbol = catalog.resolve(component.part_id)
    positions = component.pin_positions(symbol)
    if pin.number not in positions:
        raise ProjectError("UNKNOWN_PIN", f"{pin.reference}.{pin.number}")
    return positions[pin.number]
