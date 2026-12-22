"""End-to-end chain across the two separate MCP servers.

Node MCP (editor drafts): project_new -> place R1/C1 -> connect R1.2–C1.1 ->
rename -> write_text labels -> project_export -> UTF-8 .gscad.json on disk.
Python MCP (read-only vision): schematic_render_project_file on that same file
-> decoded ImageContent PNG + metadata bound to the same ProjectV2 digest.

The servers stay separate processes: the only link is the ProjectV2 file.
"""

from __future__ import annotations

import base64
import io
import json
import os
import shutil
import sys
from pathlib import Path

import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
NODE_SERVER = ROOT / "ui" / "editor" / "agent" / "dist" / "server.mjs"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ui.editor.src.model.contract import digest, strict_loads

TOOL = "schematic_render_project_file"
FILE_NAME = "Проверка цепи.gscad.json"
TITLE = "Проверка цепи"
LABELS = ("R1", "C1", "N1")
# Annotations sit in a blank band at y=120 mm, far below the wire at y=90 mm.
LABEL_AT_UM = ([93000, 120000], [253000, 120000], [165000, 120000])
MAX_PX = 2100
# max_px=2100 over 420 mm = 5 px per mm; text height 3.5 mm occupies y-2h..y.
LABEL_BOXES = ((460, 558, 560, 608), (1260, 558, 1360, 608), (820, 558, 920, 608))
BLANK_BOX = (560, 558, 660, 608)


def _node() -> str:
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    return node


def _node_env() -> dict[str, str]:
    return dict(os.environ)


def _py_env(root: Path) -> dict[str, str]:
    env = dict(os.environ)
    env["GSE_MCP_V2_ENABLED"] = "1"
    env["GSE_MCP_V2_ROOT"] = str(root)
    return env


async def _call(session: ClientSession, name: str, arguments: dict[str, object]) -> dict:
    result = await session.call_tool(name, arguments)
    assert not result.isError, result.content[0].text
    if result.structuredContent is not None:
        return result.structuredContent
    return json.loads(result.content[0].text)


def _dark(png: bytes, box: tuple[int, int, int, int]) -> int:
    image = Image.open(io.BytesIO(png)).convert("L").crop(box)
    return sum(1 for value in image.tobytes() if value < 128)


@pytest.mark.anyio
async def test_node_mcp_chain_rendered_by_python_mcp_with_same_digest(tmp_path: Path):
    node = _node()
    root = tmp_path / "v2-root"
    root.mkdir()
    node_params = StdioServerParameters(command=node, args=[str(NODE_SERVER)], env=_node_env())

    async with stdio_client(node_params) as (node_read, node_write), ClientSession(
        node_read, node_write,
    ) as editor:
        await editor.initialize()
        names = {tool.name for tool in (await editor.list_tools()).tools}
        assert {"project_new", "place", "connect", "write_text", "project_export"} <= names

        created = await _call(editor, "project_new", {})
        handle, revision = created["handle"], created["revision"]
        assert revision == 0

        r1 = await _call(editor, "place", {
            "handle": handle, "revision": revision,
            "symbol_id": "symbol/resistor.fixed", "origin_um": [90000, 90000],
        })
        c1 = await _call(editor, "place", {
            "handle": handle, "revision": r1["revision"],
            "symbol_id": "symbol/capacitor.fixed", "origin_um": [250000, 90000],
        })
        connected = await _call(editor, "connect", {
            "handle": handle, "revision": c1["revision"],
            "start": {"component_id": r1["component_id"], "physical_pin_number": "2"},
            "end": {"component_id": c1["component_id"], "physical_pin_number": "1"},
        })
        renamed = await _call(editor, "rename", {
            "handle": handle, "revision": connected["revision"], "title": TITLE,
        })
        rev = renamed["revision"]
        for text, at_um in zip(LABELS, LABEL_AT_UM, strict=True):
            written = await _call(editor, "write_text", {
                "handle": handle, "revision": rev,
                "text": text, "at_um": at_um, "height_um": 3500,
            })
            assert written["text_id"]
            rev = written["revision"]

        exported = await _call(editor, "project_export", {"handle": handle})
        assert exported["revision"] == rev
        document = exported["document"]
        assert isinstance(document, dict)
        assert document["project"]["title"] == TITLE

    target = root / FILE_NAME
    target.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    raw = target.read_bytes()
    assert "Проверка цепи".encode() in raw
    on_disk = strict_loads(raw.decode("utf-8"))
    sha = digest(on_disk)
    assert digest(document) == sha

    params = StdioServerParameters(
        command=sys.executable, args=["-m", "gost_schematic.mcp_server"], env=_py_env(root),
    )
    async with stdio_client(params) as (py_read, py_write), ClientSession(
        py_read, py_write,
    ) as vision:
        await vision.initialize()
        result = await vision.call_tool(TOOL, {
            "file": FILE_NAME, "max_px": MAX_PX, "include_svg": True, "expected_sha256": sha,
        })
        assert not result.isError, result.content[0].text
        images = [block for block in result.content if block.type == "image"]
        texts = [block for block in result.content if block.type == "text"]
        assert len(images) == 1
        assert len(texts) == 2
        assert images[0].mimeType == "image/png"
        png = base64.b64decode(images[0].data, validate=True)
        assert png.startswith(b"\x89PNG\r\n\x1a\n")
        with Image.open(io.BytesIO(png)) as image:
            assert image.size == (MAX_PX, 1485)
        meta = json.loads(texts[0].text)
        svg = texts[1].text

        assert meta["schema_version"] == 1
        assert meta["kind"] == "gscad-project-v2-file-view"
        assert meta["file"] == FILE_NAME
        assert meta["project_sha256"] == sha
        assert meta["project_title"] == TITLE
        assert meta["approval"] == "DRAFT"
        assert meta["paper"] == "A3 landscape"
        assert meta["sheet_um"] == [420000, 297000]
        assert meta["pixels"] == [MAX_PX, 1485]
        assert meta["rasterizer"] == "resvg_py"
        assert meta["image_blocks"] == 1
        assert meta["warnings"] == ["FONT_RENDER_UNVERIFIED"]
        assert "not inferred from pixels" in meta["electrical_source"]

        assert meta["component_count"] == 2
        assert meta["net_count"] == 1
        assert [(c["refdes"], c["part_id"]) for c in meta["components"]] == [
            ("R1", "resistor.fixed"), ("C1", "capacitor.fixed"),
        ]
        assert meta["nets"] == [{
            "id": document["project"]["nets"][0]["id"],
            "name": "N1",
            "route_status": "verified",
            "members": ["R1.2", "C1.1"],
        }]
        # The net in the exported file itself carries the same two physical pins.
        net = document["project"]["nets"][0]
        refdes = {c["id"]: c["refdes"] for c in document["project"]["components"]}
        pins = sorted(f"{refdes[m['component_id']]}.{m['physical_pin_number']}" for m in net["members"])
        assert pins == ["C1.1", "R1.2"]
        wire = document["project"]["sheets"][0]["wires"][0]
        assert [v["anchor"]["physical_pin_number"] for v in wire["vertices"]] == ["2", "1"]

        assert meta["sheet_counts"] == {
            "instances": 2, "wires": 1, "junctions": 0, "splices": 0,
            "texts": len(LABELS), "labels": 0, "graphics": 0,
        }
        assert meta["sheet_texts"] == list(LABELS)
        assert meta["sheet_labels"] == []
        evidence = meta["svg_evidence"]
        assert sorted(evidence["references"]) == ["C1", "R1"]
        assert evidence["net_annotations"] == []
        assert sorted(evidence["text_elements"]) == sorted(LABELS)
        assert meta["svg_included"] is True
        assert svg.startswith("<?xml")
        assert f'data-source-project-sha256="{sha}"' in svg
        assert 'data-net="N1"' in svg
        for text in LABELS:
            assert f">{text}</text>" in svg

        # Labels are actually drawn: each box has ink, the control box between is blank.
        for box in LABEL_BOXES:
            assert _dark(png, box) > 20, box
        assert _dark(png, BLANK_BOX) == 0

        stale = await vision.call_tool(TOOL, {"file": FILE_NAME, "expected_sha256": "0" * 64})
        assert stale.isError
        assert "SOURCE_SHA_CONFLICT" in stale.content[0].text


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"
