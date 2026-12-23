"""Typed ProjectService P1.1; controlled import, immutable read, real ERC and images.

No component mutations or arbitrary JSON writes are exposed at this gate.
"""
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from gost_schematic.core.geometry import Line, Point
from gost_schematic.core.transforms import Transform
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
    ConnectPinsCommand,
    DisconnectPinsCommand,
    MoveComponentCommand,
    MutationCommand,
    validate_mutation_command,
)
from .contracts import SchematicProject, project_uuid
from .repository import LocalProjectStore, ProjectHead, ProjectRepository
from .view import ProjectView, render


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
                # Without a real orthogonal router, moving a component with
                # attached conductors would silently break route topology
                # (bends/junctions). Fail closed instead of guessing.
                _, symbol = self.catalog.resolve(component.part_id)
                old_positions = set(component.pin_positions(symbol).values())
                if any(
                    segment.start in old_positions or segment.end in old_positions
                    for segment in current_graph.segments
                ):
                    raise ProjectError(
                        "WIRE_MOVE_BLOCKED",
                        f"{command.reference} has attached conductors; route required",
                    )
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
    walk adjacent segments (sharing an endpoint, or an explicit junction point
    listed in ``junctions``). If the reached component does not touch
    second_pos, return an empty set: the resulting model is still validated
    by the caller and fails closed there without a new error code.
    """
    same_net = [s for s in segments if s.net_name == net_name]
    if not same_net:
        return frozenset()
    stop_points = frozenset(junctions)
    visited: set[WireSegment] = set()
    stack = [s for s in same_net if first_pos in (s.start, s.end)]
    while stack:
        current = stack.pop()
        if current in visited:
            continue
        visited.add(current)
        endpoints = (current.start, current.end)
        # Join segments that share an endpoint, or that both touch the same
        # explicit junction point (conductive contact). No implicit T-junction
        # inference: only declared junctions connect crossing/abutting ends.
        reachable = set(endpoints)
        stack.extend(
            s for s in same_net
            if s not in visited and (
                s.start in endpoints or s.end in endpoints
                or (s.start in stop_points and s.start in reachable)
                or (s.end in stop_points and s.end in reachable)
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
