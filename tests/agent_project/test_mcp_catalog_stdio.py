"""Real MCP ClientSession/stdio acceptance for P1.2 read-only catalog tools.

All four tools read only the installed package catalog (no user files, no
allowlist) and report the actual DRAFT approval status verbatim.
"""
import asyncio
import base64
import json
import os
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import ImageContent, TextContent

REQUIRED = {
    "schematic_list_catalog", "schematic_describe_part",
    "schematic_get_pinout", "schematic_preview_symbol",
}


def _text(response) -> str:
    return " ".join(item.text for item in response.content
                    if isinstance(item, TextContent))


def _object(response) -> dict:
    assert not response.isError, _text(response)
    return json.loads(_text(response))


def _stdio(env):
    return StdioServerParameters(
        command=sys.executable, args=["-m", "gost_schematic.mcp_server"], env=env,
    )


def _clean_env():
    return {key: value for key, value in os.environ.items()
            if not key.startswith("GSE_P11_")}


def test_catalog_tools_discovery_and_read_only_annotations():
    async def verify():
        async with stdio_client(_stdio(_clean_env())) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                announced = await session.list_tools()
                names = {tool.name for tool in announced.tools}
                assert REQUIRED <= names
                for tool in announced.tools:
                    if tool.name in REQUIRED:
                        assert tool.annotations is not None
                        assert tool.annotations.readOnlyHint is True
                        assert tool.annotations.destructiveHint is False
                        assert tool.annotations.openWorldHint is False
    asyncio.run(verify())


def test_catalog_tools_work_without_project_allowlist():
    """Catalog tools are host-independent: no GSE_P11_* env is required."""
    async def verify():
        async with stdio_client(_stdio(_clean_env())) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()

                listed = _object(await session.call_tool(
                    "schematic_list_catalog", {"limit": 5},
                ))
                assert listed["total"] > 0
                assert listed["count"] == 5
                assert listed["approval_status"] == "DRAFT"
                first = listed["items"][0]
                assert set(first) >= {
                    "part_id", "category", "reference_prefix", "symbol_id",
                    "symbol_revision", "symbol_status", "nominal_kind",
                    "pin_count", "part_sha256",
                }

                searched = _object(await session.call_tool(
                    "schematic_list_catalog", {"search": "electrolytic"},
                ))
                assert any(i["part_id"] == "capacitor.electrolytic"
                           for i in searched["items"])

                by_category = _object(await session.call_tool(
                    "schematic_list_catalog", {"category": "resistor"},
                ))
                assert all(i["category"] == "resistor" for i in by_category["items"])

                paged = _object(await session.call_tool(
                    "schematic_list_catalog", {"limit": 2, "cursor": 0},
                ))
                assert paged["next_cursor"] == 2
                page2 = _object(await session.call_tool(
                    "schematic_list_catalog", {"limit": 2, "cursor": 2},
                ))
                assert page2["items"] != paged["items"]

                described = _object(await session.call_tool(
                    "schematic_describe_part", {"part_id": "resistor.fixed"},
                ))
                assert described["part_id"] == "resistor.fixed"
                assert described["approval_status"] == "DRAFT"
                assert described["catalog_lock"]["part_id"] == "resistor.fixed"
                assert described["pin_count"] == len(described["physical_pins"])
                assert described["warnings"]

                pinout = _object(await session.call_tool(
                    "schematic_get_pinout",
                    {"part_id": "capacitor.electrolytic", "include_graphic": True},
                ))
                assert pinout["pin_count"] == len(pinout["physical_pins"])
                assert all(p["graphic_anchor_um"] is not None
                           for p in pinout["physical_pins"])
                assert all("electrical_type" in p and "polarity" in p
                           for p in pinout["physical_pins"])
    asyncio.run(verify())


def test_catalog_tool_errors_are_stable():
    async def verify():
        async with stdio_client(_stdio(_clean_env())) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                missing = await session.call_tool(
                    "schematic_describe_part", {"part_id": "no.such.part"},
                )
                assert missing.isError
                assert "CATALOG_PART_MISSING" in _text(missing)
                bad = await session.call_tool(
                    "schematic_list_catalog", {"limit": 999},
                )
                assert bad.isError
                assert "INVALID_ARGUMENT" in _text(bad)
                bad_pin = await session.call_tool(
                    "schematic_get_pinout", {"part_id": "resistor.fixed"},
                )
                assert not bad_pin.isError
                unknown = await session.call_tool(
                    "schematic_get_pinout", {"part_id": "no.such.part"},
                )
                assert unknown.isError
                assert "CATALOG_PART_MISSING" in _text(unknown)
    asyncio.run(verify())


def test_preview_symbol_returns_png_image_content_and_draft_warning():
    async def verify():
        async with stdio_client(_stdio(_clean_env())) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                response = await session.call_tool(
                    "schematic_preview_symbol",
                    {"part_id": "resistor.fixed", "rotation": 90, "max_px": 256},
                )
                assert not response.isError, _text(response)
                images = [c for c in response.content if isinstance(c, ImageContent)]
                assert len(images) == 1
                assert images[0].mimeType == "image/png"
                assert base64.b64decode(images[0].data).startswith(b"\x89PNG\r\n\x1a\n")
                meta = json.loads(_text(response))
                assert meta["part_id"] == "resistor.fixed"
                assert meta["rotation"] == 90
                assert meta["pixels"] == [256, 256]
                assert meta["approval_status"] == "DRAFT"
                assert meta["warnings"]
    asyncio.run(verify())