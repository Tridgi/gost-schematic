"""MCP-TL494-01 stage 1: reference catalog parts resolve and place in a project."""
import uuid
from pathlib import Path

from gost_schematic.agent_project import AddComponentCommand, ProjectService
from gost_schematic.agent_project.trusted_import import import_six_part
from gost_schematic.model.symbol import SymbolStatus

PID = "4d5e6f70-7192-4a3b-8c4d-5e6f708192a3"
KEY = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f2a3b4c5d"

REFERENCE_PARTS = (
    "reference.tl494cn",
    "reference.connector.x1",
    "reference.connector.x2",
)


def test_reference_parts_resolve_from_installed_catalog(tmp_path: Path):
    catalog = ProjectService.for_workspace(tmp_path).catalog
    for part_id in REFERENCE_PARTS:
        part, symbol = catalog.resolve(part_id)
        assert part.identifier == part_id
        assert symbol.identifier == part.symbol_id == part_id
        assert part.reference_prefix == "REFERENCE"
        assert symbol.status == SymbolStatus.DRAFT
        assert symbol.standard_refs == (
            "DRAFT: source-inspired CAD data shape, not approved ESKD UGO",
        )
        assert {pin.number for pin in part.pins} == {
            pin.number for pin in symbol.pins
        }

    part, symbol = catalog.resolve("reference.tl494cn")
    assert len(part.pins) == 16
    assert [pin.number for pin in part.pins] == [str(i) for i in range(1, 17)]
    assert len(symbol.pins) == 16
    assert symbol.pins[0].at.x == -8000 and symbol.pins[0].at.y == 10000
    assert symbol.pins[15].at.x == 68000 and symbol.pins[15].at.y == 80000

    for part_id in ("reference.connector.x1", "reference.connector.x2"):
        part, symbol = catalog.resolve(part_id)
        assert len(part.pins) == len(symbol.pins) == 2
        assert [pin.at.x for pin in symbol.pins] == [-10000, 10000]


def test_tl494cn_da1_added_through_transaction(tmp_path: Path):
    imported = import_six_part(tmp_path, project_id=PID, idempotency_key=KEY)
    service = ProjectService.for_workspace(tmp_path)
    result = service.apply_transaction(
        PID, imported.head.revision, imported.head.generation,
        str(uuid.uuid4()),
        [AddComponentCommand(
            part_id="reference.tl494cn", reference="DA1",
            origin_um=(120000, 120000),
        )],
    )
    assert result.head.generation == imported.head.generation + 1
    da1 = next(c for c in result.project.circuit.components if c.reference == "DA1")
    assert da1.part_id == "reference.tl494cn"
    assert (da1.origin.x, da1.origin.y) == (120000, 120000)
    _, symbol = service.catalog.resolve("reference.tl494cn")
    positions = da1.pin_positions(symbol)
    assert len(positions) == 16
    assert set(positions) == {str(i) for i in range(1, 17)}
    reloaded = service.open_project(PID)
    assert [c.reference for c in reloaded.project.circuit.components] == [
        *[c.reference for c in imported.project.circuit.components], "DA1",
    ]
