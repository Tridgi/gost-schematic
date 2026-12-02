"""R75 additive pilot: preserve physical pins and draft provenance."""
from gost_schematic.agent_project.catalog import CatalogResolver
from gost_schematic.model.symbol import SymbolStatus
from gost_schematic.validation.symbol_checks import validate_symbol


def test_r75_additive_power_resistor():
    catalog = CatalogResolver()
    part, symbol = catalog.resolve("resistor.fixed_power_0p05")
    assert symbol.status == SymbolStatus.DRAFT
    assert {pin.number for pin in part.pins} == {"1", "2"}
    assert {pin.number for pin in symbol.pins} == {"1", "2"}
    assert not [d for d in validate_symbol(symbol) if d.severity.value == "error"]
    assert catalog.resolve("resistor.fixed")
    assert catalog.lock(part.identifier)["symbol_revision"] == 1
