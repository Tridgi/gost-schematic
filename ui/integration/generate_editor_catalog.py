"""Generate the desktop editor inventory from the installed Python catalog."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src"))

from generate_winding_catalog import NAMES, point, primitive

from gost_schematic.agent_project.catalog import CatalogResolver
from gost_schematic.core.geometry import Arc270, Side

TARGET = ROOT / "ui/editor/src/authoring/catalog.generated.json"
CATEGORIES = {
    "resistor": "Резисторы", "capacitor": "Конденсаторы", "diode": "Диоды",
    "transistor": "Транзисторы", "fuse": "Предохранители", "choke": "Дроссели",
    "inductor": "Катушки индуктивности", "transformer": "Трансформаторы",
    "magnetic_amplifier": "Магнитные усилители", "transductor": "Трансдукторы",
    "thyristor": "Тиристоры и симисторы", "rectifier": "Выпрямители",
    "sensor": "Датчики", "acoustic": "Акустика", "arrester": "Разрядники",
    "reactor": "Реакторы",
}

STANDARD_NAMES = {
    **NAMES,
    "resistor.fixed": "Резистор постоянный", "resistor.variable": "Резистор переменный",
    "resistor.trimmer": "Резистор подстроечный",
    "capacitor.fixed": "Конденсатор неполярный",
    "capacitor.polarized": "Конденсатор поляризованный",
    "capacitor.electrolytic": "Конденсатор электролитический",
    "diode.general": "Диод общий", "diode.zener": "Стабилитрон",
    "diode.zener_bidirectional": "Двусторонний стабилитрон",
    "diode.schottky": "Диод Шоттки", "diode.varicap": "Варикап",
    "diode.led": "Светодиод", "diode.photodiode": "Фотодиод",
    "fuse.general": "Предохранитель плавкий",
    "transistor.bjt_npn": "Транзистор NPN", "transistor.bjt_pnp": "Транзистор PNP",
    "transistor.mosfet_n_enh": "MOSFET N-канальный",
    "transistor.mosfet_p_enh": "MOSFET P-канальный",
    "reactor.current_limiting": "Реактор токоограничивающий",
    "magnetic_amplifier.general": "Магнитный усилитель общий",
    "rectifier.bridge_single_phase": "Диодный мост однофазный",
}
for family in ("bjt_npn", "bjt_pnp", "mosfet_n_enh", "mosfet_p_enh"):
    key = "transistor." + family
    STANDARD_NAMES[key + ".with_case"] = STANDARD_NAMES[key] + " с корпусом"


def shape_records(shape, width):
    if not isinstance(shape, Arc270):
        return primitive(shape, width)
    order = (Side.TOP, Side.RIGHT, Side.BOTTOM, Side.LEFT)
    start = order.index(shape.start_side)
    points = [point(shape.endpoint(order[(start + i * (1 if shape.clockwise else -1)) % 4]))
              for i in range(4)]
    return [{"kind": "arc270", "points_um": points, "stroke_um": width}]


def label(part, category):
    key = part.identifier
    if key in STANDARD_NAMES:
        return STANDARD_NAMES[key]
    if key.startswith("resistor.fixed_power_"):
        value = key.removeprefix("resistor.fixed_power_").replace("p", ",")
        return f"Резистор {value} Вт"
    return f"{category} · {key.split('.', 1)[1].replace('_', ' ')}"


def generate():
    resolver = CatalogResolver()
    result = []
    for identifier in sorted(resolver.parts):
        part, s = resolver.resolve(identifier)
        category = CATEGORIES[identifier.split(".")[0]]
        symbol_id = "symbol/" + s.identifier
        annotations = []
        for key, text in s.constant_annotations:
            anchor = next(slot for slot in s.annotation_slots if slot.key == key).candidates[0]
            annotations.append({"key": key, "text": text, "at_um": point(anchor.at),
                                "height_um": 3500, "horizontal": anchor.horizontal.value,
                                "vertical": anchor.vertical.value})
        result.append({
            "part": {"id": identifier, "reference_prefix": part.reference_prefix,
                     "symbol_ids": [symbol_id], "physical_pins": [
                         {"number": p.number, "name": p.name, "electrical_type": p.electrical_type.value}
                         for p in part.pins]},
            "symbol": {"id": symbol_id, "part_id": identifier, "revision": s.revision,
                       "status": s.status.value, "standard_refs": list(s.standard_refs),
                       "pins": [{"physical_pin_number": p.number, "at_um": point(p.at), "side": p.side.value}
                                for p in s.pins],
                       "graphics": [g for shape in s.graphics for g in shape_records(shape, s.line_width_um)],
                       "routing_keepouts_um": [[b.min_x, b.min_y, b.max_x, b.max_y] for b in s.routing_boxes],
                       **({"constant_annotations": annotations} if annotations else {})},
            "name": label(part, category),
            "category": category,
            "nominal": part.nominal_kind.value if part.nominal_kind else None,
        })
    if len(result) != 118:
        raise ValueError(f"Expected 118 base catalog entries, found {len(result)}")
    if len({r["symbol"]["id"] for r in result}) != len(result):
        raise ValueError("Duplicate base symbol ID")
    return result


if __name__ == "__main__":
    data = generate()
    TARGET.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Generated {len(data)} canonical base catalog entries.")
