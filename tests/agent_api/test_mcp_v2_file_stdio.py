"""Real MCP ClientSession/stdio acceptance for the read-only ProjectV2 file view.

A clean-process Python MCP server renders an on-disk .gscad.json through the
validated ProjectV2 export and resvg_py. Fixtures are copied to a temporary
workspace; the server writes nothing.
"""
import asyncio
import base64
import hashlib
import io
import json
import os
import shutil
import sys
from pathlib import Path

import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import ImageContent, TextContent
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "ui" / "fixtures"
TOOL = "schematic_render_project_file"
TOY_FILE = "toy-v2.gscad.json"
TOY_SHA = "f5da3c73ff9999baa93580a8a8bf2c041558445e244aa336a16a80da384e877b"
MINIMAL_FILE = "minimal-v2.gscad.json"
MINIMAL_SHA = "548b92ca3eacb2c236612696913740d6f0672f52d33c7934b9292f0b82ea4a76"
TITLE = "Two networks; X is not a junction"


def _env(root: str | None, *, enabled: bool = True) -> dict[str, str]:
    env = {
        key: value for key, value in os.environ.items()
        if not key.startswith(("GSE_MCP_V2_", "GSE_P11_"))
    }
    if enabled:
        env["GSE_MCP_V2_ENABLED"] = "1"
    if root is not None:
        env["GSE_MCP_V2_ROOT"] = root
    return env


def _stdio(env):
    return StdioServerParameters(
        command=sys.executable, args=["-m", "gost_schematic.mcp_server"],
        env=env,
    )


def _view(response):
    """Return (PNG bytes, metadata dict, trailing text blocks) of a view result."""
    assert not response.isError, response
    images = [c for c in response.content if isinstance(c, ImageContent)]
    texts = [c.text for c in response.content if isinstance(c, TextContent)]
    assert len(images) == 1 and len(texts) in (1, 2), response
    assert images[0].mimeType == "image/png"
    return base64.b64decode(images[0].data), json.loads(texts[0]), texts[1:]


def _error(response) -> str:
    assert response.isError, response
    assert not any(isinstance(c, ImageContent) for c in response.content)
    return " ".join(c.text for c in response.content if isinstance(c, TextContent))


def _dark(png: bytes, box: tuple[int, int, int, int]) -> int:
    with Image.open(io.BytesIO(png)) as image:
        return sum(1 for value in image.convert("L").crop(box).tobytes() if value < 128)


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def test_actual_mcp_client_v2_file_toy_image_metadata_svg_and_readonly(tmp_path: Path):
    workspace = tmp_path / "v2-root"
    (workspace / "nested").mkdir(parents=True)
    shutil.copyfile(FIXTURES / TOY_FILE, workspace / TOY_FILE)
    shutil.copyfile(FIXTURES / TOY_FILE, workspace / "nested" / TOY_FILE)

    async def verify():
        async with stdio_client(_stdio(_env(str(workspace)))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                listed = await session.list_tools()
                tool = next(t for t in listed.tools if t.name == TOOL)
                assert tool.annotations.readOnlyHint is True
                assert tool.annotations.destructiveHint is False
                assert tool.annotations.idempotentHint is True
                assert tool.annotations.openWorldHint is False
                assert tool.inputSchema["required"] == ["file"]

                result = await session.call_tool(
                    TOOL, {"file": TOY_FILE, "max_px": 2100, "expected_sha256": TOY_SHA},
                )
                png, meta, extra = _view(result)
                assert extra == []
                assert png.startswith(b"\x89PNG\r\n\x1a\n")
                assert _sha256(png) == meta["png_sha256"]
                with Image.open(io.BytesIO(png)) as image:
                    assert image.format == "PNG"
                    assert image.size == (2100, 1485)
                assert meta["schema_version"] == 1
                assert meta["kind"] == "gscad-project-v2-file-view"
                assert meta["file"] == TOY_FILE
                assert meta["project_sha256"] == TOY_SHA
                assert meta["project_title"] == "Toy two nets crossing"
                assert meta["approval"] == "DRAFT"
                assert meta["normative_status"] == "DRAFT / NOT ESKD APPROVED"
                assert meta["sheet_id"] == "sheet-1"
                assert meta["paper"] == "A3 landscape"
                assert meta["sheet_um"] == [420000, 297000]
                assert meta["pixels"] == [2100, 1485]
                assert meta["mime_type"] == "image/png"
                assert meta["rasterizer"] == "resvg_py"
                assert meta["warnings"] == ["FONT_RENDER_UNVERIFIED"]
                assert meta["font_warning"]
                assert "not inferred from pixels" in meta["electrical_source"]
                assert meta["svg_included"] is False
                assert meta["image_blocks"] == 1
                assert meta["component_count"] == 4
                assert meta["net_count"] == 2
                components = [
                    (c["refdes"], c["part_id"], c["value"]) for c in meta["components"]
                ]
                assert components == [
                    ("R1", "resistor.fixed", ""), ("C1", "capacitor.fixed", ""),
                    ("R2", "resistor.fixed", ""), ("C2", "capacitor.fixed", ""),
                ]
                nets = [
                    (n["name"], n["route_status"], n["members"]) for n in meta["nets"]
                ]
                assert nets == [
                    ("N_HORIZONTAL", "verified", ["R1.2", "C1.1"]),
                    ("N_VERTICAL", "verified", ["R2.2", "C2.1"]),
                ]
                assert meta["sheet_counts"] == {
                    "instances": 4, "wires": 2, "junctions": 0, "splices": 0,
                    "texts": 1, "labels": 0, "graphics": 0,
                }
                assert meta["sheet_texts"] == [TITLE]
                assert meta["sheet_labels"] == []
                evidence = meta["svg_evidence"]
                assert sorted(evidence["references"]) == ["C1", "C2", "R1", "R2"]
                # toy-v2 prints no net labels: wire groups carry data-net only as
                # connectivity metadata and must not be reported as visible annotations.
                assert evidence["net_annotations"] == []
                # R32l renders derived component refdes labels alongside sheet texts.
                assert sorted(evidence["text_elements"]) == sorted(
                    [TITLE, "C1", "C2", "R1", "R2"],
                )

                again = await session.call_tool(
                    TOOL, {"file": TOY_FILE, "max_px": 2100, "expected_sha256": TOY_SHA},
                )
                png_again, meta_again, _ = _view(again)
                assert png_again == png
                assert meta_again["png_sha256"] == meta["png_sha256"]
                assert meta_again["svg_sha256"] == meta["svg_sha256"]

                with_svg = await session.call_tool(
                    TOOL,
                    {"file": "nested/" + TOY_FILE, "max_px": 2100, "include_svg": True},
                )
                _, svg_meta, extra = _view(with_svg)
                assert svg_meta["file"] == "nested/" + TOY_FILE
                assert svg_meta["project_sha256"] == TOY_SHA
                assert svg_meta["svg_included"] is True
                assert svg_meta["png_sha256"] == meta["png_sha256"]
                assert len(extra) == 1
                svg = extra[0]
                assert svg.startswith("<?xml")
                assert f'data-source-project-sha256="{TOY_SHA}"' in svg
                assert 'data-source-net-count="2"' in svg
                assert 'data-kind="source-netlist"' in svg
                assert (
                    '<line x1="20" y1="30" x2="80" y2="30" stroke="#000000" '
                    'stroke-width="0.3"' in svg
                )
                assert 'x1="50" y1="10" x2="50" y2="90"' in svg
                assert 'data-net="N_HORIZONTAL"' in svg
                assert 'data-net="N_VERTICAL"' in svg
                assert (
                    '<text data-layer="annotations" data-id="text-title" x="22" y="12" '
                    'font-size="3.5"' in svg
                )
                assert f">{TITLE}</text>" in svg
                # Default include_frame=True: the sheet frame is part of the export.
                assert 'data-layer="frame"' in svg
                assert 'data-kind="inner-frame"' in svg
    asyncio.run(verify())


def test_actual_mcp_client_v2_file_rasterizes_text_wires_and_frame_pixels(tmp_path: Path):
    workspace = tmp_path / "v2-root"
    workspace.mkdir()
    shutil.copyfile(FIXTURES / TOY_FILE, workspace / TOY_FILE)
    document = json.loads((workspace / TOY_FILE).read_text(encoding="utf-8"))
    document["project"]["sheets"][0]["texts"] = []
    (workspace / "toy-notek.gscad.json").write_text(
        json.dumps(document, ensure_ascii=False), encoding="utf-8",
    )

    async def verify():
        async with stdio_client(_stdio(_env(str(workspace)))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(TOOL, {"file": TOY_FILE, "max_px": 2100})
                png, meta, _ = _view(result)
                assert meta["png_sha256"] == _sha256(png)
                # Subtitle ink only: R2 body starts at x >= 225 px, the wire at x = 250 px.
                assert _dark(png, (105, 40, 220, 66)) > 150
                # Horizontal wire R1.2 - C1.1 lies on y = 30 mm = 150 px.
                assert _dark(png, (110, 149, 390, 152)) > 300

                result = await session.call_tool(
                    TOOL, {"file": "toy-notek.gscad.json", "max_px": 2100},
                )
                blank_png, blank_meta, _ = _view(result)
                assert blank_meta["sheet_texts"] == []
                assert blank_meta["warnings"] == ["FONT_RENDER_UNVERIFIED"]
                assert sorted(blank_meta["svg_evidence"]["text_elements"]) == [
                    "C1", "C2", "R1", "R2",
                ]
                assert _dark(blank_png, (105, 40, 220, 66)) < 5
                assert _dark(blank_png, (110, 149, 390, 152)) > 300

                result = await session.call_tool(
                    TOOL,
                    {"file": TOY_FILE, "max_px": 1200, "include_frame": True,
                     "include_svg": True},
                )
                frame_png, frame_meta, frame_extra = _view(result)
                assert frame_meta["pixels"] == [1200, 849]
                assert frame_meta["svg_included"] is True
                assert 'data-layer="frame"' in frame_extra[0]
                assert (
                    '<rect x="20" y="5" width="395" height="287" fill="none" '
                    'stroke="#000000" stroke-width="0.7" data-kind="inner-frame"' in frame_extra[0]
                )
                assert _dark(frame_png, (54, 20, 61, 820)) > 800

                result = await session.call_tool(
                    TOOL, {"file": TOY_FILE, "max_px": 1200, "include_frame": False},
                )
                bare_png, bare_meta, _ = _view(result)
                assert bare_meta["pixels"] == [1200, 849]
                assert _dark(bare_png, (54, 20, 61, 820)) < 20
    asyncio.run(verify())


def test_actual_mcp_client_v2_file_minimal_project_renders_blank_page(tmp_path: Path):
    workspace = tmp_path / "v2-root"
    workspace.mkdir()
    shutil.copyfile(FIXTURES / MINIMAL_FILE, workspace / MINIMAL_FILE)

    async def verify():
        async with stdio_client(_stdio(_env(str(workspace)))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(
                    TOOL, {"file": MINIMAL_FILE, "include_frame": False},
                )
                png, meta, _ = _view(result)
                assert meta["project_sha256"] == MINIMAL_SHA
                assert meta["sheet_um"] == [420000, 297000]
                assert meta["pixels"] == [1600, 1131]
                assert meta["components"] == []
                assert meta["nets"] == []
                assert meta["sheet_texts"] == []
                assert meta["sheet_labels"] == []
                assert all(not values for values in meta["svg_evidence"].values())
                assert meta["warnings"] == []
                assert _dark(png, (0, 0, 1600, 1131)) == 0
    asyncio.run(verify())


def test_actual_mcp_client_v2_file_rejects_bad_arguments_and_files(tmp_path: Path):
    workspace = tmp_path / "v2-root"
    workspace.mkdir()
    shutil.copyfile(FIXTURES / TOY_FILE, workspace / TOY_FILE)
    (workspace / "notes.txt").write_text("not a project", encoding="utf-8")
    (workspace / "broken.gscad.json").write_text("{not json", encoding="utf-8")
    (workspace / "big.gscad.json").write_bytes(b" " * 5_000_001)
    cases = (
        ("missing.gscad.json", {}, "FILE_NOT_FOUND"),
        ("../toy-v2.gscad.json", {}, "INVALID_FILE"),
        (str(workspace / TOY_FILE), {}, "INVALID_FILE"),
        ("notes.txt", {}, "INVALID_FILE"),
        ("nested/../toy-v2.gscad.json", {}, "INVALID_FILE"),
        ("big.gscad.json", {}, "FILE_TOO_LARGE"),
        ("broken.gscad.json", {}, "JSON_INVALID"),
        (TOY_FILE, {"expected_sha256": "0" * 64}, "SOURCE_SHA_CONFLICT"),
        (TOY_FILE, {"expected_sha256": TOY_SHA.upper()}, "INVALID_ARGUMENT"),
        (TOY_FILE, {"expected_sha256": "abc"}, "INVALID_ARGUMENT"),
        (TOY_FILE, {"sheet_id": "sheet-9"}, "UNKNOWN_SHEET"),
        (TOY_FILE, {"sheet_id": ""}, "INVALID_ARGUMENT"),
        (TOY_FILE, {"sheet_id": "x" * 129}, "INVALID_ARGUMENT"),
        (TOY_FILE, {"max_px": 10}, "INVALID_ARGUMENT"),
        (TOY_FILE, {"max_px": 255}, "INVALID_ARGUMENT"),
        (TOY_FILE, {"max_px": 5000}, "INVALID_ARGUMENT"),
        (TOY_FILE, {"max_px": 4097}, "INVALID_ARGUMENT"),
    )

    async def verify():
        async with stdio_client(_stdio(_env(str(workspace)))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                for file, extra, code in cases:
                    result = await session.call_tool(TOOL, {"file": file, **extra})
                    err = _error(result)
                    assert f"{code}: v2 project read rejected" in err, (file, extra, err)
                    assert str(tmp_path) not in err
    asyncio.run(verify())


def test_actual_mcp_client_v2_file_denies_missing_or_relative_root(tmp_path: Path):
    workspace = tmp_path / "v2-root"
    workspace.mkdir()
    shutil.copyfile(FIXTURES / TOY_FILE, workspace / TOY_FILE)

    async def verify():
        for env in (
            _env(str(workspace), enabled=False),
            _env(None),
            _env("relative-root"),
            _env(str(tmp_path / "nowhere")),
        ):
            async with stdio_client(_stdio(env)) as (read, write):  # noqa: SIM117
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    result = await session.call_tool(TOOL, {"file": TOY_FILE})
                    err = _error(result)
                    assert "PROJECT_ACCESS_DENIED: v2 project read rejected" in err
                    assert str(tmp_path) not in err
    asyncio.run(verify())


def test_actual_mcp_client_v2_file_rejects_redirected_root_and_entry(tmp_path: Path):
    real = tmp_path / "real"
    real.mkdir()
    shutil.copyfile(FIXTURES / TOY_FILE, real / TOY_FILE)
    redirect = tmp_path / "redirect"
    entry = real / "link.gscad.json"
    try:
        redirect.symlink_to(real, target_is_directory=True)
        entry.symlink_to(real / TOY_FILE)
    except (OSError, NotImplementedError):
        pytest.skip("Symlink creation unavailable")

    async def verify():
        async with stdio_client(_stdio(_env(str(redirect)))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                err = _error(await session.call_tool(TOOL, {"file": TOY_FILE}))
                assert "PROJECT_ACCESS_DENIED: v2 project read rejected" in err
                assert str(tmp_path) not in err
        async with stdio_client(_stdio(_env(str(real)))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                err = _error(await session.call_tool(TOOL, {"file": "link.gscad.json"}))
                assert "PROJECT_ACCESS_DENIED: v2 project read rejected" in err
                assert str(tmp_path) not in err
                ok = await session.call_tool(TOOL, {"file": TOY_FILE, "max_px": 256})
                _, meta, _ = _view(ok)
                assert meta["pixels"] == [256, 181]
    asyncio.run(verify())


def test_actual_mcp_client_v2_file_reports_only_printed_net_annotations(tmp_path: Path):
    workspace = tmp_path / "v2-root"
    workspace.mkdir()
    document = json.loads((FIXTURES / TOY_FILE).read_text(encoding="utf-8"))
    sheet = document["project"]["sheets"][0]
    net = document["project"]["nets"][0]
    sheet["labels"].append({
        "id": "label-net", "layer_id": "layer-electric", "text": "N1",
        "at_um": [165000, 120000], "role": "net_annotation", "net_id": net["id"],
    })
    annotated = "annotated.gscad.json"
    (workspace / annotated).write_text(
        json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8",
    )

    async def verify():
        async with stdio_client(_stdio(_env(str(workspace)))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                _, meta, _ = _view(await session.call_tool(
                    TOOL, {"file": annotated, "max_px": 1200, "include_frame": False},
                ))
                assert meta["sheet_labels"] == ["N1"]
                evidence = meta["svg_evidence"]
                # Only the annotated net is reported, by net name from data-net,
                # not every wired net and not the free label text.
                assert evidence["net_annotations"] == [net["name"]]
                assert sorted(evidence["text_elements"]) == sorted(
                    ["C1", "C2", "N1", "R1", "R2", TITLE],
                )
                assert meta["nets"][0]["name"] == net["name"]
    asyncio.run(verify())
