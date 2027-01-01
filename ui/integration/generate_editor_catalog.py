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
    "acoustic.loudspeaker": "Громкоговоритель",
    "acoustic.piezo_laryngophone": "Пьезоэлектрический ларингофон",
    "arrester.gas_filled": "Газонаполненный разрядник",
    "arrester.vacuum": "Вакуумный разрядник",
    "choke.three_phase_star": "Трёхфазный дроссель (звезда)",
    "inductor.core_double_junction_tap": "Катушка с магнитопроводом и двумя отводами",
    "inductor.core_junction_tap": "Катушка с магнитопроводом и отводом",
    "inductor.core_perpendicular_taps": "Катушка с магнитопроводом, поперечные выводы и два отвода",
    "inductor.perpendicular_air": "Катушка без магнитопровода, выводы поперёк",
    "inductor.perpendicular_core": "Катушка с магнитопроводом, выводы поперёк",
    "inductor.short_core": "Катушка с коротким магнитопроводом",
    "magnetic_amplifier.common_control": "Магнитный усилитель с общей обмоткой управления",
    "magnetic_amplifier.four_work_three_control": "Магнитный усилитель: 4 рабочие обмотки, 3 обмотки управления",
    "magnetic_amplifier.parallel_work": "Магнитный усилитель с параллельными рабочими обмотками",
    "magnetic_amplifier.series_opposed": "Магнитный усилитель с последовательными рабочими обмотками",
    "resistor.heater": "Нагревательный резистор",
    "resistor.magnetic": "Магниторезистор",
    "resistor.magnetic_reference": "Магниторезистор с крестом внутри",
    "resistor.photo": "Фоторезистор",
    "resistor.photo_vertical": "Фоторезистор, вертикальное обозначение",
    "resistor.rheostat": "Реостат",
    "resistor.shunt_kelvin": "Четырёхвыводный шунт",
    "resistor.strain_linear": "Линейный тензорезистор",
    "resistor.strain_linear_vertical": "Линейный тензорезистор, вертикальное обозначение",
    "resistor.strain_nonlinear": "Нелинейный тензорезистор",
    "resistor.strain_nonlinear_vertical": "Нелинейный тензорезистор, вертикальное обозначение",
    "resistor.tap_center": "Резистор со средним отводом",
    "resistor.tap_offset": "Резистор со смещённым отводом",
    "resistor.tap_two_opposite": "Резистор с двумя отводами по разным сторонам",
    "resistor.tap_two_same": "Резистор с двумя отводами с одной стороны",
    "resistor.thermistor_ntc": "Терморезистор NTC",
    "resistor.thermistor_ntc_vertical": "Терморезистор NTC, вертикальное обозначение",
    "resistor.thermistor_ptc": "Терморезистор PTC",
    "resistor.thermistor_ptc_vertical": "Терморезистор PTC, вертикальное обозначение",
    "resistor.thermistor_reference": "Терморезистор с отметкой температуры",
    "resistor.thermistor_reference_vertical": "Терморезистор с отметкой температуры, вертикально",
    "resistor.trimmer_rheostat": "Подстроечный реостат",
    "resistor.trimmer_top_wiper": "Подстроечный резистор с движком сверху",
    "resistor.variable_side_wiper": "Переменный резистор с движком сбоку",
    "resistor.varistor": "Варистор",
    "resistor.varistor_reference": "Варистор (альтернативное обозначение)",
    "resistor.varistor_reference_vertical": "Варистор (альтернативное обозначение), вертикально",
    "resistor.varistor_vertical": "Варистор, вертикальное обозначение",
    "sensor.hall": "Датчик Холла",
    "sensor.hall_with_case": "Датчик Холла с корпусом",
    "thyristor.diac": "Динистор двунаправленный",
    "thyristor.gto_cathode_gate": "Запираемый тиристор GTO с управлением по катоду",
    "thyristor.scr_cathode_gate": "Тиристор с управлением по катоду",
    "thyristor.triac": "Симистор",
    "transductor.general": "Трансдуктор, общее обозначение",
    "transductor.parallel_single_phase": "Однофазный трансдуктор с параллельными обмотками",
    "transductor.series_single_phase": "Однофазный трансдуктор с последовательными обмотками",
    "transformer.air_core": "Трансформатор без магнитопровода",
    "transformer.auto_fixed": "Автотрансформатор нерегулируемый",
    "transformer.auto_regulated": "Автотрансформатор регулируемый",
    "transformer.center_tapped": "Трансформатор со средним отводом",
    "transformer.controlled_single_phase": "Управляемый однофазный трансформатор",
    "transformer.controlled_three_phase": "Управляемый трёхфазный трансформатор",
    "transformer.current_dual_common_core": "Трансформатор тока с двумя вторичными обмотками на общем магнитопроводе",
    "transformer.current_dual_separate_cores": "Трансформатор тока с двумя отдельными магнитопроводами",
    "transformer.current_single": "Трансформатор тока с одной вторичной обмоткой",
    "transformer.double_tapped": "Трансформатор с двумя отводами",
    "transformer.ferromagnetic": "Трансформатор с ферромагнитным магнитопроводом",
    "transformer.magnetic_memory": "Трансформатор с магнитной памятью",
    "transformer.three_phase_delta_yn": "Трёхфазный трансформатор Δ/Yn",
    "transformer.three_phase_y_y": "Трёхфазный трансформатор Y/Y",
    "transformer.three_phase_y_yn": "Трёхфазный трансформатор Y/Yn",
    "transformer.three_phase_yn_delta": "Трёхфазный трансформатор Yn/Δ",
    "transformer.three_phase_yn_yn": "Трёхфазный трансформатор Yn/Yn",
    "transformer.three_winding": "Трёхобмоточный трансформатор",
    "transformer.voltage_measurement": "Измерительный трансформатор напряжения",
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


def label(part):
    key = part.identifier
    if key in STANDARD_NAMES:
        return STANDARD_NAMES[key]
    if key.startswith("resistor.fixed_power_"):
        value = key.removeprefix("resistor.fixed_power_").replace("p", ",")
        return f"Резистор {value} Вт"
    raise ValueError(f"No Russian editor label for {key}")


def generate():
    resolver = CatalogResolver()
    result = []
    for identifier in sorted(resolver.parts):
        # Reference-only E695/TL494 benchmark fixtures (added in 848344b) are not
        # part of the 118-entry base editor palette until given GOST/RU metadata.
        if identifier.startswith("reference."):
            continue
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
            "name": label(part),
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
