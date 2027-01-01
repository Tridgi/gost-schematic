"""MCP stdio server: native image/png blocks and independent circuit diagnostics."""

import base64
import json
import os
from pathlib import Path
from typing import Any

from mcp.server.fastmcp import FastMCP
from mcp.types import ImageContent, TextContent, ToolAnnotations

from gost_schematic.agent_api import vision
from gost_schematic.agent_api.visual_loop import (
    MAX_ITERATIONS_DEFAULT,
    loop_summary,
    view_metrics,
)

from .catalog_tools import register_catalog_tools
from .saved_projects import register_saved_project_tools
from .v2_projects import register_v2_project_tools
from .writes import register_write_tools

mcp = FastMCP("gost-schematic-vision", instructions=(
    "Electrical schematic inspection and editing: 19 MCP tools. "
    "6 vision tools + schematic_visual_loop_metrics on fixed specimens; images are "
    "authentic SVG-derived PNG. Use returned diagnostics from Circuit and "
    "ExternalWireGraph, never infer nets from pixels. DRAFT status is not ГОСТ approval. "
    "5 saved-project read tools (operator allowlist, default deny): "
    "schematic_list_projects, schematic_open_project, schematic_describe_project, "
    "schematic_validate_project, schematic_render_project. "
    "1 exported ProjectV2 file read tool (default deny under GSE_MCP_V2_ENABLED=1 "
    "and GSE_MCP_V2_ROOT): schematic_render_project_file. "
    "4 read-only catalog tools: schematic_list_catalog, schematic_describe_part, "
    "schematic_get_pinout, schematic_preview_symbol (installed catalog only). "
    "2 write tools, opt-in under GSE_P11_WRITE_ENABLED=1 and the same project allowlist: "
    "schematic_apply_transaction with typed commands "
    "AddComponent, MoveComponent, ConnectPins, DisconnectPins, RouteTwoPins, "
    "AttachPinToNet (CAS on revision+generation, idempotent by key); "
    "schematic_create_project to create a new empty E3 project for an allowlisted "
    "UUID (idempotent by key, returns generation 1); "
    "no raw patches or file paths. "
    "Render tools return ImageContent PNG plus JSON metadata text."
))


READ_ONLY = ToolAnnotations(
    readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False,
)


def _workspace() -> Path:
    """Environment is controlled by server operator, never by MCP tool arguments."""
    return Path(os.environ.get("GSE_MCP_WORKSPACE", os.getcwd())).resolve()


def _blocks(view: vision.View) -> list[ImageContent | TextContent]:
    return [
        ImageContent(type="image", mimeType="image/png",
                     data=base64.b64encode(view.png).decode("ascii")),
        TextContent(type="text", text=json.dumps(
            view.metadata, sort_keys=True, ensure_ascii=False, separators=(",", ":")
        )),
    ]


@mcp.tool(annotations=READ_ONLY)
def schematic_render_overview(
    project_ref: str = "six-part", mode: str = "clean", max_px: int = 1600,
) -> list[ImageContent | TextContent]:
    """Full six-part schematic as real SVG-derived PNG + view metadata."""
    return _blocks(vision.render_overview(project_ref, mode, max_px, _workspace()))


@mcp.tool(annotations=READ_ONLY)
def schematic_inspect_region(
    project_ref: str, selector: dict[str, Any], padding_mm: float = 3,
    target_dpi: int = 300, mode: str = "diagnostic",
) -> list[ImageContent | TextContent]:
    """High-resolution view by reference/pin/net/mm bounding box, re-rasterized from SVG."""
    return _blocks(vision.inspect_region(
        project_ref, selector, padding_mm, target_dpi, mode, _workspace(),
    ))


@mcp.tool(annotations=READ_ONLY)
def schematic_inspect_component(
    project_ref: str, reference: str, padding_mm: float = 3,
    target_dpi: int = 300, mode: str = "diagnostic",
) -> list[ImageContent | TextContent]:
    """Inspect physical symbol, pin positions, refdes and neighboring wires."""
    return _blocks(vision.inspect_component(
        project_ref, reference, padding_mm, target_dpi, mode, _workspace(),
    ))


@mcp.tool(annotations=READ_ONLY)
def schematic_inspect_connection(
    project_ref: str, a: dict[str, str], b: dict[str, str],
    padding_mm: float = 3, target_dpi: int = 250, mode: str = "diagnostic",
) -> list[ImageContent | TextContent]:
    """Inspect declared two-pin net with independent authored-wire diagnostics."""
    return _blocks(vision.inspect_connection(
        project_ref, a, b, padding_mm, target_dpi, mode, _workspace(),
    ))


@mcp.tool(annotations=READ_ONLY)
def schematic_get_diagnostics(
    project_ref: str = "six-part", check: str = "all",
) -> dict[str, Any]:
    """Structured ERC and authored conductor graph diagnostics, not image recognition."""
    return vision.diagnostics(project_ref, check)


@mcp.tool(annotations=READ_ONLY)
def schematic_list_views(project_ref: str = "six-part") -> dict[str, Any]:
    """Discover available read-only specimen views and current project revision."""
    return vision.list_views(project_ref)


@mcp.tool(annotations=READ_ONLY)
def schematic_visual_loop_metrics(
    project_ref: str = "six-part", max_iterations: int = MAX_ITERATIONS_DEFAULT,
    mode: str = "clean", max_px: int = 800,
    components: list[str] | None = None,
) -> dict[str, Any]:
    """Bounded visual-loop budget + metrics for overview and component crops.

    Renders an overview and, optionally, one crop per listed component through
    the existing read-only vision renderer, then returns iteration budget and
    per-view metrics (revision, pixels, dpi, bbox, hashes, image_changed).
    Never decides PASS: verify the electric graph with the schematic tools.
    """
    budget = vision_budget(max_iterations)
    metrics: list[dict[str, Any]] = []
    overview = vision.render_overview(project_ref, mode, max_px)
    metrics.append(view_metrics(overview.metadata,
                                iteration=budget.consume(overview.metadata["view_id"])))
    for reference in (components or []):
        crop = vision.inspect_component(project_ref, reference, 3, 300, "diagnostic")
        metrics.append(view_metrics(crop.metadata,
                                    iteration=budget.consume(crop.metadata["view_id"])))
    return loop_summary(budget, metrics)


def vision_budget(max_iterations: int):
    from gost_schematic.agent_api.visual_loop import VisualLoopBudget
    try:
        return VisualLoopBudget(max_iterations=max_iterations)
    except ValueError as exc:
        raise ValueError(f"INVALID_ARGUMENT: {exc}") from exc


# Saved-project reads are independently operator-scoped and default-denied;
# the six existing P0 Vision tools retain their fixed-specimen behavior.
register_saved_project_tools(mcp, READ_ONLY)

# Exported ProjectV2 files are also operator-scoped and default-denied; the
# tool only reads authorized .gscad.json files and returns ImageContent.
register_v2_project_tools(mcp, READ_ONLY)

# P1.2 read-only catalog tools expose only the installed package catalog
# (no user files, no allowlist needed): list/describe/get_pinout/preview.
register_catalog_tools(mcp, READ_ONLY)

# Transactional writes are gated behind GSE_P11_WRITE_ENABLED and the same
# allowlist; no write tool is visible/usable without explicit host opt-in.
register_write_tools(mcp)

def main() -> None:
    # Never log to stdout: reserved for MCP protocol frames.
    mcp.run(transport="stdio")
