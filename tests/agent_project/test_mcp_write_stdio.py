"""Real MCP ClientSession/stdio acceptance for P0 transactional writes.

The same immutable ProjectService gate that powers reads is exercised for
writes through a clean-process MCP server. Covers: tool discovery + no raw
patch, happy-path Add+Connect, CAS conflict, idempotent replay, default-DENY
without GSE_P11_WRITE_ENABLED, and stable error codes.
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

from gost_schematic.agent_project.trusted_import import import_six_part

PID = "cf26bf02-8bf1-43bf-86aa-5f6a84bbcc51"
KEY = "72f3a7e5-272e-4323-a77b-5cf1c66fe77d"
WRITE_TOOL = "schematic_apply_transaction"


def _env(workspace: Path, *, write: bool = True) -> dict[str, str]:
    env = {key: value for key, value in os.environ.items()
           if not key.startswith("GSE_P11_")}
    env["GSE_P11_READONLY_ENABLED"] = "1"
    if write:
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


def test_write_tool_discovery_read_only_annotations_not_set(tmp_path: Path):
    workspace = tmp_path / "allowed"
    import_six_part(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                announced = await session.list_tools()
                names = {tool.name for tool in announced.tools}
                assert WRITE_TOOL in names
                assert not any(
                    name in names for name in (
                        "schematic_raw_patch", "schematic_commit_transaction",
                        "schematic_execute_python",
                    )
                )
                tool = next(t for t in announced.tools if t.name == WRITE_TOOL)
                # A mutated tool must NOT claim read-only or non-destructive.
                assert tool.annotations is not None
                assert tool.annotations.readOnlyHint is False
                assert tool.annotations.destructiveHint is True
    asyncio.run(verify())


def test_happy_path_add_and_connect_through_mcp(tmp_path: Path):
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                added = _object(await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": imported.head.revision,
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "resistor.fixed",
                         "reference": "R9", "origin_um": [150000, 150000]},
                        {"type": "AddComponent", "part_id": "capacitor.fixed",
                         "reference": "C9", "origin_um": [200000, 200000]},
                    ],
                }))
                assert added["committed"] is True
                assert added["generation"] == 2
                assert added["component_count"] == 8

                connected = _object(await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": added["project_revision"],
                    "expected_generation": added["generation"],
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "ConnectPins", "pins": [["R9", "1"], ["C9", "1"]],
                         "net_name": "NEWNET"},
                    ],
                }))
                assert connected["generation"] == 3
                assert connected["net_count"] == 6

                described = _object(await session.call_tool(
                    "schematic_describe_project",
                    {"project_id": PID, "revision": connected["project_revision"]},
                ))
                nets = {n["name"] for n in described["model"]["canonical_typed_project"]["nets"]}
                assert "NEWNET" in nets
    asyncio.run(verify())


def test_cas_conflict_returns_stable_error_and_no_write(tmp_path: Path):
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                first = _object(await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": imported.head.revision,
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "resistor.fixed",
                         "reference": "R9", "origin_um": [150000, 150000]},
                    ],
                }))
                stale = await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": imported.head.revision,
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "resistor.fixed",
                         "reference": "R8", "origin_um": [160000, 160000]},
                    ],
                })
                assert "CONFLICT" in _error(stale)
                final = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                assert final["head_revision"] == first["project_revision"]
    asyncio.run(verify())


def test_idempotent_replay_through_mcp(tmp_path: Path):
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)
    key = str(uuid.uuid4())
    command = {
        "project_id": PID,
        "expected_revision": imported.head.revision,
        "expected_generation": 1,
        "idempotency_key": key,
        "commands": [
            {"type": "AddComponent", "part_id": "resistor.fixed",
             "reference": "R9", "origin_um": [150000, 150000]},
        ],
    }

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                first = _object(await session.call_tool(WRITE_TOOL, command))
                replay = _object(await session.call_tool(WRITE_TOOL, command))
                assert replay["project_revision"] == first["project_revision"]
                assert replay["generation"] == 2
                # Same key, different data -> IDEMPOTENCY_CONFLICT.
                changed = dict(command)
                changed["commands"] = [
                    {"type": "AddComponent", "part_id": "resistor.fixed",
                     "reference": "R9", "origin_um": [99999, 99999]},
                ]
                err = await session.call_tool(WRITE_TOOL, changed)
                assert "IDEMPOTENCY_CONFLICT" in _error(err)
    asyncio.run(verify())


def test_invalid_command_rejected_before_apply(tmp_path: Path):
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                bad = await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": imported.head.revision,
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [{"type": "RawPatch", "nets": []}],
                })
                assert "INVALID_ARGUMENT" in _error(bad) or "unknown" in _error(bad)
                missing_fields = await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": imported.head.revision,
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [{"type": "AddComponent"}],
                })
                assert "INVALID_ARGUMENT" in _error(missing_fields)
                final = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                assert final["head_revision"] == imported.head.revision
    asyncio.run(verify())


def test_write_disabled_by_default_denies(tmp_path: Path):
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        async with stdio_client(_stdio(_env(workspace, write=False))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": imported.head.revision,
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "resistor.fixed",
                         "reference": "R9", "origin_um": [150000, 150000]},
                    ],
                })
                assert "PROJECT_ACCESS_DENIED" in _error(result)
                assert str(workspace) not in _error(result)
    asyncio.run(verify())