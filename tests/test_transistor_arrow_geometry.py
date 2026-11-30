"""Source alignment and symmetry regression for every parametric profile."""
from math import acos, degrees, hypot

import pytest

from gost_schematic.agent_project.catalog import CatalogResolver
from gost_schematic.catalog.transistor_profiles import transistor_profiles
from gost_schematic.core.geometry import Circle, Line, Point
from gost_schematic.core.transforms import Transform

PROFILES = transistor_profiles()


@pytest.mark.parametrize("identifier", tuple(PROFILES))
def test_arrow_axis_case_and_cardinal_alignment(identifier):
    _, symbol = PROFILES[identifier]
    is_bjt = ".bjt_" in identifier
    is_igbt = ".igbt_" in identifier
    is_jfet = ".jfet_" in identifier
    if is_bjt:
        wings = symbol.graphics[6:8]
        shaft = symbol.graphics[3]
        if ".bjt_pnp." in identifier:
            shaft = Line(shaft.end, shaft.start)
    elif is_igbt or is_jfet:
        wings = symbol.graphics[-3:-1] if identifier.endswith(".case") else symbol.graphics[-2:]
        if is_igbt:
            shaft = symbol.graphics[4]
        elif ".jfet_n." in identifier:
            shaft = Line(Point(-12000, 3000), Point(0, 3000))
        else:
            shaft = Line(Point(0, 3000), Point(-2000, 3000))
    else:
        offset = 9 if "_dep" in identifier else 11
        wings = symbol.graphics[offset:offset+2]
        shaft = Line(Point(4000, 0), Point(0, 0)) if ".mosfet_n_" in identifier else (
            Line(Point(0, 0), Point(4000, 0))
        )
    assert all(isinstance(w, Line) and w.end == shaft.end for w in wings)
    for angle in (0, 90, 180, 270):
        for mirror in (False, True):
            tx = Transform(angle, mirror)
            a, b = [tx.apply(w.end) - tx.apply(w.start) for w in wings]
            axis = tx.apply(shaft.end) - tx.apply(shaft.start)
            la, lb, norm = hypot(a.x, a.y), hypot(b.x, b.y), hypot(axis.x, axis.y)
            included = degrees(acos((a.x*b.x+a.y*b.y)/(la*lb)))
            assert 29.8 <= included <= 30.2
            assert abs(la-lb) < 3
            # Bisector is parallel to physical emitter / gate / body ray.
            assert abs((a.x+b.x)*axis.y-(a.y+b.y)*axis.x)/norm < 3
            assert (a.x+b.x)*axis.x+(a.y+b.y)*axis.y > 0
    if identifier.endswith(".case"):
        circle = next(g for g in symbol.graphics if isinstance(g, Circle))
        for pin in symbol.pins[1:3]:
            lead = next(g for g in symbol.graphics if isinstance(g, Line)
                        and pin.at in (g.start, g.end))
            elbow = lead.end if lead.start == pin.at else lead.start
            assert (elbow.x-circle.center.x)**2+(elbow.y-circle.center.y)**2 == circle.radius**2
    assert symbol.revision == 2
    assert CatalogResolver().resolve(identifier)[1] == symbol


@pytest.mark.parametrize("identifier", tuple(x for x in PROFILES if ".igbt_" in x))
def test_igbt_gate_and_emitter_horizontal_alignment(identifier):
    _, symbol = PROFILES[identifier]
    gate, electrode = symbol.graphics[:2]
    assert gate.end == electrode.start == Point(-3000, 4000)
    assert symbol.graphics[4].end == Point(3000, 4000)
    if ".layout_vh." in identifier or ".layout_hh." in identifier:
        assert symbol.pins[0].at.y == symbol.pins[2].at.y
