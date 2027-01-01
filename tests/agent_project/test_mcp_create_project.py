"""MCP-TL494-01: real stdio acceptance for schematic_create_project.

The external agent creates a new empty E3 project for an allowlisted UUID,
then immediately uses schematic_apply_transaction on it. Covers default DENY,
allowlist enforcement, creation metadata, read-side visibility, idempotent
replay, PROJECT_ALREADY_EXISTS, CAS transaction on the new project, and
describe/validate of the empty project.
"""
import asyncio
import json
import os
import sys
import uuid
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import TextContent

PID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f50617283"
OTHER_PID = "0f1e2d3c-4b5a-4968-8776-655443322110"
CREATE_TOOL = "schematic_create_project"
WRITE_TOOL = "schematic_apply_transaction"


def _env(workspace: Path, *, write: bool = True,
         allowed: str = PID) -> dict[str, str]:
    env = {key: value for key, value in os.environ.items()
           if not key.startswith("GSE_P11_")}
    env["GSE_P11_READONLY_ENABLED"] = "1"
    if write:
        env["GSE_P11_WRITE_ENABLED"] = "1"
    env["GSE_P11_WORKSPACE"] = str(workspace)
    env["GSE_P11_ALLOWED_PROJECT_IDS"] = allowed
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


def test_create_denied_without_write_enabled(tmp_path: Path):
    workspace = _empty_workspace(tmp_path)

    async def verify():
        async with stdio_client(_stdio(_env(workspace, write=False))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(CREATE_TOOL, {
                    "project_id": PID, "title": "TL494 bench",
                    "idempotency_key": str(uuid.uuid4()),
                })
                message = _error(result)
                assert "PROJECT_ACCESS_DENIED" in message
                assert str(workspace) not in message
    asyncio.run(verify())
    assert list((workspace / "projects").iterdir()) == []


def test_create_denied_for_uuid_outside_allowlist(tmp_path: Path):
    workspace = _empty_workspace(tmp_path)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(CREATE_TOOL, {
                    "project_id": OTHER_PID, "title": "TL494 bench",
                    "idempotency_key": str(uuid.uuid4()),
                })
                assert "PROJECT_ACCESS_DENIED" in _error(result)
    asyncio.run(verify())
    assert list((workspace / "projects").iterdir()) == []


def test_create_project_success_visible_to_read_tools(tmp_path: Path):
    workspace = _empty_workspace(tmp_path)
    key = str(uuid.uuid4())

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools = await session.list_tools()
                tool = next(t for t in tools.tools if t.name == CREATE_TOOL)
                assert tool.annotations is not None
                assert tool.annotations.readOnlyHint is False
                assert tool.annotations.destructiveHint is False
                assert tool.annotations.idempotentHint is True
                assert tool.annotations.openWorldHint is False

                created = _object(await session.call_tool(CREATE_TOOL, {
                    "project_id": PID, "title": "TL494 bench",
                    "idempotency_key": key,
                }))
                assert created["schema_version"] == 1
                assert created["project_id"] == PID
                assert created["generation"] == 1
                assert created["component_count"] == 0
                assert created["net_count"] == 0
                assert created["wire_segment_count"] == 0
                assert created["created"] is True
                revision = created["project_revision"]
                assert isinstance(revision, str) and len(revision) == 64

                listed = _object(await session.call_tool(
                    "schematic_list_projects", {},
                ))
                assert listed["count"] == 1
                assert listed["projects"][0]["project_id"] == PID

                opened = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                assert opened["project_id"] == PID
                assert opened["head_revision"] == revision
                assert opened["generation"] == 1
                assert opened["title"] == "TL494 bench"
                assert opened["component_count"] == 0
                assert opened["net_count"] == 0
                assert opened["wire_segment_count"] == 0

                described = _object(await session.call_tool(
                    "schematic_describe_project", {"project_id": PID},
                ))
                assert described["component_count"] == 0
                assert described["model"]["canonical_typed_project"]["components"] == []
                assert described["model"]["canonical_typed_project"]["nets"] == []

                validated = _object(await session.call_tool(
                    "schematic_validate_project", {"project_id": PID},
                ))
                assert validated["generation"] == 1
                assert not [
                    item for item in validated["diagnostics"]
                    if item["severity"] == "error"
                ]
    asyncio.run(verify())


def test_create_project_idempotent_replay_and_already_exists(tmp_path: Path):
    workspace = _empty_workspace(tmp_path)
    key = str(uuid.uuid4())

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                payload = {"project_id": PID, "title": "TL494 bench",
                           "idempotency_key": key}
                first = _object(await session.call_tool(CREATE_TOOL, payload))
                replay = _object(await session.call_tool(CREATE_TOOL, payload))
                assert replay["project_revision"] == first["project_revision"]
                assert replay["generation"] == 1
                assert replay["component_count"] == 0

                other = await session.call_tool(CREATE_TOOL, {
                    "project_id": PID, "title": "TL494 bench",
                    "idempotency_key": str(uuid.uuid4()),
                })
                assert "PROJECT_ALREADY_EXISTS" in _error(other)

                changed = await session.call_tool(CREATE_TOOL, {
                    "project_id": PID, "title": "Different title",
                    "idempotency_key": key,
                })
                assert "IDEMPOTENCY_CONFLICT" in _error(changed)
    asyncio.run(verify())


def test_create_project_then_apply_transaction_cas(tmp_path: Path):
    workspace = _empty_workspace(tmp_path)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                created = _object(await session.call_tool(CREATE_TOOL, {
                    "project_id": PID, "title": "TL494 bench",
                    "idempotency_key": str(uuid.uuid4()),
                }))
                added = _object(await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": created["project_revision"],
                    "expected_generation": created["generation"],
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "reference.tl494cn",
                         "reference": "DA1", "origin_um": [120000, 120000]},
                    ],
                }))
                assert added["committed"] is True
                assert added["generation"] == 2
                assert added["component_count"] == 1

                # Stale CAS against generation 1 is rejected, HEAD unchanged.
                stale = await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": created["project_revision"],
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "resistor.fixed",
                         "reference": "R1", "origin_um": [150000, 150000]},
                    ],
                })
                assert "CONFLICT" in _error(stale)

                final = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                assert final["head_revision"] == added["project_revision"]
                assert final["generation"] == 2
                assert final["component_count"] == 1
    asyncio.run(verify())
