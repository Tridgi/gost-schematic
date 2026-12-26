"""Read-only catalog MCP tools (P1.2): real installed parts and symbols only.

These tools expose the *installed* versioned catalog without any mutation and
without requiring a saved project. Every item is resolved through
CatalogResolver (which verifies physical pins against the graphic symbol and
rejects image-derived guesses). Approval status is reported verbatim: all
current symbols are DRAFT and are not ГОСТ-approved; the code does not
upgrade or hide that fact.

The catalog functions are host-independent (no allowlist): they read only
the package's own catalog resources and never touch user files. A bounded
preview is rendered from real primitives and rasterized with resvg_py, the
same renderer used for project views.
"""
from __future__ import annotations

from typing import Any

from mcp.server.fastmcp import FastMCP
from mcp.types import ImageContent, TextContent, ToolAnnotations

from gost_schematic.agent_project.catalog import CatalogResolver, ProjectError
from gost_schematic.core.geometry import Point
from gost_schematic.engines.sheet_layout import SheetLayout
from gost_schematic.model.circuit import Circuit, ComponentInstance
from gost_schematic.rendering.sheet_svg import render_sheet_svg

MAX_CATALOG_ITEMS = 200
MAX_PAGE = 50
MAX_PREVIEW_PX = 1024
_PREVIEW_DPI = 300
_DRAFT_WARNING = "DRAFT symbol: not approved under ГОСТ/ЕСКД"


def _part_category(part_id: str) -> str:
    """Catalog category is the first dot-separated segment of the part ID."""
    return part_id.split(".", 1)[0]


def _pin_record(pin: Any) -> dict[str, Any]:
    return {
        "number": pin.number,
        "name": pin.name,
        "electrical_type": pin.electrical_type.value,
        "polarity": pin.polarity.value,
        "function": pin.function.value,
    }


def _catalog_entries(catalog: CatalogResolver) -> list[dict[str, Any]]:
    """Deterministic catalog index from the resolver's installed parts."""
    entries: list[dict[str, Any]] = []
    for part_id in sorted(catalog.parts):
        part = catalog.parts[part_id]
        symbol = catalog.symbols.get(part.symbol_id)
        if symbol is None:
            continue
        entries.append({
            "part_id": part.identifier,
            "category": _part_category(part.identifier),
            "reference_prefix": part.reference_prefix,
            "symbol_id": symbol.identifier,
            "symbol_revision": symbol.revision,
            "symbol_status": symbol.status.value,
            "nominal_kind": part.nominal_kind.value if part.nominal_kind else None,
            "pin_count": len(part.pins),
            "part_sha256": catalog.lock(part.identifier)["part_sha256"],
        })
    return entries


def list_catalog(
    category: str | None = None, search: str | None = None,
    cursor: int = 0, limit: int = 50,
) -> dict[str, Any]:
    """List installed physical parts with optional category/search/pagination."""
    if not isinstance(limit, int) or limit < 1 or limit > MAX_PAGE:
        raise ProjectError("INVALID_ARGUMENT", f"limit must be 1..{MAX_PAGE}")
    if not isinstance(cursor, int) or cursor < 0 or cursor > MAX_CATALOG_ITEMS:
        raise ProjectError("INVALID_ARGUMENT", "cursor is out of range")
    if category is not None and (not isinstance(category, str) or not category):
        raise ProjectError("INVALID_ARGUMENT", "category must be a non-empty string")
    if search is not None and (not isinstance(search, str) or not search.strip()):
        raise ProjectError("INVALID_ARGUMENT", "search must be a non-empty string")

    catalog = CatalogResolver()
    entries = _catalog_entries(catalog)
    if category is not None:
        entries = [e for e in entries if e["category"] == category]
    if search is not None:
        needle = search.strip().lower()
        entries = [
            e for e in entries
            if needle in e["part_id"].lower() or needle in (e["symbol_id"] or "").lower()
            or needle in (e["category"] or "").lower()
        ]
    page = entries[cursor:cursor + limit]
    next_cursor = cursor + limit if cursor + limit < len(entries) else None
    return {
        "schema_version": 1,
        "total": len(entries),
        "count": len(page),
        "cursor": cursor,
        "next_cursor": next_cursor,
        "items": page,
        "approval_status": "DRAFT",
    }


def describe_part(part_id: str) -> dict[str, Any]:
    """Full physical part definition, related symbol and DRAFT provenance."""
    if not isinstance(part_id, str) or not part_id:
        raise ProjectError("INVALID_ARGUMENT", "part_id is required")
    catalog = CatalogResolver()
    part, symbol = catalog.resolve(part_id)
    lock = catalog.lock(part.identifier)
    return {
        "schema_version": 1,
        "part_id": part.identifier,
        "category": _part_category(part.identifier),
        "reference_prefix": part.reference_prefix,
        "nominal_kind": part.nominal_kind.value if part.nominal_kind else None,
        "voltage_orientation_rule": part.voltage_orientation_rule.value,
        "symbol_id": symbol.identifier,
        "symbol_revision": symbol.revision,
        "symbol_status": symbol.status.value,
        "approval_status": symbol.status.value.upper(),
        "standard_refs": list(symbol.standard_refs),
        "line_width_um": symbol.line_width_um,
        "bounds_um": [symbol.bounds.min_x, symbol.bounds.min_y,
                      symbol.bounds.max_x, symbol.bounds.max_y],
        "pin_count": len(part.pins),
        "physical_pins": [_pin_record(pin) for pin in part.pins],
        "catalog_lock": lock,
        "warnings": [_DRAFT_WARNING] if symbol.status.value == "draft" else [],
    }


def get_pinout(part_id: str, include_graphic: bool = True) -> dict[str, Any]:
    """All physical pins plus distinct graphic connector coordinates (no OCR)."""
    if not isinstance(part_id, str) or not part_id:
        raise ProjectError("INVALID_ARGUMENT", "part_id is required")
    if type(include_graphic) is not bool:
        raise ProjectError("INVALID_ARGUMENT", "include_graphic must be boolean")
    catalog = CatalogResolver()
    part, symbol = catalog.resolve(part_id)
    lock = catalog.lock(part.identifier)
    graphic = {pin.number: pin for pin in symbol.pins}
    pins: list[dict[str, Any]] = []
    for pin in part.pins:
        record = _pin_record(pin)
        record["part_sha256"] = lock["part_sha256"]
        if include_graphic:
            g = graphic.get(pin.number)
            record["graphic_anchor_um"] = (
                [g.at.x, g.at.y] if g is not None else None
            )
        pins.append(record)
    graphic_numbers = set(graphic)
    physical_numbers = {pin.number for pin in part.pins}
    if graphic_numbers != physical_numbers:
        raise ProjectError("CATALOG_PIN_MISMATCH", part_id)
    return {
        "schema_version": 1,
        "part_id": part.identifier,
        "symbol_id": symbol.identifier,
        "symbol_revision": symbol.revision,
        "catalog_lock_sha256": lock["part_sha256"],
        "pin_count": len(pins),
        "physical_pins": pins,
        "approval_status": symbol.status.value.upper(),
        "warnings": [_DRAFT_WARNING] if symbol.status.value == "draft" else [],
    }


def preview_symbol_bytes(part_id: str, rotation: int = 0,
                         mirror_x: bool = False,
                         max_px: int = 512) -> tuple[str, bytes, dict[str, Any]]:
    """Render one symbol pose to SVG + PNG from genuine primitives."""
    if not isinstance(part_id, str) or not part_id:
        raise ProjectError("INVALID_ARGUMENT", "part_id is required")
    if type(rotation) is not int or rotation not in (0, 90, 180, 270):
        raise ProjectError("INVALID_ARGUMENT", "rotation must be 0, 90, 180 or 270")
    if type(mirror_x) is not bool:
        raise ProjectError("INVALID_ARGUMENT", "mirror_x must be boolean")
    if type(max_px) is not int or not 64 <= max_px <= MAX_PREVIEW_PX:
        raise ProjectError("INVALID_ARGUMENT", f"max_px must be 64..{MAX_PREVIEW_PX}")
    catalog = CatalogResolver()
    part, symbol = catalog.resolve(part_id)
    from gost_schematic.core.transforms import Transform
    component = ComponentInstance(
        "U1", part.identifier, Point(0, 0), Transform(rotation, mirror_x),
    )
    circuit = Circuit((component,), ())
    svg = render_sheet_svg(circuit, {part.identifier: symbol}, SheetLayout((), ()))
    # resvg_py needs pixel-valued width/height in a temporary copy; the
    # canonical SVG (in mm, with its metric viewBox) is returned unchanged.
    import xml.etree.ElementTree as ET
    root = ET.fromstring(svg)
    root.set("width", str(max_px))
    root.set("height", str(max_px))
    raster_svg = ET.tostring(root, encoding="unicode")
    try:
        import resvg_py
    except ImportError as exc:
        raise ProjectError("RASTERIZER_UNAVAILABLE", "Install the [mcp] extra") from exc
    try:
        png = resvg_py.svg_to_bytes(svg_string=raster_svg, width=max_px, height=max_px)
    except Exception as exc:
        raise ProjectError("RASTERIZATION_FAILED", type(exc).__name__) from exc
    if not png.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ProjectError("RASTERIZATION_FAILED", "Invalid PNG output")
    metadata = {
        "schema_version": 1,
        "part_id": part.identifier,
        "symbol_id": symbol.identifier,
        "symbol_revision": symbol.revision,
        "rotation": rotation,
        "mirror_x": mirror_x,
        "mime_type": "image/png",
        "pixels": [max_px, max_px],
        "approval_status": symbol.status.value.upper(),
        "warnings": [_DRAFT_WARNING] if symbol.status.value == "draft" else [],
    }
    return svg, png, metadata


def register_catalog_tools(mcp: FastMCP, read_only: ToolAnnotations) -> None:
    """Register the four read-only P1.2 catalog tools."""

    @mcp.tool(annotations=read_only)
    def schematic_list_catalog(
        category: str | None = None, search: str | None = None,
        cursor: int = 0, limit: int = 50,
    ) -> dict[str, Any]:
        """List installed physical parts (category/search/pagination, DRAFT status)."""
        try:
            return list_catalog(category, search, cursor, limit)
        except ProjectError as exc:
            raise ValueError(str(exc)) from None

    @mcp.tool(annotations=read_only)
    def schematic_describe_part(part_id: str) -> dict[str, Any]:
        """Full PartDefinition, related symbol, provenance and exact lock digest."""
        try:
            return describe_part(part_id)
        except ProjectError as exc:
            raise ValueError(str(exc)) from None

    @mcp.tool(annotations=read_only)
    def schematic_get_pinout(part_id: str, include_graphic: bool = True) -> dict[str, Any]:
        """Physical pin inventory with type/polarity/function and graphic anchors."""
        try:
            return get_pinout(part_id, include_graphic)
        except ProjectError as exc:
            raise ValueError(str(exc)) from None

    @mcp.tool(annotations=read_only)
    def schematic_preview_symbol(
        part_id: str, rotation: int = 0, mirror_x: bool = False,
        max_px: int = 512,
    ) -> list[ImageContent | TextContent]:
        """Render one symbol pose; real SVG-derived PNG plus DRAFT metadata."""
        try:
            _svg, png, metadata = preview_symbol_bytes(part_id, rotation, mirror_x, max_px)
        except ProjectError as exc:
            raise ValueError(str(exc)) from None
        import base64
        import json
        return [
            ImageContent(type="image", mimeType="image/png",
                         data=base64.b64encode(png).decode("ascii")),
            TextContent(type="text", text=json.dumps(metadata, ensure_ascii=False,
                                                     sort_keys=True, separators=(",", ":"))),
        ]
