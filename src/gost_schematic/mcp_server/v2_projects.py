"""Read-only MCP view of an exported ProjectV2 ``.gscad.json`` file.

This is the file boundary between the Node editor MCP (which authors ProjectV2
in memory and exports UTF-8 JSON) and the Python MCP (which returns real
``ImageContent``). It never writes the file, never infers nets from pixels and
never fabricates connectivity: signatures and net members come from the
validated ProjectV2 document itself.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import struct
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

from mcp.server.fastmcp import FastMCP
from mcp.types import ImageContent, TextContent, ToolAnnotations

from gost_schematic.agent_project.catalog import ProjectError

MAX_FILE_BYTES = 5_000_000
MAX_PNG_BYTES = 8_000_000
MAX_SVG_BYTES = 700_000
MAX_METADATA_BYTES = 700_000
MAX_DIMENSION = 4096
MAX_PIXELS = 12_000_000
MAX_PATH_CHARS = 512
MAX_PX = 4096
MIN_PX = 256

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
SVG_NS = "http://www.w3.org/2000/svg"
S = "{" + SVG_NS + "}"
ERROR_CODE = re.compile(r"^([A-Z][A-Z0-9_]{2,}):")
SHA256 = re.compile(r"^[0-9a-f]{64}$")

_REPO_ROOT = Path(__file__).resolve().parents[3]


def _ui_imports() -> tuple[Any, Any, Any, Any, Any]:
    """Import the existing ProjectV2 exporter and contract without rewriting it."""
    if (_REPO_ROOT / "ui" / "bridge" / "export" / "project_v2.py").is_file():
        root = str(_REPO_ROOT)
        if root not in sys.path:
            sys.path.insert(0, root)
    from ui.bridge.export.canonical import PAGE_UM, ExportRequest
    from ui.bridge.export.project_v2 import export_v2_svg
    from ui.editor.src.model.contract import digest, strict_loads
    return PAGE_UM, ExportRequest, export_v2_svg, digest, strict_loads


def _is_link(path: Path) -> bool:
    try:
        if path.is_symlink():
            return True
        is_junction = getattr(path, "is_junction", None)
        return bool(is_junction()) if callable(is_junction) else False
    except OSError:
        return True


def _root() -> Path:
    """Operator-scoped workspace; never derived from MCP tool arguments."""
    if os.environ.get("GSE_MCP_V2_ENABLED") != "1":
        raise ProjectError("PROJECT_ACCESS_DENIED", "v2 file tools disabled by host")
    raw = os.environ.get("GSE_MCP_V2_ROOT", "")
    if not raw or not os.path.isabs(raw):
        raise ProjectError("PROJECT_ACCESS_DENIED", "v2 root must be absolute")
    try:
        root = Path(raw).resolve(strict=True)
    except OSError:
        raise ProjectError("PROJECT_ACCESS_DENIED", "v2 root unavailable") from None
    if _is_link(Path(raw)) or not root.is_dir():
        raise ProjectError("PROJECT_ACCESS_DENIED", "v2 root is not a plain directory")
    return root


def _resolve_file(root: Path, file: str) -> tuple[Path, str]:
    if type(file) is not str or not file or len(file) > MAX_PATH_CHARS or "\x00" in file:
        raise ProjectError("INVALID_FILE", "file must be a relative .gscad.json path")
    if file.startswith(("/", "\\")) or ":" in file:
        raise ProjectError("INVALID_FILE", "file must be relative to the authorized root")
    parts = file.replace("\\", "/").split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise ProjectError("INVALID_FILE", "file path must not contain empty or dot segments")
    if not parts[-1].endswith(".gscad.json") or len(parts[-1]) <= len(".gscad.json"):
        raise ProjectError("INVALID_FILE", "file must end with .gscad.json")
    current = root
    for part in parts:
        current = current / part
        if _is_link(current):
            raise ProjectError("PROJECT_ACCESS_DENIED", "links are not authorized")
    try:
        resolved = current.resolve(strict=True)
    except OSError:
        raise ProjectError("FILE_NOT_FOUND", "v2 project file does not exist") from None
    if resolved != current or not resolved.is_relative_to(root):
        raise ProjectError("PROJECT_ACCESS_DENIED", "file resolves outside authorized root")
    if not resolved.is_file():
        raise ProjectError("INVALID_FILE", "v2 project path is not a regular file")
    try:
        size = resolved.stat().st_size
    except OSError:
        raise ProjectError("FILE_NOT_FOUND", "v2 project file is unavailable") from None
    if size > MAX_FILE_BYTES:
        raise ProjectError("FILE_TOO_LARGE", "v2 project file exceeds MCP read budget")
    return resolved, "/".join(parts)


def _page_for_frame(size_um: list[int], page_um: dict[str, tuple[int, int]]) -> tuple[str, str]:
    size = (int(size_um[0]), int(size_um[1]))
    for page, (width, height) in page_um.items():
        if size == (height, width):
            return page, "landscape"
        if size == (width, height):
            return page, "portrait"
    raise ProjectError("UNSUPPORTED_SHEET_PAGE", "sheet frame is not an A2/A3/A4 page size")


def _pixel_size(size_um: tuple[int, int], max_px: int) -> tuple[int, int]:
    width_um, height_um = size_um
    scale = max_px / max(width_um, height_um)
    width = max(1, round(width_um * scale))
    height = max(1, round(height_um * scale))
    if width > MAX_DIMENSION or height > MAX_DIMENSION or width * height > MAX_PIXELS:
        raise ProjectError("IMAGE_TOO_LARGE", "requested view exceeds MCP image budget")
    return width, height


def _png_size(png: bytes) -> tuple[int, int] | None:
    if len(png) < 24 or not png.startswith(PNG_SIGNATURE) or png[12:16] != b"IHDR":
        return None
    return struct.unpack(">II", png[16:24])


def _rasterize(svg: bytes, width: int, height: int) -> bytes:
    """Rasterize the canonical SVG with resvg; never re-draw the schematic."""
    ET.register_namespace("", SVG_NS)
    try:
        raster_root = ET.fromstring(svg)
    except ET.ParseError:
        raise ProjectError("RASTERIZATION_FAILED", "exported SVG is not parseable") from None
    # resvg_py 0.5 rejects physical "mm" lengths; pixels come from explicit args.
    raster_root.set("width", str(width))
    raster_root.set("height", str(height))
    raster_svg = ET.tostring(raster_root, encoding="unicode")
    try:
        import resvg_py
    except ImportError:
        raise ProjectError(
            "RASTERIZER_UNAVAILABLE", "Install 'gost-schematic[mcp]'") from None
    try:
        png = resvg_py.svg_to_bytes(svg_string=raster_svg, width=width, height=height)
    except Exception as exc:
        raise ProjectError(
            "RASTERIZATION_FAILED", f"resvg could not rasterize SVG: {type(exc).__name__}") from exc
    if not isinstance(png, (bytes, bytearray)):
        raise ProjectError("RASTERIZATION_FAILED", "Invalid PNG output")
    png = bytes(png)
    if len(png) > MAX_PNG_BYTES or _png_size(png) != (width, height):
        raise ProjectError("RASTERIZATION_FAILED", "Invalid PNG output")
    return png


def _svg_evidence(svg: bytes) -> dict[str, Any]:
    try:
        root = ET.fromstring(svg)
    except ET.ParseError:
        raise ProjectError("RASTERIZATION_FAILED", "exported SVG is not parseable") from None
    references: set[str] = set()
    net_annotations: set[str] = set()
    texts: list[str] = []
    for element in root.iter():
        reference = element.get("data-reference")
        if reference:
            references.add(reference)
        if element.tag == S + "text":
            # Wire groups also carry data-net as connectivity metadata; only printed
            # text is a visible net annotation on the sheet.
            net_name = element.get("data-net")
            if net_name:
                net_annotations.add(net_name)
            if element.text:
                texts.append(element.text)
    return {
        "references": sorted(references),
        "net_annotations": sorted(net_annotations),
        "text_elements": texts,
    }


def _render_v2_file(
    file: str, sheet_id: str | None, max_px: int, include_frame: bool,
    include_title: bool, include_svg: bool, expected_sha256: str | None,
) -> list[ImageContent | TextContent]:
    for name, value in (
        ("include_frame", include_frame), ("include_title", include_title),
        ("include_svg", include_svg),
    ):
        if type(value) is not bool:
            raise ProjectError("INVALID_ARGUMENT", f"{name} must be boolean")
    if type(max_px) is not int or isinstance(max_px, bool) or not (MIN_PX <= max_px <= MAX_PX):
        raise ProjectError("INVALID_ARGUMENT", f"max_px must be integer {MIN_PX}..{MAX_PX}")
    if sheet_id is not None and (type(sheet_id) is not str or not sheet_id or len(sheet_id) > 128):
        raise ProjectError("INVALID_ARGUMENT", "sheet_id must be a non-empty string")
    if expected_sha256 is not None and (
        type(expected_sha256) is not str or not SHA256.fullmatch(expected_sha256)
    ):
        raise ProjectError("INVALID_ARGUMENT", "expected_sha256 must be 64 lowercase hex characters")

    root = _root()
    path, relative = _resolve_file(root, file)
    raw = path.read_bytes()
    if len(raw) > MAX_FILE_BYTES:
        raise ProjectError("FILE_TOO_LARGE", "v2 project file exceeds MCP read budget")

    page_um, export_request, export_v2_svg, digest, strict_loads = _ui_imports()
    document = strict_loads(raw)
    sha = digest(document)
    if expected_sha256 is not None and expected_sha256 != sha:
        raise ProjectError("SOURCE_SHA_CONFLICT", "v2 project file changed")

    project = document["project"]
    sheets = project.get("sheets", [])
    selected_id = sheet_id if sheet_id is not None else document["workspace"]["active_sheet_id"]
    sheet = next((s for s in sheets if s.get("id") == selected_id), None)
    if sheet is None:
        raise ProjectError("UNKNOWN_SHEET", "sheet id not found in project")
    frame = sheet.get("frame") or {}
    size_um = tuple(int(v) for v in frame.get("size_um", ()))
    if len(size_um) != 2:
        raise ProjectError("UNSUPPORTED_SHEET_PAGE", "sheet frame size is missing")
    page, orientation = _page_for_frame(list(size_um), page_um)
    width, height = _pixel_size(size_um, max_px)

    request = export_request(
        page=page, orientation=orientation, dpi=300,
        include_frame=include_frame, include_title=include_title,
        strict_font=False, source_project_sha256=sha,
    )
    svg, warnings = export_v2_svg(document, selected_id, request, expected_project_sha256=sha)
    if len(svg) > 4_000_000:
        raise ProjectError("SVG_TOO_LARGE", "rendered SVG exceeds MCP read budget")
    evidence = _svg_evidence(svg)
    png = _rasterize(svg, width, height)

    refdes = {c["id"]: c["refdes"] for c in project.get("components", [])}
    nets = []
    for net in project.get("nets", []):
        members = []
        for member in net.get("members", []):
            component = refdes.get(member["component_id"], member["component_id"])
            members.append(f"{component}.{member['physical_pin_number']}")
        nets.append({
            "id": net["id"], "name": net["name"],
            "route_status": net["route_status"], "members": members,
        })
    components = [
        {"id": c["id"], "refdes": c["refdes"], "part_id": c["part_id"],
         "value": c.get("value")}
        for c in project.get("components", [])
    ]
    sheet_counts = {
        "instances": len(sheet.get("instances", [])),
        "wires": len(sheet.get("wires", [])),
        "junctions": len(sheet.get("junctions", [])),
        "splices": len(sheet.get("splices", [])),
        "texts": len(sheet.get("texts", [])),
        "labels": len(sheet.get("labels", [])),
        "graphics": len(sheet.get("graphics", [])),
    }
    metadata: dict[str, Any] = {
        "schema_version": 1,
        "kind": "gscad-project-v2-file-view",
        "file": relative,
        "project_sha256": sha,
        "project_title": project.get("title"),
        "approval": "DRAFT",
        "normative_status": "DRAFT / NOT ESKD APPROVED",
        "sheet_id": selected_id,
        "paper": f"{page} {orientation}",
        "sheet_um": [size_um[0], size_um[1]],
        "pixels": [width, height],
        "mime_type": "image/png",
        "png_sha256": hashlib.sha256(png).hexdigest(),
        "svg_sha256": hashlib.sha256(svg).hexdigest(),
        "rasterizer": "resvg_py",
        "warnings": list(warnings),
        "font_warning": (
            "OpenGost Type A is not embedded; text uses a fallback font and is "
            "NOT GOST-approved"
        ),
        "electrical_source": "declared in validated ProjectV2 nets, not inferred from pixels",
        "component_count": len(components),
        "net_count": len(nets),
        "components": components,
        "nets": nets,
        "sheet_counts": sheet_counts,
        "sheet_texts": [t.get("text") for t in sheet.get("texts", [])],
        "sheet_labels": [l.get("text") for l in sheet.get("labels", [])],
        "svg_evidence": evidence,
        "svg_included": include_svg,
        "image_blocks": 1,
    }
    encoded_metadata = json.dumps(
        metadata, sort_keys=True, ensure_ascii=False, separators=(",", ":"),
    )
    if len(encoded_metadata.encode("utf-8")) > MAX_METADATA_BYTES:
        raise ProjectError("METADATA_TOO_LARGE", "view metadata exceeds MCP read budget")
    if include_svg and len(svg) > MAX_SVG_BYTES:
        raise ProjectError("SVG_TOO_LARGE", "Source SVG exceeds MCP read budget")
    return [
        ImageContent(type="image", mimeType="image/png",
                     data=base64.b64encode(png).decode("ascii")),
        TextContent(type="text", text=encoded_metadata),
        *([TextContent(type="text", text=svg.decode("utf-8"))] if include_svg else []),
    ]


def _safe_read[T](call: Callable[[], T]) -> T:
    """Only stable machine-readable failure code; no filesystem disclosure."""
    try:
        return call()
    except ProjectError as exc:
        raise ValueError(f"{exc.code}: v2 project read rejected") from None
    except (OSError, ValueError, TypeError) as exc:
        match = ERROR_CODE.match(str(exc))
        code = match.group(1) if match else "PROJECT_READ_FAILED"
        raise ValueError(f"{code}: v2 project read rejected") from None


def register_v2_project_tools(mcp: FastMCP, read_only: ToolAnnotations) -> None:
    """Add the file-boundary read tool; no edits, imports or writes."""

    @mcp.tool(annotations=read_only)
    def schematic_render_project_file(
        file: str, sheet_id: str | None = None, max_px: int = 1600,
        include_frame: bool = True, include_title: bool = False,
        include_svg: bool = False, expected_sha256: str | None = None,
    ) -> list[ImageContent | TextContent]:
        """Render an exported ProjectV2 .gscad.json as real PNG ImageContent plus declared refdes/nets.

        Files are resolved only inside the operator-authorized GSE_MCP_V2_ROOT.
        The returned image is rasterized from the canonical SVG export; net
        members are read from the validated document, never from pixels.
        """
        def work() -> list[ImageContent | TextContent]:
            return _render_v2_file(
                file, sheet_id, max_px, include_frame, include_title,
                include_svg, expected_sha256,
            )
        return _safe_read(work)
