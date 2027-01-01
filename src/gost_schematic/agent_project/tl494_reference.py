"""MCP-TL494-01 stage 2: TL494 E695 v2 fixture -> E3 Circuit/ExternalWireGraph.

Pure, source-traced conversion plus an explicit trusted-workspace import.
Nothing is inferred from artwork: every ComponentInstance, PinRef and Net comes
directly from the v2 record. The v2 non-electrical "b" continuation graphics and
its visual label have no E3 representation (E3 stores only physical connectivity
and refdes labels generated from components); they are deliberately ignored.
"""
from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from gost_schematic.core.geometry import Point
from gost_schematic.core.transforms import Transform
from gost_schematic.model.circuit import Circuit, ComponentInstance, Net, PinRef
from gost_schematic.model.potentials import PotentialScenario
from gost_schematic.validation.external_wire_checks import ExternalWireGraph

from .catalog import ProjectError
from .service import ProjectService, ProjectSnapshot

FORMAT_ID = "gscad-project"
FORMAT_VERSION = 2
DEFAULT_SOURCE_TAG = "tl494-e695-v2"
DEFAULT_TITLE = "TL494 source E695 inventory, unrouted"
DEFAULT_FIXTURE = (
    Path(__file__).resolve().parents[3]
    / "ui" / "fixtures" / "tl494-source-e695-v2.gscad.json"
)


def load_v2_source(source_path: Path | str | None = None) -> dict[str, Any]:
    """Read and structurally gate a v2 gscad-project fixture; no network."""
    path = Path(source_path) if source_path is not None else DEFAULT_FIXTURE
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ProjectError("SOURCE_INVALID", f"Cannot read v2 fixture {path.name}") from exc
    if not isinstance(document, dict):
        raise ProjectError("SOURCE_INVALID", "fixture root is not an object")
    if document.get("format") != FORMAT_ID or document.get("format_version") != FORMAT_VERSION:
        raise ProjectError("SOURCE_INVALID", "only gscad-project v2 is supported")
    if not isinstance(document.get("project"), dict):
        raise ProjectError("SOURCE_INVALID", "fixture has no project object")
    return document


def _require_list(value: Any, label: str) -> list[Any]:
    if not isinstance(value, list):
        raise ProjectError("SOURCE_INVALID", f"{label} must be an array")
    return value


def _require_int_pair(value: Any, label: str) -> tuple[int, int]:
    if (
        not isinstance(value, list)
        or len(value) != 2
        or type(value[0]) is not int
        or type(value[1]) is not int
    ):
        raise ProjectError("SOURCE_INVALID", f"{label} must be two integer micrometres")
    return value[0], value[1]


def build_reference_circuit(
    source: Mapping[str, Any],
) -> tuple[Circuit, ExternalWireGraph]:
    """Convert v2 components/instances/nets into E3 typed connectivity.

    v2 wires/junctions are empty, so the E3 graph is exactly empty as well.
    The conversion fails closed on any structural inconsistency instead of
    guessing missing instances, unknown component IDs or unsupported rotations.
    """
    project = source.get("project")
    if not isinstance(project, Mapping):
        raise ProjectError("SOURCE_INVALID", "fixture has no project object")
    sheets = _require_list(project.get("sheets"), "sheets")
    if len(sheets) != 1 or not isinstance(sheets[0], Mapping):
        raise ProjectError("SOURCE_INVALID", "exactly one v2 sheet is supported")
    sheet = sheets[0]
    wires = _require_list(sheet.get("wires", []), "wires")
    junctions = _require_list(sheet.get("junctions", []), "junctions")
    if wires or junctions:
        raise ProjectError(
            "SOURCE_INVALID", "unrouted v2 fixture must have no wires or junctions",
        )

    component_rows = _require_list(project.get("components"), "components")
    instances = _require_list(sheet.get("instances"), "instances")

    refdes_by_id: dict[str, str] = {}
    for row in component_rows:
        if not isinstance(row, Mapping):
            raise ProjectError("SOURCE_INVALID", "component must be an object")
        component_id = row.get("id")
        refdes = row.get("refdes")
        part_id = row.get("part_id")
        if not all(isinstance(v, str) and v for v in (component_id, refdes, part_id)):
            raise ProjectError("SOURCE_INVALID", "component id/refdes/part_id must be strings")
        if component_id in refdes_by_id:
            raise ProjectError("SOURCE_INVALID", f"duplicate component id {component_id}")
        refdes_by_id[component_id] = refdes

    instance_by_component: dict[str, Mapping[str, Any]] = {}
    for row in instances:
        if not isinstance(row, Mapping):
            raise ProjectError("SOURCE_INVALID", "instance must be an object")
        component_id = row.get("component_id")
        if component_id not in refdes_by_id:
            raise ProjectError("SOURCE_INVALID", f"instance for unknown component {component_id}")
        if component_id in instance_by_component:
            raise ProjectError("SOURCE_INVALID", f"duplicate instance for {component_id}")
        instance_by_component[component_id] = row

    components: list[ComponentInstance] = []
    for row in component_rows:
        component_id = row["id"]
        instance = instance_by_component.get(component_id)
        if instance is None:
            raise ProjectError(
                "SOURCE_INVALID", f"component {row['refdes']} has no sheet instance",
            )
        x, y = _require_int_pair(instance.get("origin_um"), "origin_um")
        rotation = instance.get("rotation_deg")
        mirror_x = instance.get("mirror_x")
        if type(rotation) is not int or type(mirror_x) is not bool:
            raise ProjectError(
                "SOURCE_INVALID", f"invalid transform for {row['refdes']}",
            )
        try:
            transform = Transform(rotation, mirror_x)
        except (TypeError, ValueError) as exc:
            raise ProjectError("SOURCE_INVALID", f"invalid transform for {row['refdes']}") from exc
        components.append(ComponentInstance(
            reference=row["refdes"],
            part_id=row["part_id"],
            origin=Point(x, y),
            transform=transform,
        ))

    nets: list[Net] = []
    for row in _require_list(project.get("nets"), "nets"):
        if not isinstance(row, Mapping):
            raise ProjectError("SOURCE_INVALID", "net must be an object")
        name = row.get("name")
        if not isinstance(name, str) or not name:
            raise ProjectError("SOURCE_INVALID", "net name must be non-empty")
        members: list[PinRef] = []
        for member in _require_list(row.get("members"), f"net {name} members"):
            if not isinstance(member, Mapping):
                raise ProjectError("SOURCE_INVALID", f"net {name} member must be an object")
            component_id = member.get("component_id")
            pin_number = member.get("physical_pin_number")
            refdes = refdes_by_id.get(component_id)
            if refdes is None or not isinstance(pin_number, str) or not pin_number:
                raise ProjectError(
                    "SOURCE_INVALID", f"net {name} has unresolved member {component_id}",
                )
            members.append(PinRef(refdes, pin_number))
        nets.append(Net(name, tuple(members)))

    return Circuit(tuple(components), tuple(nets)), ExternalWireGraph(
        segments=(), junctions=(),
    )


def non_electrical_items(source: Mapping[str, Any]) -> dict[str, list[Any]]:
    """v2 sheet graphics/labels that E3 has no field for (the visual 'b' items)."""
    project = source.get("project")
    sheets = project.get("sheets", []) if isinstance(project, Mapping) else []
    if not isinstance(sheets, list) or not sheets or not isinstance(sheets[0], Mapping):
        return {"labels": [], "graphics": []}
    sheet = sheets[0]
    labels = sheet.get("labels", [])
    graphics = sheet.get("graphics", [])
    return {
        "labels": list(labels) if isinstance(labels, list) else [],
        "graphics": list(graphics) if isinstance(graphics, list) else [],
    }


def import_reference_project(
    workspace: Path | str,
    *,
    project_id: str,
    idempotency_key: str,
    source_path: Path | str | None = None,
    title: str | None = None,
    scenario: PotentialScenario | None = None,
    source_tag: str = DEFAULT_SOURCE_TAG,
) -> ProjectSnapshot:
    """Trusted-workspace import of the v2 reference through ProjectService.

    Validation is not bypassed: ProjectService.import_circuit runs the real
    Circuit/ExternalWireGraph ERC and rejects the project if external wiring
    is incomplete (all 15 multi-pin nets are unrouted in this fixture).
    """
    source = load_v2_source(source_path)
    circuit, graph = build_reference_circuit(source)
    if title is None:
        project = source.get("project", {})
        raw_title = project.get("title") if isinstance(project, Mapping) else None
        title = raw_title if isinstance(raw_title, str) and raw_title else DEFAULT_TITLE
    service = ProjectService.for_workspace(Path(workspace))
    return service.import_circuit(
        circuit,
        graph,
        project_id=project_id,
        idempotency_key=idempotency_key,
        title=title,
        strokes_um=(),
        scenario=scenario,
        source_tag=source_tag,
    )
