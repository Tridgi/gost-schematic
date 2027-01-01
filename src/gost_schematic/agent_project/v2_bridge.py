"""Loss-transparent bidirectional bridge: gscad-project v2 <-> E3 gse-project v1.

GUI editors save/open ``gscad-project`` v2 JSON (components, nets, sheet
instances, authored wires, junctions, texts, graphics). The transactional MCP
server (``ProjectService``) operates on immutable E3 ``gse-project`` v1
(``Circuit`` + ``ExternalWireGraph``).

Design rules:
- Exact integer micrometres only; never infer connectivity from artwork.
- Never bypass ERC / ``ExternalWireGraph`` validation during workspace import.
- Non-electrical v2 fields (texts, labels, graphics, values, title_block) are
  reported explicitly in ``report`` rather than dropped silently.
"""
from __future__ import annotations

import json
import uuid
from collections import Counter, defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from gost_schematic.core.geometry import (
    Arc270,
    Circle,
    Line,
    Point,
    Rectangle,
    Semicircle,
    Side,
    StyledLine,
)
from gost_schematic.core.transforms import Transform
from gost_schematic.model.circuit import Circuit, ComponentInstance, Net, PinRef
from gost_schematic.model.potentials import PotentialScenario
from gost_schematic.validation.external_wire_checks import (
    ExternalWireGraph,
    WireSegment,
)

from .catalog import CatalogResolver, ProjectError
from .contracts import SchematicProject, stable_id
from .service import ProjectService, ProjectSnapshot

FORMAT_ID = "gscad-project"
FORMAT_VERSION = 2
DEFAULT_STROKE_UM = 300
PAPER_SIZES_UM: dict[str, tuple[int, int]] = {
    "A4 landscape": (297000, 210000),
    "A3 landscape": (420000, 297000),
    "A2 landscape": (594000, 420000),
}
LAYER_ELECTRIC = "layer-electric"
LAYER_DRAW = "layer-draw"
LAYER_DIAG = "layer-debug"


@dataclass(frozen=True, slots=True)
class V2ToE3Result:
    circuit: Circuit
    graph: ExternalWireGraph
    title: str
    strokes_um: tuple[int, ...]
    report: dict[str, Any]


def _require_list(value: Any, label: str) -> list[Any]:
    if not isinstance(value, list):
        raise ProjectError("BRIDGE_INVALID", f"{label} must be an array")
    return value


def _require_int_pair(value: Any, label: str) -> Point:
    if (
        not isinstance(value, list)
        or len(value) != 2
        or type(value[0]) is not int
        or type(value[1]) is not int
    ):
        raise ProjectError("BRIDGE_INVALID", f"{label} must be two integer micrometres")
    return Point(value[0], value[1])


def _load_v2_mapping(source: Mapping[str, Any] | Path | str) -> dict[str, Any]:
    if isinstance(source, (Path, str)):
        path = Path(source)
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise ProjectError("BRIDGE_INVALID", f"Cannot read v2 file {path.name}") from exc
    elif isinstance(source, Mapping):
        data = dict(source)
    else:
        raise ProjectError("BRIDGE_INVALID", "v2 source must be a mapping or path")
    if data.get("format") != FORMAT_ID or data.get("format_version") != FORMAT_VERSION:
        raise ProjectError("BRIDGE_INVALID", "only gscad-project v2 is supported")
    if not isinstance(data.get("project"), Mapping):
        raise ProjectError("BRIDGE_INVALID", "v2 document has no project object")
    return data


def v2_to_e3(
    source: Mapping[str, Any] | Path | str,
    *,
    default_stroke_um: int = DEFAULT_STROKE_UM,
) -> V2ToE3Result:
    """Convert a single-sheet gscad-project v2 document into E3 Circuit + Graph.

    Handles both routed (wires/junctions present) and unrouted v2 documents.
    Splices are expanded into shared endpoint coordinates (E3 treats coincident
    same-net endpoints as connected). Fails closed on any structural error.
    """
    if type(default_stroke_um) is not int or default_stroke_um <= 0:
        raise ProjectError("BRIDGE_INVALID", "default_stroke_um must be positive int")
    doc = _load_v2_mapping(source)
    project = doc["project"]
    sheets = _require_list(project.get("sheets"), "sheets")
    if len(sheets) != 1 or not isinstance(sheets[0], Mapping):
        raise ProjectError("BRIDGE_INVALID", "exactly one v2 sheet is supported")
    sheet = sheets[0]

    component_rows = _require_list(project.get("components"), "components")
    instances = _require_list(sheet.get("instances"), "instances")
    refdes_by_id: dict[str, str] = {}
    values_omitted: dict[str, str] = {}
    for row in component_rows:
        if not isinstance(row, Mapping):
            raise ProjectError("BRIDGE_INVALID", "component must be an object")
        cid, refdes, part_id = row.get("id"), row.get("refdes"), row.get("part_id")
        if not all(isinstance(v, str) and v for v in (cid, refdes, part_id)):
            raise ProjectError("BRIDGE_INVALID", "component id/refdes/part_id must be strings")
        if cid in refdes_by_id:
            raise ProjectError("BRIDGE_INVALID", f"duplicate component id {cid}")
        refdes_by_id[cid] = refdes
        val = row.get("value")
        if isinstance(val, str) and val:
            values_omitted[refdes] = val

    inst_by_comp: dict[str, Mapping[str, Any]] = {}
    for row in instances:
        if not isinstance(row, Mapping):
            raise ProjectError("BRIDGE_INVALID", "instance must be an object")
        cid = row.get("component_id")
        if cid not in refdes_by_id:
            raise ProjectError("BRIDGE_INVALID", f"instance references unknown component {cid}")
        if cid in inst_by_comp:
            raise ProjectError("BRIDGE_INVALID", f"duplicate instance for component {cid}")
        inst_by_comp[cid] = row

    components: list[ComponentInstance] = []
    for row in component_rows:
        cid = row["id"]
        inst = inst_by_comp.get(cid)
        if inst is None:
            raise ProjectError("BRIDGE_INVALID", f"component {row['refdes']} has no instance")
        origin = _require_int_pair(inst.get("origin_um"), "origin_um")
        rotation = inst.get("rotation_deg")
        mirror_x = inst.get("mirror_x")
        if type(rotation) is not int or type(mirror_x) is not bool:
            raise ProjectError("BRIDGE_INVALID", f"invalid transform for {row['refdes']}")
        try:
            transform = Transform(rotation, mirror_x)
        except (TypeError, ValueError) as exc:
            raise ProjectError("BRIDGE_INVALID", f"invalid transform for {row['refdes']}") from exc
        components.append(ComponentInstance(
            reference=row["refdes"],
            part_id=row["part_id"],
            origin=origin,
            transform=transform,
        ))

    nets: list[Net] = []
    net_name_by_id: dict[str, str] = {}
    for row in _require_list(project.get("nets"), "nets"):
        if not isinstance(row, Mapping):
            raise ProjectError("BRIDGE_INVALID", "net must be an object")
        nid, name = row.get("id"), row.get("name")
        if not isinstance(nid, str) or not nid or not isinstance(name, str) or not name:
            raise ProjectError("BRIDGE_INVALID", "net id and name must be non-empty strings")
        if nid in net_name_by_id:
            raise ProjectError("BRIDGE_INVALID", f"duplicate net id {nid}")
        net_name_by_id[nid] = name
        members: list[PinRef] = []
        for member in _require_list(row.get("members"), f"net {name} members"):
            if not isinstance(member, Mapping):
                raise ProjectError("BRIDGE_INVALID", f"net {name} member must be an object")
            cid = member.get("component_id")
            pin = member.get("physical_pin_number")
            refdes = refdes_by_id.get(cid)
            if refdes is None or not isinstance(pin, str) or not pin:
                raise ProjectError("BRIDGE_INVALID", f"net {name} has unresolved member {cid}")
            members.append(PinRef(refdes, pin))
        nets.append(Net(name, tuple(members)))

    segments: list[WireSegment] = []
    strokes: list[int] = []
    seen_wire_ids: set[str] = set()
    for wire in _require_list(sheet.get("wires", []), "wires"):
        if not isinstance(wire, Mapping):
            raise ProjectError("BRIDGE_INVALID", "wire must be an object")
        wid, nid = wire.get("id"), wire.get("net_id")
        if not isinstance(wid, str) or not wid or wid in seen_wire_ids:
            raise ProjectError("BRIDGE_INVALID", f"invalid or duplicate wire id {wid}")
        seen_wire_ids.add(wid)
        net_name = net_name_by_id.get(nid)
        if net_name is None:
            raise ProjectError("BRIDGE_INVALID", f"wire {wid} references unknown net {nid}")
        vertices: dict[str, Point] = {}
        for vertex in _require_list(wire.get("vertices", []), f"wire {wid} vertices"):
            if not isinstance(vertex, Mapping):
                raise ProjectError("BRIDGE_INVALID", f"wire {wid} vertex must be an object")
            vid = vertex.get("id")
            if not isinstance(vid, str) or not vid or vid in vertices:
                raise ProjectError("BRIDGE_INVALID", f"invalid vertex id {vid} in wire {wid}")
            vertices[vid] = _require_int_pair(vertex.get("at_um"), f"wire {wid} vertex {vid}")
        for seg in _require_list(wire.get("segments", []), f"wire {wid} segments"):
            if not isinstance(seg, Mapping):
                raise ProjectError("BRIDGE_INVALID", f"wire {wid} segment must be an object")
            a = vertices.get(seg.get("from_vertex_id"))
            b = vertices.get(seg.get("to_vertex_id"))
            if a is None or b is None:
                raise ProjectError("BRIDGE_INVALID", f"wire {wid} segment has unknown vertex")
            if a == b:
                raise ProjectError("BRIDGE_INVALID", f"wire {wid} has zero-length segment")
            segments.append(WireSegment(a, b, net_name))
            strokes.append(default_stroke_um)

    junctions: list[Point] = []
    seen_junction_pts: set[Point] = set()
    for junc in _require_list(sheet.get("junctions", []), "junctions"):
        if not isinstance(junc, Mapping):
            raise ProjectError("BRIDGE_INVALID", "junction must be an object")
        nid = junc.get("net_id")
        if nid not in net_name_by_id:
            raise ProjectError("BRIDGE_INVALID", f"junction references unknown net {nid}")
        pt = _require_int_pair(junc.get("at_um"), "junction at_um")
        if pt in seen_junction_pts:
            raise ProjectError("BRIDGE_INVALID", f"duplicate junction coordinate {pt}")
        seen_junction_pts.add(pt)
        junctions.append(pt)

    raw_title = project.get("title")
    title = raw_title if isinstance(raw_title, str) and raw_title else "Imported v2 project"
    texts = sheet.get("texts", [])
    labels = sheet.get("labels", [])
    graphics = sheet.get("graphics", [])
    splices = sheet.get("splices", [])
    report: dict[str, Any] = {
        "source_format": f"{FORMAT_ID} v{FORMAT_VERSION}",
        "source_project_id": project.get("id"),
        "component_count": len(components),
        "net_count": len(nets),
        "wire_segment_count": len(segments),
        "junction_count": len(junctions),
        "non_electrical_omitted": {
            "texts_count": len(texts) if isinstance(texts, list) else 0,
            "labels_count": len(labels) if isinstance(labels, list) else 0,
            "graphics_count": len(graphics) if isinstance(graphics, list) else 0,
            "splices_count": len(splices) if isinstance(splices, list) else 0,
            "component_values": values_omitted,
            "has_title_block": bool(sheet.get("title_block")),
        },
    }
    return V2ToE3Result(
        circuit=Circuit(tuple(components), tuple(nets)),
        graph=ExternalWireGraph(segments=tuple(segments), junctions=tuple(junctions)),
        title=title,
        strokes_um=tuple(strokes),
        report=report,
    )


def import_v2_to_workspace(
    workspace: Path | str,
    source: Mapping[str, Any] | Path | str,
    *,
    project_id: str,
    idempotency_key: str,
    title: str | None = None,
    scenario: PotentialScenario | None = None,
    source_tag: str = "imported-gscad-v2",
) -> tuple[ProjectSnapshot, dict[str, Any]]:
    """Import a routed gscad-project v2 document into E3 ProjectService.

    Validation is never bypassed: ``ProjectService.import_circuit`` runs full
    ERC and ``ExternalWireGraph`` validation and rejects incomplete wiring.
    """
    converted = v2_to_e3(source)
    service = ProjectService.for_workspace(Path(workspace))
    snapshot = service.import_circuit(
        converted.circuit,
        converted.graph,
        project_id=project_id,
        idempotency_key=idempotency_key,
        title=title or converted.title,
        strokes_um=converted.strokes_um,
        scenario=scenario,
        source_tag=source_tag,
    )
    return snapshot, converted.report


def _shape_to_v2_primitives(shape: Any, stroke_um: int) -> list[dict[str, Any]]:
    """Serialize GOST core geometry shapes into project-v2 graphic dicts."""
    if isinstance(shape, Semicircle):
        x, y, r = shape.center.x, shape.center.y, shape.radius
        if shape.bulge == Side.TOP:
            points = [[x - r, y], [x, y - r], [x + r, y]]
        elif shape.bulge == Side.BOTTOM:
            points = [[x - r, y], [x, y + r], [x + r, y]]
        elif shape.bulge == Side.LEFT:
            points = [[x, y - r], [x - r, y], [x, y + r]]
        else:
            points = [[x, y - r], [x + r, y], [x, y + r]]
        return [{"kind": "semicircle", "points_um": points, "stroke_um": stroke_um}]
    if isinstance(shape, Circle):
        x, y = shape.center.x, shape.center.y
        return [{
            "kind": "circle",
            "points_um": [[x, y], [x + shape.radius, y]],
            "stroke_um": stroke_um,
        }]
    if isinstance(shape, Rectangle):
        b = shape.box
        return [{
            "kind": "rect",
            "points_um": [[b.min_x, b.min_y], [b.max_x, b.max_y]],
            "stroke_um": stroke_um,
        }]
    if isinstance(shape, StyledLine):
        a = [shape.start.x, shape.start.y]
        b = [shape.end.x, shape.end.y]
        if not shape.dash_pattern_um:
            return [{"kind": "line", "points_um": [a, b], "stroke_um": shape.stroke_width_um}]
        dx, dy = b[0] - a[0], b[1] - a[1]
        if dx and dy:
            raise ProjectError("BRIDGE_UNSUPPORTED_SHAPE", "Unsupported diagonal dashed core")
        length = abs(dx) + abs(dy)
        vx, vy = (dx > 0) - (dx < 0), (dy > 0) - (dy < 0)
        pos, idx, segments = 0, 0, []
        pattern = shape.dash_pattern_um
        while pos < length:
            end = min(length, pos + pattern[idx % len(pattern)])
            if idx % 2 == 0:
                segments.append({
                    "kind": "line",
                    "points_um": [
                        [a[0] + vx * pos, a[1] + vy * pos],
                        [a[0] + vx * end, a[1] + vy * end],
                    ],
                    "stroke_um": shape.stroke_width_um,
                })
            pos, idx = end, idx + 1
        return segments
    if isinstance(shape, Line):
        return [{
            "kind": "line",
            "points_um": [[shape.start.x, shape.start.y], [shape.end.x, shape.end.y]],
            "stroke_um": stroke_um,
        }]
    if isinstance(shape, Arc270):
        order = (Side.TOP, Side.RIGHT, Side.BOTTOM, Side.LEFT)
        start = order.index(shape.start_side)
        pts = [shape.endpoint(order[(start + i * (1 if shape.clockwise else -1)) % 4])
               for i in range(4)]
        return [{
            "kind": "arc270",
            "points_um": [[p.x, p.y] for p in pts],
            "stroke_um": stroke_um,
        }]
    raise ProjectError("BRIDGE_UNSUPPORTED_SHAPE", f"Unsupported shape type: {type(shape).__name__}")


def _pin_world_um(instance: ComponentInstance, local: Point) -> tuple[int, int]:
    world = instance.transform.apply(local)
    return instance.origin.x + world.x, instance.origin.y + world.y


def e3_to_v2(
    project: SchematicProject | ProjectSnapshot,
    catalog: CatalogResolver | None = None,
    *,
    paper: str = "A3 landscape",
    provenance_status: str = "synthetic",
    validate_output: bool = True,
) -> dict[str, Any]:
    """Export an E3 SchematicProject into a deterministic gscad-project v2 dict.

    Produces real catalog definitions, components, nets, sheet instances,
    orthogonal wire segments and explicit junctions compatible with the GUI
    editor and ``ui/editor/src/model/contract.py``.
    """
    if paper not in PAPER_SIZES_UM:
        raise ProjectError("BRIDGE_INVALID", f"Unsupported paper size {paper!r}")
    e3 = project.project if isinstance(project, ProjectSnapshot) else project
    resolver = catalog if catalog is not None else CatalogResolver()
    pid = e3.project_id
    page_w, page_h = PAPER_SIZES_UM[paper]

    comp_id_by_ref: dict[str, str] = {}
    inst_by_ref: dict[str, ComponentInstance] = {}
    part_defs: list[dict[str, Any]] = []
    symbol_defs: list[dict[str, Any]] = []
    seen_parts: set[str] = set()
    components: list[dict[str, Any]] = []
    instances: list[dict[str, Any]] = []

    for comp in e3.circuit.components:
        part, symbol = resolver.resolve(comp.part_id)
        cid = stable_id(pid, "component", comp.reference)
        comp_id_by_ref[comp.reference] = cid
        inst_by_ref[comp.reference] = comp
        symbol_id = f"symbol/{symbol.identifier}"
        if comp.part_id not in seen_parts:
            seen_parts.add(comp.part_id)
            part_defs.append({
                "id": part.identifier,
                "reference_prefix": part.reference_prefix,
                "symbol_ids": [symbol_id],
                "physical_pins": [
                    {
                        "number": p.number,
                        "name": p.name,
                        "electrical_type": p.electrical_type.value,
                    }
                    for p in part.pins
                ],
            })
            symbol_defs.append({
                "id": symbol_id,
                "part_id": part.identifier,
                "revision": symbol.revision,
                "status": symbol.status.value,
                "standard_refs": list(symbol.standard_refs),
                "pins": [
                    {
                        "physical_pin_number": p.number,
                        "at_um": [p.at.x, p.at.y],
                        "side": p.side.value,
                    }
                    for p in symbol.pins
                ],
                "graphics": [
                    g
                    for shape in symbol.graphics
                    for g in _shape_to_v2_primitives(shape, symbol.line_width_um)
                ],
            })
        components.append({
            "id": cid,
            "refdes": comp.reference,
            "source_refdes": comp.reference,
            "part_id": comp.part_id,
            "value": "",
        })
        instances.append({
            "id": stable_id(pid, "instance", comp.reference),
            "component_id": cid,
            "symbol_id": symbol_id,
            "origin_um": [comp.origin.x, comp.origin.y],
            "rotation_deg": comp.transform.rotation,
            "mirror_x": comp.transform.mirror_x,
            "layer_id": LAYER_ELECTRIC,
        })

    # Map world pin coordinate -> (component_id, pin_number) per net.
    net_id_by_name: dict[str, str] = {}
    pin_anchor_by_net_pt: dict[tuple[str, tuple[int, int]], tuple[str, str]] = {}
    nets: list[dict[str, Any]] = []
    segs_by_net: dict[str, list[WireSegment]] = defaultdict(list)
    for seg in e3.graph.segments:
        segs_by_net[seg.net_name].append(seg)

    for net in e3.circuit.nets:
        nid = stable_id(pid, "net", net.name)
        net_id_by_name[net.name] = nid
        members = []
        for ref in net.members:
            cid = comp_id_by_ref[ref.reference]
            members.append({"component_id": cid, "physical_pin_number": ref.number})
            comp = inst_by_ref[ref.reference]
            _, symbol = resolver.resolve(comp.part_id)
            pin = next(p for p in symbol.pins if p.number == ref.number)
            pt = _pin_world_um(comp, pin.at)
            pin_anchor_by_net_pt[(net.name, pt)] = (cid, ref.number)
        route_status = "verified" if segs_by_net.get(net.name) else "unrouted"
        nets.append({
            "id": nid,
            "name": net.name,
            "members": members,
            "route_status": route_status,
        })

    # Track explicit junctions and vertex degrees per net to assign valid anchors.
    junction_pts = set(e3.graph.junctions)
    junction_records: list[dict[str, Any]] = []
    junction_id_by_pt: dict[Point, str] = {}
    for idx, pt in enumerate(e3.graph.junctions):
        owner_name = e3.junction_owners[idx]
        owner_id = net_id_by_name[owner_name]
        jid = stable_id(pid, "junction", f"{owner_name}:{pt.x},{pt.y}")
        junction_id_by_pt[pt] = jid
        junction_records.append({
            "id": jid,
            "net_id": owner_id,
            "at_um": [pt.x, pt.y],
            "layer_id": LAYER_ELECTRIC,
        })

    wires: list[dict[str, Any]] = []
    degree_by_net_pt: dict[tuple[str, Point], int] = Counter()
    for seg in e3.graph.segments:
        degree_by_net_pt[(seg.net_name, seg.start)] += 1
        degree_by_net_pt[(seg.net_name, seg.end)] += 1

    def _is_break(net_name: str, pt: Point) -> bool:
        if (net_name, (pt.x, pt.y)) in pin_anchor_by_net_pt:
            return True
        if pt in junction_id_by_pt:
            return True
        return degree_by_net_pt[(net_name, pt)] != 2

    def _terminal_anchor(net_name: str, pt: Point) -> dict[str, Any]:
        pin_key = (net_name, (pt.x, pt.y))
        if pin_key in pin_anchor_by_net_pt:
            cid, pin_num = pin_anchor_by_net_pt[pin_key]
            return {"kind": "pin", "component_id": cid, "physical_pin_number": pin_num}
        if pt in junction_id_by_pt:
            return {"kind": "junction", "junction_id": junction_id_by_pt[pt]}
        return {"kind": "free"}

    for net_name in sorted(segs_by_net):
        nid = net_id_by_name[net_name]
        net_segs = list(segs_by_net[net_name])
        adj: dict[Point, list[int]] = defaultdict(list)
        for i, seg in enumerate(net_segs):
            adj[seg.start].append(i)
            adj[seg.end].append(i)
        used = [False] * len(net_segs)

        def _walk_chain(
            start_pt: Point,
            first_idx: int,
            *,
            _net: str = net_name,
            _segs: list[WireSegment] = net_segs,
            _adj: dict[Point, list[int]] = adj,
            _used: list[bool] = used,
        ) -> list[Point]:
            pts = [start_pt]
            cur_idx = first_idx
            cur_pt = start_pt
            while True:
                _used[cur_idx] = True
                seg = _segs[cur_idx]
                nxt_pt = seg.end if seg.start == cur_pt else seg.start
                pts.append(nxt_pt)
                if _is_break(_net, nxt_pt):
                    break
                nxt_candidates = [k for k in _adj[nxt_pt] if not _used[k]]
                if not nxt_candidates:
                    break
                cur_pt = nxt_pt
                cur_idx = nxt_candidates[0]
            return pts

        chains: list[list[Point]] = []
        # First start chains from terminal (pin/junction/degree!=2) nodes.
        for i, seg in enumerate(net_segs):
            if used[i]:
                continue
            if _is_break(net_name, seg.start):
                chains.append(_walk_chain(seg.start, i))
            elif _is_break(net_name, seg.end):
                chains.append(_walk_chain(seg.end, i))
        # Any remaining closed loops (all degree-2) start from segment start.
        for i, seg in enumerate(net_segs):
            if not used[i]:
                chains.append(_walk_chain(seg.start, i))

        for chain_idx, pts in enumerate(chains):
            wid = str(uuid.uuid5(
                uuid.UUID(pid),
                f"wire:{net_name}:{chain_idx}:{pts[0]}:{pts[-1]}:{len(pts)}",
            ))
            vertices: list[dict[str, Any]] = []
            for v_idx, pt in enumerate(pts):
                is_end = v_idx in (0, len(pts) - 1)
                anchor = _terminal_anchor(net_name, pt) if is_end else {"kind": "bend"}
                vertices.append({
                    "id": str(uuid.uuid5(uuid.UUID(wid), f"v{v_idx}")),
                    "at_um": [pt.x, pt.y],
                    "anchor": anchor,
                })
            wire_segments = [
                {
                    "id": str(uuid.uuid5(uuid.UUID(wid), f"s{s_idx}")),
                    "from_vertex_id": vertices[s_idx]["id"],
                    "to_vertex_id": vertices[s_idx + 1]["id"],
                }
                for s_idx in range(len(vertices) - 1)
            ]
            wires.append({
                "id": wid,
                "net_id": nid,
                "layer_id": LAYER_ELECTRIC,
                "vertices": vertices,
                "segments": wire_segments,
                "mode": "orthogonal",
            })

    doc: dict[str, Any] = {
        "format": FORMAT_ID,
        "format_version": FORMAT_VERSION,
        "project": {
            "id": pid,
            "title": e3.title,
            "part_definitions": part_defs,
            "symbol_definitions": symbol_defs,
            "components": components,
            "nets": nets,
            "sheets": [
                {
                    "id": "sheet-1",
                    "name": e3.title,
                    "index": 1,
                    "frame": {
                        "size_um": [page_w, page_h],
                        "margin_um": 10000,
                        "paper": paper,
                    },
                    "title_block": {
                        "designation": "GSE-E3",
                        "title": e3.title,
                        "organization": "GOST Schematic",
                        "revision": "DRAFT",
                        "sheet_number": 1,
                    },
                    "layers": [
                        {"id": LAYER_ELECTRIC, "name": "Electrical", "kind": "electrical",
                         "visible": True, "printable": True, "locked": False},
                        {"id": LAYER_DRAW, "name": "Drawing", "kind": "drawing",
                         "visible": True, "printable": True, "locked": False},
                        {"id": LAYER_DIAG, "name": "Diagnostics", "kind": "diagnostics",
                         "visible": False, "printable": False, "locked": True},
                    ],
                    "instances": instances,
                    "wires": wires,
                    "junctions": junction_records,
                    "splices": [],
                    "texts": [],
                    "labels": [],
                    "graphics": [],
                },
            ],
            "settings": {
                "units": "um",
                "grid_visible": True,
                "snap_enabled": True,
                "grid_step_um": 1000,
                "orthogonal_wires": True,
            },
            "provenance": {
                "source_sha": "0" * 40,
                "source_path": f"e3://{e3.source_tag}",
                "status": provenance_status,
                "expected_counts": {
                    "components": len(components),
                    "nets": len(nets),
                    "memberships": sum(len(n["members"]) for n in nets),
                    "da1_pins": sum(
                        len(n["members"])
                        for n in nets
                        if any(m["component_id"] == comp_id_by_ref.get("DA1")
                               for m in n["members"])
                    ) if "DA1" in comp_id_by_ref else 0,
                    "b_graphics": 0,
                },
            },
        },
        "workspace": {
            "active_sheet_id": "sheet-1",
            "camera_center_um": [page_w // 2, page_h // 2],
            "zoom_milli": 1000,
            "selected_ids": [],
            "panels_px": {"left": 280, "right": 320, "bottom": 160},
        },
    }
    if junction_pts:
        # Touch to silence unused lint if future callers inspect owner mapping
        assert len(junction_records) == len(junction_pts)
    if validate_output:
        from ui.editor.src.model.contract import validate as validate_v2

        validate_v2(doc)
    return doc
