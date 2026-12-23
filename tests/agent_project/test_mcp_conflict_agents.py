"""P1 concurrent-agents E2E over real MCP stdio (MCP-CONFLICT-01).

Two independent MCP server processes (two "agents") read the SAME project
revision and generation. Both attempt a write: exactly one must commit, the
other must receive an explicit CONFLICT with no bytes changed. The resulting
head must reflect only the winner and the saved model must still validate.
Also covers the safe-replay case (same idempotency key on the same parent)
and a post-conflict re-read that lets the loser retry successfully.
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


def _env(workspace: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("GSE_P11_")}
    env["GSE_P11_READONLY_ENABLED"] = "1"
    env["GSE_P11_WRITE_ENABLED"] = "1"
    env["GSE_P11_WORKSPACE"] = str(workspace)
    env["GSE_P11_ALLOWED_PROJECT_IDS"] = PID
    return env


def _stdio(env):
    return StdioServerParameters(
        command=sys.executable, args=["-m", "gost_schematic.mcp_server"], env=env,
    )


def _text(response) -> str:
    return " ".join(item.text for item in response.content
                    if isinstance(item, TextContent))


def _object(response) -> dict:
    assert not response.isError, _text(response)
    return json.loads(_text(response))


def test_two_agents_same_revision_one_commits_other_gets_conflict(tmp_path: Path):
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)
    base_rev = imported.head.revision

    async def agent_a(session):
        return await session.call_tool(WRITE_TOOL, {
            "project_id": PID,
            "expected_revision": base_rev,
            "expected_generation": 1,
            "idempotency_key": str(uuid.uuid4()),
            "commands": [
                {"type": "AddComponent", "part_id": "resistor.fixed",
                 "reference": "R9", "origin_um": [150000, 150000]},
            ],
        })

    async def agent_b(session):
        return await session.call_tool(WRITE_TOOL, {
            "project_id": PID,
            "expected_revision": base_rev,
            "expected_generation": 1,
            "idempotency_key": str(uuid.uuid4()),
            "commands": [
                {"type": "AddComponent", "part_id": "resistor.fixed",
                 "reference": "R8", "origin_um": [160000, 160000]},
            ],
        })

    async def verify():
        # Two independent server processes, each with its own client session.
        async with stdio_client(_stdio(_env(workspace))) as (ra, wa):  # noqa: SIM117
            async with ClientSession(ra, wa) as sa:
                await sa.initialize()
                async with stdio_client(_stdio(_env(workspace))) as (rb, wb):  # noqa: SIM117
                    async with ClientSession(rb, wb) as sb:
                        await sb.initialize()
                        # Both agents read the same base state first.
                        sa_state = _object(await sa.call_tool(
                            "schematic_open_project", {"project_id": PID},
                        ))
                        sb_state = _object(await sb.call_tool(
                            "schematic_open_project", {"project_id": PID},
                        ))
                        assert sa_state["head_revision"] == sb_state["head_revision"] == base_rev
                        assert sa_state["generation"] == sb_state["generation"] == 1

                        # Concurrently attempt writes from the same base.
                        res_a, res_b = await asyncio.gather(
                            agent_a(sa), agent_b(sb), return_exceptions=True,
                        )
                        results = [r for r in (res_a, res_b)
                                   if not isinstance(r, Exception) and not r.isError]
                        errors = [r for r in (res_a, res_b)
                                  if not isinstance(r, Exception) and r.isError]
                        assert len(results) == 1, (res_a, res_b)
                        assert len(errors) == 1, (res_a, res_b)
                        assert "CONFLICT" in _text(errors[0])

                        winner = _object(results[0])
                        assert winner["generation"] == 2
                        # The loser's component must NOT exist; only the winner's.
                        final = _object(await sa.call_tool(
                            "schematic_open_project", {"project_id": PID},
                        ))
                        assert final["generation"] == 2
                        assert final["head_revision"] == winner["project_revision"]
                        desc = _object(await sa.call_tool(
                            "schematic_describe_project",
                            {"project_id": PID, "revision": final["head_revision"]},
                        ))
                        refs = {c["reference"] for c in
                                desc["model"]["canonical_typed_project"]["components"]}
                        assert ("R9" in refs) != ("R8" in refs)
                        assert ("R9" in refs) or ("R8" in refs)

                        # The model still validates without errors after conflict.
                        report = _object(await sa.call_tool(
                            "schematic_validate_project", {"project_id": PID},
                        ))
                        assert not any(d["severity"] == "error"
                                       for d in report["diagnostics"])

                        # The loser can now re-read the new head and retry.
                        loser = sb
                        retry = _object(await loser.call_tool(WRITE_TOOL, {
                            "project_id": PID,
                            "expected_revision": final["head_revision"],
                            "expected_generation": final["generation"],
                            "idempotency_key": str(uuid.uuid4()),
                            "commands": [
                                {"type": "AddComponent", "part_id": "resistor.fixed",
                                 "reference": "R7", "origin_um": [170000, 170000]},
                            ],
                        }))
                        assert retry["generation"] == 3
    asyncio.run(verify())


def test_replay_of_same_key_on_same_parent_is_not_a_conflict(tmp_path: Path):
    """Idempotent replay: second call with same key+parent returns the same head."""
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
        async with stdio_client(_stdio(_env(workspace))) as (r, w):  # noqa: SIM117
            async with ClientSession(r, w) as session:
                await session.initialize()
                first = _object(await session.call_tool(WRITE_TOOL, command))
                replay = _object(await session.call_tool(WRITE_TOOL, command))
                assert replay["project_revision"] == first["project_revision"]
                assert replay["generation"] == first["generation"] == 2
                # Same key with different data is IDEMPOTENCY_CONFLICT, not silent write.
                changed = dict(command)
                changed["commands"] = [
                    {"type": "AddComponent", "part_id": "resistor.fixed",
                     "reference": "R9", "origin_um": [99999, 99999]},
                ]
                err = await session.call_tool(WRITE_TOOL, changed)
                assert err.isError
                assert "IDEMPOTENCY_CONFLICT" in _text(err)
    asyncio.run(verify())