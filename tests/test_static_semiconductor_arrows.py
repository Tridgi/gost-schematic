"""Audit the exact installed optical and legacy transistor arrow artwork."""
from math import acos, degrees, hypot

import pytest

from gost_schematic.agent_project.catalog import CatalogResolver
from gost_schematic.core.geometry import Line, Point
from gost_schematic.validation.conductor_checks import inspect_conductor_topology

IDS = (
    "transistor.bjt_npn", "transistor.bjt_pnp",
    "transistor.bjt_npn.with_case", "transistor.bjt_pnp.with_case",
    "transistor.mosfet_n_enh", "transistor.mosfet_p_enh",
    "transistor.mosfet_n_enh.with_case", "transistor.mosfet_p_enh.with_case",
    "diode.led", "diode.photodiode", "resistor.photo", "resistor.photo_vertical",
)


def _assert_head(shaft: Line, wings: tuple) -> None:
    vectors = []
    for wing in wings:
        assert shaft.end in (wing.start, wing.end)
        other = wing.end if wing.start == shaft.end else wing.start
        vectors.append(shaft.end - other)
    a, b = vectors
    la, lb = hypot(a.x, a.y), hypot(b.x, b.y)
    dx, dy = shaft.end.x - shaft.start.x, shaft.end.y - shaft.start.y
    assert 29.8 <= degrees(acos((a.x*b.x+a.y*b.y)/(la*lb))) <= 30.2
    assert abs(la-lb) < 3
    assert abs((a.x+b.x)*dy-(a.y+b.y)*dx)/hypot(dx, dy) < 3
    assert (a.x+b.x)*dx+(a.y+b.y)*dy > 0


@pytest.mark.parametrize("identifier", IDS)
def test_installed_arrow_geometry(identifier):
    _, symbol = CatalogResolver().resolve(identifier)
    g = symbol.graphics
    if ".bjt_" in identifier:
        tip = g[4].end
        start = g[2].start if ".bjt_npn" in identifier else g[2].end
        # Original BJT ray, not a separately floating arrow.
        delta = tip - g[2].start
        axis = g[2].end - g[2].start
        assert delta.x*axis.y == delta.y*axis.x
        _assert_head(Line(start, tip), g[4:6])
    elif ".mosfet_" in identifier:
        _assert_head(g[6], g[7:9])
    else:
        i = 3 if identifier.startswith("resistor.") else 6
        _assert_head(g[i], g[i+1:i+3])
        _assert_head(g[i+3], g[i+4:i+6])
        a, b = g[i], g[i+3]
        assert a.end - a.start == b.end - b.start
    assert inspect_conductor_topology(symbol).valid
