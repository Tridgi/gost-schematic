"""Real MCP ClientSession/stdio check of the server instructions.

The FastMCP initialize handshake must describe the actual 19-tool surface:
vision, saved-project reads, exported ProjectV2 reads, catalog reads and the
two opt-in write tools.
"""
import asyncio
import os
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

WRITE_TOOL = "schematic_apply_transaction"
CREATE_TOOL = "schematic_create_project"
V2_READ_TOOL = "schematic_render_project_file"


def _stdio(env):
    return StdioServerParameters(
        command=sys.executable, args=["-m", "gost_schematic.mcp_server"], env=env,
    )


def _clean_env():
    return {key: value for key, value in os.environ.items()
            if not key.startswith("GSE_P11_") and not key.startswith("GSE_MCP_V2_")}


def test_instructions_describe_actual_tools_and_write_gate():
    async def verify():
        async with stdio_client(_stdio(_clean_env())) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                initialized = await session.initialize()
                instructions = initialized.instructions or ""

                # Stale read-only claim must be gone.
                assert "No mutating tools exist" not in instructions
                assert "Read-only electrical schematic inspection" not in instructions

                # Current surface: 19 tools, including gated ProjectV2 read and write paths.
                assert "19" in instructions
                assert WRITE_TOOL in instructions
                assert CREATE_TOOL in instructions
                assert V2_READ_TOOL in instructions
                assert "GSE_P11_WRITE_ENABLED=1" in instructions
                assert "GSE_MCP_V2_ENABLED=1" in instructions
                for command in (
                    "AddComponent", "MoveComponent", "ConnectPins",
                    "DisconnectPins", "RouteTwoPins", "AttachPinToNet",
                ):
                    assert command in instructions
                for read_tool in (
                    "schematic_list_projects", "schematic_open_project",
                    "schematic_describe_project", "schematic_validate_project",
                    "schematic_render_project",
                ):
                    assert read_tool in instructions
                for catalog_tool in (
                    "schematic_list_catalog", "schematic_describe_part",
                    "schematic_get_pinout", "schematic_preview_symbol",
                ):
                    assert catalog_tool in instructions
                assert "schematic_visual_loop_metrics" in instructions
                assert "ImageContent" in instructions and "PNG" in instructions
                assert "revision+generation" in instructions
                assert "idempoten" in instructions.lower()

                # The advertised count matches actual tool discovery.
                announced = await session.list_tools()
                names = {tool.name for tool in announced.tools}
                assert len(names) == 19
                assert WRITE_TOOL in names
                assert CREATE_TOOL in names
                assert V2_READ_TOOL in names
    asyncio.run(verify())
