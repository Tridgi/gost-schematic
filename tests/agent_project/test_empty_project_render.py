"""MCP-QA-01 / D-59: rendering an empty saved project fails with PROJECT_EMPTY.

Covers the typed ProjectError raised before the shared sheet renderer and the
MCP stdio surface: schematic_create_project -> schematic_render_project must
be isError with PROJECT_EMPTY in the text and no ImageContent; once a
component is added, the same revision flow renders successfully.
"""
import asyncio
import json
import os
import sys
import uuid
from pathlib import Path

import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import ImageContent, TextContent

from gost_schematic.agent_project import ProjectError, ProjectService

PID = "7c1d2e3f-4a5b-4c6d-8e7f-8091a2b3c4d5"
CREATE_TOOL = "schematic_create_project"
WRITE_TOOL = "schematic_apply_transaction"
RENDER_TOOL = "schematic_render_project"


def _env(workspace: Path) -> dict[str, str]:
    env = {key: value for key, value in os.environ.items()
           if not key.startswith("GSE_P11_")}
    env["GSE_P11_READONLY_ENABLED"] = "1"
    env["GSE_P11_WRITE_ENABLED"] = "1"
    env["GSE_P11_WORKSPACE"] = str(workspace)
    env["GSE_P11_ALLOWED_PROJECT_IDS"] = PID
    return env


def _text(response) -> str:
    return " ".join(item.text for item in response.content
                    if isinstance(item, TextContent))


def _object(response) -> dict:
    assert not response.isError, _text(response)
    return json.loads(_text(response))


def _error(response) -> str:
    assert response.isError
    return _text(response)


def _stdio(env):
    return StdioServerParameters(
        command=sys.executable, args=["-m", "gost_schematic.mcp_server"], env=env,
    )


def _empty_workspace(tmp_path: Path) -> Path:
    workspace = tmp_path / "allowed"
    (workspace / "projects").mkdir(parents=True)
    return workspace


def test_render_empty_project_raises_project_empty(tmp_path: Path):
    workspace = tmp_path / "allowed"
    service = ProjectService.for_workspace(workspace)
    created = service.create_empty_project(
        project_id=PID, title="Empty bench", idempotency_key=str(uuid.uuid4()),
    )
    assert len(created.project.circuit.components) == 0
    assert len(created.project.circuit.nets) == 0
    assert len(created.project.graph.segments) == 0
    assert len(created.project.graph.junctions) == 0

    with pytest.raises(ProjectError) as caught:
        service.render_project(PID, created.head.revision)
    assert caught.value.code == "PROJECT_EMPTY"

    # A missing revision still fails with REVISION_REQUIRED, not PROJECT_EMPTY.
    with pytest.raises(ProjectError) as caught2:
        service.render_project(PID, None)
    assert caught2.value.code == "REVISION_REQUIRED"


def test_mcp_render_empty_project_then_render_after_add(tmp_path: Path):
    workspace = _empty_workspace(tmp_path)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                created = _object(await session.call_tool(CREATE_TOOL, {
                    "project_id": PID, "title": "Empty bench",
                    "idempotency_key": str(uuid.uuid4()),
                }))
                revision = created["project_revision"]

                rendered = await session.call_tool(RENDER_TOOL, {
                    "project_id": PID, "revision": revision,
                })
                assert rendered.isError
                assert "PROJECT_EMPTY" in _error(rendered)
                images = [x for x in rendered.content
                          if isinstance(x, ImageContent)]
                assert images == []

                added = _object(await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": revision,
                    "expected_generation": created["generation"],
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "resistor.fixed",
                         "reference": "R1", "origin_um": [150000, 150000]},
                    ],
                }))
                assert added["generation"] == 2

                rendered_after = await session.call_tool(RENDER_TOOL, {
                    "project_id": PID, "revision": added["project_revision"],
                })
                assert not rendered_after.isError
                images = [x for x in rendered_after.content
                          if isinstance(x, ImageContent)]
                assert len(images) == 1
                assert images[0].mimeType == "image/png"

    asyncio.run(verify())
