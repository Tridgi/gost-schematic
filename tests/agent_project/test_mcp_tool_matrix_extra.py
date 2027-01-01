"""QA audit: negative stdio coverage for vision/catalog tools and the
visual-loop metrics happy path.

Every call goes through a real MCP ClientSession over stdio against a seeded
GSE P11 workspace, matching the production transport.
"""
import asyncio
import json
import os
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import ImageContent, TextContent

from gost_schematic.agent_project.trusted_import import import_six_part

PID = "cf26bf02-8bf1-43bf-86aa-5f6a84bbcc51"
KEY = "72f3a7e5-272e-4323-a77b-5cf1c66fe77d"


def _env(workspace: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("GSE_P11_")}
    env["GSE_P11_READONLY_ENABLED"] = "1"
    env["GSE_P11_WRITE_ENABLED"] = "1"
    env["GSE_P11_WORKSPACE"] = str(workspace)
    env["GSE_P11_ALLOWED_PROJECT_IDS"] = PID
    return env


def _stdio(env):
    return StdioServerParameters(
        command=sys.executable, args=["-m", "gost_schematic.mcp_server"], env=env,
    )


def _text(response) -> str:
    return " ".join(
        item.text for item in response.content if isinstance(item, TextContent)
    )


def _object(response) -> dict:
    assert not response.isError, _text(response)
    if isinstance(response.structuredContent, dict):
        return response.structuredContent
    return json.loads(_text(response))


def _error(response) -> str:
    assert response.isError, response
    assert not any(isinstance(c, ImageContent) for c in response.content)
    return _text(response)


def _workspace(tmp_path: Path) -> Path:
    workspace = tmp_path / "allowed"
    import_six_part(workspace, project_id=PID, idempotency_key=KEY)
    return workspace


def test_render_overview_rejects_invalid_project_mode_and_size(tmp_path: Path):
    workspace = _workspace(tmp_path)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                for args, code in (
                    ({"project_ref": "../../outside"}, "UNKNOWN_PROJECT"),
                    ({"project_ref": "six-part:no-such-case"}, "UNKNOWN_PROJECT"),
                    ({"project_ref": "six-part", "mode": "untrusted"}, "INVALID_MODE"),
                    ({"project_ref": "six-part", "max_px": 100_000}, "IMAGE_TOO_LARGE"),
                    ({"project_ref": "six-part", "max_px": 32}, "IMAGE_TOO_LARGE"),
                ):
                    err = _error(await session.call_tool(
                        "schematic_render_overview", args,
                    ))
                    assert code in err, (args, err)
                # The session still renders a valid overview after rejections.
                ok = await session.call_tool("schematic_render_overview", {
                    "project_ref": "six-part", "max_px": 256,
                })
                assert not ok.isError, _text(ok)
                assert any(isinstance(c, ImageContent) for c in ok.content)
    asyncio.run(verify())


def test_inspect_connection_rejects_bad_contacts_and_unconnected_pins(tmp_path: Path):
    workspace = _workspace(tmp_path)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                for args, code in (
                    (
                        {"project_ref": "six-part",
                         "a": {"component": "NOPE", "number": "1"},
                         "b": {"component": "C3", "number": "1"}},
                        "UNKNOWN_COMPONENT",
                    ),
                    (
                        {"project_ref": "six-part",
                         "a": {"component": "R1", "number": "999"},
                         "b": {"component": "C3", "number": "1"}},
                        "UNKNOWN_PIN",
                    ),
                    (
                        {"project_ref": "six-part",
                         "a": {"ref": "R1"},
                         "b": {"component": "C3", "number": "1"}},
                        "INVALID_PINREF",
                    ),
                    (
                        {"project_ref": "six-part",
                         "a": {"component": "C3", "number": "1"},
                         "b": {"component": "C3", "number": "2"}},
                        "PINS_NOT_CONNECTED",
                    ),
                    (
                        {"project_ref": "six-part:no-such-case",
                         "a": {"component": "R1", "number": "2"},
                         "b": {"component": "C3", "number": "1"}},
                        "UNKNOWN_PROJECT",
                    ),
                ):
                    err = _error(await session.call_tool(
                        "schematic_inspect_connection", args,
                    ))
                    assert code in err, (args, err)
                # A valid declared connection still renders after rejections.
                ok = await session.call_tool("schematic_inspect_connection", {
                    "project_ref": "six-part",
                    "a": {"component": "R1", "number": "2"},
                    "b": {"component": "C3", "number": "1"},
                })
                assert not ok.isError, _text(ok)
                assert any(isinstance(c, ImageContent) for c in ok.content)
    asyncio.run(verify())


def test_list_views_rejects_unknown_project_refs(tmp_path: Path):
    workspace = _workspace(tmp_path)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                for project_ref in (
                    "../outside",
                    "not-six-part",
                    "six-part:no-such-case",
                    "x" * 129,
                ):
                    err = _error(await session.call_tool(
                        "schematic_list_views", {"project_ref": project_ref},
                    ))
                    assert "UNKNOWN_PROJECT" in err, (project_ref, err)
                valid = _object(await session.call_tool(
                    "schematic_list_views", {"project_ref": "six-part"},
                ))
                assert valid["project_ref"] == "six-part"
                assert len(valid["views"]) == 4
    asyncio.run(verify())


def test_preview_symbol_rejects_unknown_part_and_invalid_pose_params(tmp_path: Path):
    workspace = _workspace(tmp_path)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                for args, code in (
                    ({"part_id": "no.such.part"}, "CATALOG_PART_MISSING"),
                    ({"part_id": "resistor.fixed", "rotation": 45}, "INVALID_ARGUMENT"),
                    ({"part_id": "resistor.fixed", "max_px": 32}, "INVALID_ARGUMENT"),
                    ({"part_id": "resistor.fixed", "max_px": 2048}, "INVALID_ARGUMENT"),
                ):
                    err = _error(await session.call_tool(
                        "schematic_preview_symbol", args,
                    ))
                    assert code in err, (args, err)
                # A valid symbol preview still returns PNG after rejections.
                valid = await session.call_tool("schematic_preview_symbol", {
                    "part_id": "resistor.fixed", "max_px": 128,
                })
                assert not valid.isError, _text(valid)
                assert any(isinstance(c, ImageContent) for c in valid.content)
    asyncio.run(verify())


def test_visual_loop_metrics_happy_path_returns_bounded_json(tmp_path: Path):
    workspace = _workspace(tmp_path)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                response = await session.call_tool(
                    "schematic_visual_loop_metrics",
                    {
                        "project_ref": "six-part",
                        "max_iterations": 4,
                        "mode": "clean",
                        "max_px": 800,
                        "components": ["C3"],
                    },
                )
                assert not response.isError, _text(response)
                assert not any(
                    isinstance(c, ImageContent) for c in response.content
                )
                summary = _object(response)
                assert summary["schema_version"] == 1
                assert summary["pass_status"] == "NOT_DECIDED"
                assert "GOST" in summary["note"]

                budget = summary["budget"]
                assert budget["max_iterations"] == 4
                assert budget["used"] == 2
                assert budget["remaining"] == 2
                assert budget["exhausted"] is False
                assert len(budget["view_ids"]) == 2

                assert summary["iterations"] == 2
                metrics = summary["metrics"]
                assert [m["iteration"] for m in metrics] == [1, 2]
                assert [m["mode"] for m in metrics] == ["clean", "diagnostic"]
                overview, crop = metrics
                assert overview["pixels"][0] == 800
                assert overview["pixel_count"] == (
                    overview["pixels"][0] * overview["pixels"][1]
                )
                assert overview["image_changed"] is None
                assert 0 < crop["pixels"][0] < overview["pixels"][0]
                assert isinstance(crop["image_changed"], bool)
                for item in metrics:
                    assert item["view_id"] == budget["view_ids"][item["iteration"] - 1]
                    assert len(item["project_revision"]) == 64
                    assert len(item["png_sha256"]) == 64
                    assert len(item["geometry_sha256"]) == 64
                    assert len(item["bbox_mm"]) == 4
                    assert len(item["effective_dpi"]) == 2

                # An overview-only call uses the default budget and one iteration.
                default = _object(await session.call_tool(
                    "schematic_visual_loop_metrics", {"project_ref": "six-part"},
                ))
                assert default["budget"]["max_iterations"] == 8
                assert default["iterations"] == 1
                assert default["metrics"][0]["mode"] == "clean"
    asyncio.run(verify())
