"""Symmetric open drafting arrows, integer micrometres.

30 degree included angle is an editorial choice from source artwork,
not an absolute numeric requirement asserted by GOST 2.730-73.
"""
from math import hypot, radians, tan

from gost_schematic.core.geometry import Line, Point


def arrow_wings(tip: Point, from_point: Point, length_um: int = 2000) -> tuple[Line, Line]:
    """Two equal wings, centred on the ray from from_point toward tip.

    Length is the axial head depth; rounded independently in the local
    integer coordinate system to preserve symmetry about the head centre.
    """
    dx, dy = tip.x - from_point.x, tip.y - from_point.y
    norm = hypot(dx, dy)
    if norm == 0 or length_um <= 0 or length_um > norm:
        raise ValueError("Arrow head must fit a nonzero direction ray")
    ux, uy = dx / norm, dy / norm
    depth = length_um
    half_width = depth * tan(radians(15))
    cx = tip.x - round(depth * ux)
    cy = tip.y - round(depth * uy)
    ox, oy = round(-uy * half_width), round(ux * half_width)
    return (
        Line(Point(cx + ox, cy + oy), tip),
        Line(Point(cx - ox, cy - oy), tip),
    )
