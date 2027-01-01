"""Tests for the bidirectional gscad-project v2 <-> E3 gse-project v1 bridge."""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from gost_schematic.agent_project.catalog import ProjectError
from gost_schematic.agent_project.trusted_import import import_six_part, new_ids
from gost_schematic.agent_project.v2_bridge import (
    e3_to_v2,
    import_v2_to_workspace,
    v2_to_e3,
)

FIXTURES = Path(__file__).resolve().parents[2] / "ui" / "fixtures"
TOY_V2 = FIXTURES / "toy-v2.gscad.json"
TL494_V2 = FIXTURES / "tl494-source-e695-v2.gscad.json"


def test_v2_to_e3_converts_routed_toy_fixture_and_reports_omitted_metadata():
    result = v2_to_e3(TOY_V2)
    assert len(result.circuit.components) == 4
    assert {c.reference for c in result.circuit.components} == {"R1", "C1", "R2", "C2"}
    assert len(result.circuit.nets) == 2
    assert {n.name for n in result.circuit.nets} == {"N_HORIZONTAL", "N_VERTICAL"}
    # toy-v2 has 1 segment on N_HORIZONTAL and 3 segments on N_VERTICAL, zero junctions.
    assert len(result.graph.segments) == 4
    assert result.graph.junctions == ()
    assert len(result.strokes_um) == 4
    assert result.report["non_electrical_omitted"]["texts_count"] == 1
    assert result.report["non_electrical_omitted"]["has_title_block"] is True


def test_v2_to_e3_converts_unrouted_tl494_and_import_still_enforces_erc(tmp_path: Path):
    result = v2_to_e3(TL494_V2)
    assert len(result.circuit.components) == 23
    assert len(result.circuit.nets) == 15
    assert sum(len(n.members) for n in result.circuit.nets) == 62
    assert result.graph.segments == ()
    assert result.graph.junctions == ()
    assert result.report["non_electrical_omitted"]["labels_count"] == 1
    assert result.report["non_electrical_omitted"]["graphics_count"] == 2

    pid, key = new_ids()
    with pytest.raises(ProjectError) as exc_info:
        import_v2_to_workspace(
            tmp_path / "ws",
            TL494_V2,
            project_id=pid,
            idempotency_key=key,
        )
    assert exc_info.value.code == "VALIDATION_REJECTED"


def test_e3_to_v2_to_e3_six_part_roundtrip_preserves_connectivity_and_validates(
    tmp_path: Path,
):
    pid_a, key_a = new_ids()
    src_snap = import_six_part(tmp_path / "src", project_id=pid_a, idempotency_key=key_a)
    src = src_snap.project

    v2_doc = e3_to_v2(src, paper="A3 landscape", validate_output=True)
    assert v2_doc["format"] == "gscad-project"
    assert v2_doc["format_version"] == 2
    assert len(v2_doc["project"]["components"]) == len(src.circuit.components)
    assert len(v2_doc["project"]["nets"]) == len(src.circuit.nets)
    sheet = v2_doc["project"]["sheets"][0]
    assert sum(len(w["segments"]) for w in sheet["wires"]) == len(src.graph.segments)
    assert len(sheet["junctions"]) == len(src.graph.junctions)

    # Roundtrip back to JSON -> v2_to_e3 -> fresh E3 workspace with full ERC.
    exported = tmp_path / "six-part-roundtrip.gscad.json"
    exported.write_text(json.dumps(v2_doc, ensure_ascii=False, indent=2), encoding="utf-8")

    pid_b, key_b = new_ids()
    dst_snap, report = import_v2_to_workspace(
        tmp_path / "dst",
        exported,
        project_id=pid_b,
        idempotency_key=key_b,
    )
    dst = dst_snap.project

    assert report["component_count"] == len(src.circuit.components)
    assert report["net_count"] == len(src.circuit.nets)
    assert report["wire_segment_count"] == len(src.graph.segments)
    assert report["junction_count"] == len(src.graph.junctions)

    assert dst.circuit.components == src.circuit.components
    assert {n.name: set(n.members) for n in dst.circuit.nets} == {
        n.name: set(n.members) for n in src.circuit.nets
    }
    assert set(dst.graph.segments) == set(src.graph.segments)
    assert set(dst.graph.junctions) == set(src.graph.junctions)


def test_v2_to_e3_fails_closed_on_invalid_documents():
    base = json.loads(TOY_V2.read_text(encoding="utf-8"))

    wrong_fmt = copy.deepcopy(base)
    wrong_fmt["format"] = "other"
    with pytest.raises(ProjectError, match="BRIDGE_INVALID"):
        v2_to_e3(wrong_fmt)

    multi_sheet = copy.deepcopy(base)
    multi_sheet["project"]["sheets"].append(copy.deepcopy(base["project"]["sheets"][0]))
    with pytest.raises(ProjectError, match="BRIDGE_INVALID"):
        v2_to_e3(multi_sheet)

    bad_wire = copy.deepcopy(base)
    bad_wire["project"]["sheets"][0]["wires"][0]["net_id"] = "missing-net"
    with pytest.raises(ProjectError, match="BRIDGE_INVALID"):
        v2_to_e3(bad_wire)

    dup_junc = copy.deepcopy(base)
    nid = base["project"]["nets"][0]["id"]
    dup_junc["project"]["sheets"][0]["junctions"] = [
        {"id": "j1", "net_id": nid, "at_um": [20000, 30000], "layer_id": "layer-electric"},
        {"id": "j2", "net_id": nid, "at_um": [20000, 30000], "layer_id": "layer-electric"},
    ]
    with pytest.raises(ProjectError, match="BRIDGE_INVALID"):
        v2_to_e3(dup_junc)

    missing_inst = copy.deepcopy(base)
    missing_inst["project"]["sheets"][0]["instances"].pop()
    with pytest.raises(ProjectError, match="BRIDGE_INVALID"):
        v2_to_e3(missing_inst)

    zero_seg = copy.deepcopy(base)
    w = zero_seg["project"]["sheets"][0]["wires"][0]
    w["segments"][0]["to_vertex_id"] = w["segments"][0]["from_vertex_id"]
    with pytest.raises(ProjectError, match="BRIDGE_INVALID"):
        v2_to_e3(zero_seg)


def test_cli_export_and_import_v2_roundtrip(tmp_path: Path):
    import subprocess
    import sys

    src_ws = tmp_path / "cli-src"
    dst_ws = tmp_path / "cli-dst"
    v2_file = tmp_path / "exported.gscad.json"
    pid_src, key_src = new_ids()
    import_six_part(src_ws, project_id=pid_src, idempotency_key=key_src)

    exported = subprocess.run(
        [sys.executable, "-m", "gost_schematic.agent_project",
         "--workspace", str(src_ws), "export-v2", pid_src, str(v2_file),
         "--paper", "A3 landscape"],
        capture_output=True, text=True, check=True,
    )
    export_meta = json.loads(exported.stdout)
    assert export_meta["component_count"] == 6
    assert export_meta["net_count"] == 5
    assert v2_file.is_file()

    pid_dst, key_dst = new_ids()
    imported = subprocess.run(
        [sys.executable, "-m", "gost_schematic.agent_project",
         "--workspace", str(dst_ws), "import-v2", str(v2_file),
         "--project-id", pid_dst, "--idempotency-key", key_dst],
        capture_output=True, text=True, check=True,
    )
    import_meta = json.loads(imported.stdout)
    assert import_meta["project_id"] == pid_dst
    assert import_meta["generation"] == 1
    assert import_meta["bridge_report"]["component_count"] == 6
    assert import_meta["bridge_report"]["net_count"] == 5
