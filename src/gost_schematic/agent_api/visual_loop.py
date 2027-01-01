"""Visual loop accounting for MCP vision tools (12-VISION-LOOP).

A vision loop is a bounded sequence of view -> inspect -> patch -> re-render.
This module provides the deterministic, server-side part of that contract:

* ``VisualLoopBudget``: an explicit per-loop iteration cap so an agent cannot
  loop forever; every rendered view consumes one iteration.
* ``ViewMetrics``: compact pass metrics (iterations, bytes, pixels, dpi, view
  ids, revision) so PASS decisions can cite numbers rather than an opinion.

It is pure, has no I/O and never decides PASS for the caller: callers must
still verify the electric graph through ``schematic_*`` tools. Keeping it
separate lets the MCP layer expose a bounded loop without changing the
existing per-call view contract.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

MAX_ITERATIONS_DEFAULT = 8
MAX_ITERATIONS_HARD = 32


@dataclass
class VisualLoopBudget:
    """Explicit iteration budget for one agent visual loop."""

    max_iterations: int = MAX_ITERATIONS_DEFAULT
    used: int = 0
    view_ids: list[str] = field(default_factory=list)

    def __post_init__(self) -> None:
        if (not isinstance(self.max_iterations, int)
                or isinstance(self.max_iterations, bool)
                or not 1 <= self.max_iterations <= MAX_ITERATIONS_HARD):
            raise ValueError(
                f"max_iterations must be an integer in 1..{MAX_ITERATIONS_HARD}"
            )

    @property
    def remaining(self) -> int:
        return max(0, self.max_iterations - self.used)

    @property
    def exhausted(self) -> bool:
        return self.used >= self.max_iterations

    def consume(self, view_id: str | None = None) -> int:
        """Reserve one iteration; raises when the budget is exhausted."""
        if self.exhausted:
            raise ValueError(
                f"VISUAL_LOOP_BUDGET_EXHAUSTED: limit {self.max_iterations} reached"
            )
        self.used += 1
        if view_id is not None:
            self.view_ids.append(str(view_id))
        return self.used

    def to_record(self) -> dict[str, Any]:
        return {
            "max_iterations": self.max_iterations,
            "used": self.used,
            "remaining": self.remaining,
            "exhausted": self.exhausted,
            "view_ids": list(self.view_ids),
        }


def view_metrics(metadata: dict[str, Any], *, iteration: int | None = None) -> dict[str, Any]:
    """Extract comparable metrics from a vision View metadata dict."""
    pixels = metadata.get("pixels") or [0, 0]
    width, height = (int(pixels[0]), int(pixels[1]))
    dpi = metadata.get("effective_dpi") or [0, 0]
    geometry = metadata.get("geometry_sha256")
    return {
        "view_id": metadata.get("view_id"),
        "project_revision": metadata.get("project_revision"),
        "iteration": iteration,
        "mode": metadata.get("mode"),
        "pixels": [width, height],
        "pixel_count": width * height,
        "effective_dpi": list(dpi),
        "bbox_mm": list(metadata.get("bbox_mm") or []),
        "png_sha256": metadata.get("png_sha256"),
        "geometry_sha256": geometry,
        "image_changed": None,
    }


def loop_summary(budget: VisualLoopBudget,
                 metrics: list[dict[str, Any]]) -> dict[str, Any]:
    """Aggregate loop metrics; ``image_changed`` compares consecutive PNGs."""
    ordered: list[dict[str, Any]] = []
    previous_png: str | None = None
    for item in metrics:
        record = dict(item)
        png = record.get("png_sha256")
        if previous_png is not None:
            record["image_changed"] = png != previous_png
        ordered.append(record)
        previous_png = png
    return {
        "schema_version": 1,
        "budget": budget.to_record(),
        "iterations": len(ordered),
        "metrics": ordered,
        "pass_status": "NOT_DECIDED",
        "note": (
            "Visual metrics never establish GOST approval or electrical PASS; "
            "verify the Circuit/ExternalWireGraph with the schematic tools."
        ),
    }
