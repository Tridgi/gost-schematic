"""MCP-VISION-01: visual loop budget and metrics (12-VISION-LOOP)."""
import pytest

from gost_schematic.agent_api.vision import inspect_component, render_overview
from gost_schematic.agent_api.visual_loop import (
    MAX_ITERATIONS_HARD,
    VisualLoopBudget,
    loop_summary,
    view_metrics,
)


def test_budget_consumes_until_exhausted_and_never_exceeds_limit():
    budget = VisualLoopBudget(max_iterations=3)
    assert budget.remaining == 3 and not budget.exhausted
    assert budget.consume("v1") == 1
    assert budget.consume("v2") == 2
    assert budget.consume("v3") == 3
    assert budget.exhausted and budget.remaining == 0
    with pytest.raises(ValueError, match="VISUAL_LOOP_BUDGET_EXHAUSTED"):
        budget.consume("v4")
    assert budget.view_ids == ["v1", "v2", "v3"]


def test_budget_rejects_invalid_limits():
    for bad in (0, -1, MAX_ITERATIONS_HARD + 1, True, 1.5, "3"):
        with pytest.raises(ValueError):
            VisualLoopBudget(max_iterations=bad)  # type: ignore[arg-type]
    assert VisualLoopBudget(max_iterations=MAX_ITERATIONS_HARD).remaining == MAX_ITERATIONS_HARD


def test_view_metrics_extract_coordinates_revision_and_pixels():
    view = render_overview("six-part", "clean", 800)
    m = view_metrics(view.metadata, iteration=1)
    assert m["view_id"] == view.metadata["view_id"]
    assert m["project_revision"] == view.metadata["project_revision"]
    assert m["iteration"] == 1
    assert m["pixels"] == view.metadata["pixels"]
    assert m["pixel_count"] == view.metadata["pixels"][0] * view.metadata["pixels"][1]
    assert len(m["bbox_mm"]) == 4
    assert m["png_sha256"] == view.metadata["png_sha256"]
    assert m["image_changed"] is None


def test_loop_summary_flags_image_changes_and_keeps_pass_undecided():
    budget = VisualLoopBudget(max_iterations=4)
    first = render_overview("six-part", "clean", 600)
    second = inspect_component("six-part", "C3", 3, 250, "diagnostic")
    m1 = view_metrics(first.metadata, iteration=budget.consume(first.metadata["view_id"]))
    m2 = view_metrics(second.metadata, iteration=budget.consume(second.metadata["view_id"]))
    # A repeated identical view must not be flagged as changed.
    m1b = view_metrics(first.metadata, iteration=3)
    summary = loop_summary(budget, [m1, m2, m1b])
    assert summary["schema_version"] == 1
    assert summary["iterations"] == 3
    assert summary["budget"]["used"] == 2
    assert summary["budget"]["remaining"] == 2
    assert summary["metrics"][0]["image_changed"] is None
    assert summary["metrics"][1]["image_changed"] is True
    assert summary["metrics"][2]["image_changed"] is True
    # Never claims PASS: graph/ERC verification is a separate obligation.
    assert summary["pass_status"] == "NOT_DECIDED"
    assert "GOST" in summary["note"]
