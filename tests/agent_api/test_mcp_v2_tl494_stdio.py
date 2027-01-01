"""Real MCP ClientSession/stdio acceptance on the TL494CN source inventory.

A copy of the protected source-traced fixture is rendered by the clean-process
read-only Python MCP server. Every net is compared by name and full pin
membership (all 62 memberships, all 16 DA1 pins), not by counts alone. The
protected fixture itself stays byte-identical.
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

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import ImageContent, TextContent
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "ui" / "fixtures"
TOOL = "schematic_render_project_file"
SOURCE_FILE = "tl494-source-e695-v2.gscad.json"
SOURCE_FILE_SHA256 = "67cfa010a8870bb8e82fa8c1f898acdabffbbfc98f0e0af75c97a7eeb648a5d3"
PROJECT_SHA256 = "37aeee6e644109aef61e2fa7449d68ce9708469b50275c4cfd7ae05b9125233f"
TITLE = "TL494 source E695 inventory, unrouted"
# Net name -> complete pin membership, in document net order.
EXPECTED_NETS: list[tuple[str, list[str]]] = [
    ("a_INPUT_PLUS", ["DA1.11", "DA1.12", "DA1.8", "L1.1", "X1.1"]),
    ("COMMON", [
        "C5.1", "C6.1", "C7.2", "DA1.1", "DA1.13", "DA1.16", "DA1.7",
        "R6.2", "R7.2", "R8.2", "VD1.2", "VT1.3", "X1.2", "X2.2",
    ]),
    ("SWITCH", ["C1.1", "C2.1", "L1.2", "VT1.2"]),
    ("TRANSFER", ["C1.2", "C2.2", "L2.1", "VD1.1"]),
    ("OUT_BEFORE_FUSE", ["C5.2", "C6.2", "FU1.1", "L2.2"]),
    ("b_NEGATIVE_OUTPUT", ["FU1.2", "R5.2", "X2.1"]),
    ("CONTROL_REFERENCE", ["C3.1", "DA1.14", "DA1.15", "R1.1", "R2.1"]),
    ("SOFT_START", ["C3.2", "DA1.4", "R1.2", "R6.1"]),
    ("ERROR_INPUT", ["C4.1", "DA1.2", "R2.2", "R4.1"]),
    ("RC_CORRECTION", ["C4.2", "R3.1"]),
    ("FEEDBACK", ["DA1.3", "R3.2"]),
    ("ADJUSTED_DIVIDER", ["R4.2", "R5.1", "R5.3"]),
    ("OSCILLATOR_CT", ["C7.1", "DA1.5"]),
    ("OSCILLATOR_RT", ["DA1.6", "R7.1"]),
    ("GATE_DRIVE", ["DA1.10", "DA1.9", "R8.1", "VT1.1"]),
]
EXPECTED_REFERENCES = [
    "C1", "C2", "C3", "C4", "C5", "C6", "C7", "DA1", "FU1", "L1", "L2",
    "R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "VD1", "VT1", "X1", "X2",
]
DA1_PINS = [str(pin) for pin in range(1, 17)]


def _env(root: str) -> dict[str, str]:
    env = {
        key: value for key, value in os.environ.items()
        if not key.startswith(("GSE_MCP_V2_", "GSE_P11_"))
    }
    env["GSE_MCP_V2_ENABLED"] = "1"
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
    assert len(images) == 1 and len(texts) == 2, response
    assert images[0].mimeType == "image/png"
    return base64.b64decode(images[0].data), json.loads(texts[0]), texts[1:]


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def test_actual_mcp_client_tl494_source_inventory_keeps_every_net_member_and_da1_pin(
    tmp_path: Path,
):
    protected_before = _sha256((FIXTURES / SOURCE_FILE).read_bytes())
    assert protected_before == SOURCE_FILE_SHA256
    workspace = tmp_path / "v2-root"
    workspace.mkdir()
    copy = workspace / SOURCE_FILE
    shutil.copyfile(FIXTURES / SOURCE_FILE, copy)

    async def verify():
        async with stdio_client(_stdio(_env(str(workspace)))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                listed = await session.list_tools()
                tool = next(t for t in listed.tools if t.name == TOOL)
                assert tool.annotations.readOnlyHint is True

                # expected_sha256 is the ProjectV2 digest, not the file byte hash.
                wrong = await session.call_tool(TOOL, {
                    "file": SOURCE_FILE,
                    "max_px": 2100,
                    "expected_sha256": SOURCE_FILE_SHA256,
                })
                assert wrong.isError is True
                assert "SOURCE_SHA_CONFLICT" in wrong.content[0].text
                assert str(workspace) not in wrong.content[0].text

                result = await session.call_tool(TOOL, {
                    "file": SOURCE_FILE,
                    "max_px": 2100,
                    "include_svg": True,
                    "expected_sha256": PROJECT_SHA256,
                })
                png, meta, extra = _view(result)
                assert len(extra) == 1
                svg = extra[0]
                assert svg.startswith("<?xml") and '<svg xmlns="http://www.w3.org/2000/svg"' in svg
                assert "</svg>" in svg

                assert png.startswith(b"\x89PNG\r\n\x1a\n")
                assert _sha256(png) == meta["png_sha256"]
                with Image.open(io.BytesIO(png)) as image:
                    assert image.format == "PNG"
                    assert image.size == (2100, 1485)
                    dark = sum(1 for v in image.convert("L").tobytes() if v < 128)
                assert dark > 30_000  # 23 symbol boxes, frame and the "b" label
                assert meta["pixels"] == [2100, 1485]
                assert meta["mime_type"] == "image/png"
                assert meta["rasterizer"] == "resvg_py"
                assert _sha256(svg.encode("utf-8")) == meta["svg_sha256"]

                assert meta["schema_version"] == 1
                assert meta["kind"] == "gscad-project-v2-file-view"
                assert meta["file"] == SOURCE_FILE
                assert meta["project_sha256"] == PROJECT_SHA256
                assert meta["project_title"] == TITLE
                assert meta["approval"] == "DRAFT"
                assert meta["normative_status"] == "DRAFT / NOT ESKD APPROVED"
                assert meta["sheet_id"] == "sheet-1"
                assert meta["paper"] == "A3 landscape"
                assert meta["sheet_um"] == [420000, 297000]
                assert meta["svg_included"] is True
                assert meta["image_blocks"] == 1
                assert meta["warnings"] == ["FONT_RENDER_UNVERIFIED"]
                assert "OpenGost Type A" in meta["font_warning"]
                assert "not inferred from pixels" in meta["electrical_source"]

                assert meta["component_count"] == 23
                assert len(meta["components"]) == 23
                by_refdes = {c["refdes"]: c for c in meta["components"]}
                assert len(by_refdes) == 23
                assert by_refdes["DA1"]["part_id"] == "reference.tl494cn"
                assert by_refdes["DA1"]["value"] == ""
                assert sorted(by_refdes) == EXPECTED_REFERENCES

                assert meta["net_count"] == 15
                nets = meta["nets"]
                assert len(nets) == 15
                assert [n["name"] for n in nets] == [name for name, _ in EXPECTED_NETS]
                assert {n["name"]: sorted(n["members"]) for n in nets} == {
                    name: sorted(members) for name, members in EXPECTED_NETS
                }
                assert all(len(set(n["members"])) == len(n["members"]) for n in nets)
                assert {n["route_status"] for n in nets} == {"unrouted"}
                assert all(n["id"] for n in nets)

                # Every DA1 pin 1..16 is present exactly once across the nets.
                da1_pins = sorted(
                    (member.split(".", 1)[1] for n in nets for member in n["members"]
                     if member.startswith("DA1.")),
                    key=int,
                )
                assert da1_pins == DA1_PINS
                total_members = sum(len(n["members"]) for n in nets)
                assert total_members == 62

                assert meta["sheet_counts"] == {
                    "graphics": 2, "instances": 23, "junctions": 0, "labels": 1,
                    "splices": 0, "texts": 0, "wires": 0,
                }
                assert meta["sheet_texts"] == []
                assert meta["sheet_labels"] == ["b"]
                assert meta["svg_evidence"]["references"] == EXPECTED_REFERENCES
                assert meta["svg_evidence"]["net_annotations"] == []
                # R32l renders derived component refdes labels alongside sheet label "b".
                assert sorted(meta["svg_evidence"]["text_elements"]) == sorted(
                    ["b", *EXPECTED_REFERENCES],
                )

                # The inventory is unrouted: no wires and no nets painted on the SVG.
                assert 'data-layer="wires"' not in svg
                assert "data-net" not in svg
                assert 'data-kind="inner-frame"' in svg
                assert 'data-reference="DA1"' in svg
                assert ">b</text>" in svg
                # 23 symbol groups plus 23 R32l derived component labels carry data-instance-id.
                assert svg.count('data-layer="symbols"') == 23
                assert svg.count("data-instance-id") == 46

    asyncio.run(verify())

    assert copy.read_bytes() == (FIXTURES / SOURCE_FILE).read_bytes()
    assert _sha256((FIXTURES / SOURCE_FILE).read_bytes()) == protected_before
