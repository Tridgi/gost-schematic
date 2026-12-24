"""MCP-QA-01: end-to-end agent scenario over real MCP stdio.

The agent acts ONLY through MCP tools on a fresh seeded project:
catalog discovery -> open project -> validate -> add components -> connect
pins into a new net -> validate -> render PNG -> describe (graph check) ->
save is implicit (each transaction commits) -> re-open (cold re-read).
No direct Python calls to ProjectService are used for the agent steps.
"""
import asyncio
import base64
import json
import os
import sys
import uuid
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import ImageContent, TextContent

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


def test_agent_builds_schematic_only_through_mcp(tmp_path: Path):
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()

                # 1. discover: catalog works without project allowlist.
                catalog = _object(await session.call_tool(
                    "schematic_list_catalog", {"search": "resistor"},
                ))
                assert catalog["total"] >= 1
                part = _object(await session.call_tool(
                    "schematic_describe_part", {"part_id": "resistor.fixed"},
                ))
                assert part["approval_status"] == "DRAFT"

                # 2. open the seeded project.
                opened = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                rev = opened["head_revision"]
                gen = opened["generation"]
                assert gen == 1 and opened["component_count"] == 6

                # 3. baseline validation.
                base_report = _object(await session.call_tool(
                    "schematic_validate_project", {"project_id": PID},
                ))
                assert not any(d["severity"] == "error"
                               for d in base_report["diagnostics"])

                # 4. add two free components.
                added = _object(await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": rev,
                    "expected_generation": gen,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "resistor.fixed",
                         "reference": "R9", "origin_um": [150000, 150000]},
                        {"type": "AddComponent", "part_id": "capacitor.fixed",
                         "reference": "C9", "origin_um": [200000, 200000]},
                    ],
                }))
                rev, gen = added["project_revision"], added["generation"]
                assert gen == 2 and added["component_count"] == 8

                # 5. connect them into a new net (explicit net name).
                connected = _object(await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": rev,
                    "expected_generation": gen,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "ConnectPins",
                         "pins": [["R9", "1"], ["C9", "1"]],
                         "net_name": "AGENT_NET"},
                    ],
                }))
                rev, gen = connected["project_revision"], connected["generation"]
                assert gen == 3 and connected["net_count"] == 6
                # ConnectPins now routes orthogonally (MCP-ROUTE-01): R9.1 ->
                # bend -> C9.1 is 2 segments, so 16 + 2 = 18 (was one straight
                # diagonal = 17 before the router).
                assert connected["wire_segment_count"] == 18

                # 6. validate after edits.
                report = _object(await session.call_tool(
                    "schematic_validate_project", {"project_id": PID},
                ))
                assert not any(d["severity"] == "error"
                               for d in report["diagnostics"])

                # 7. describe: graph check (never infer from pixels).
                desc = _object(await session.call_tool(
                    "schematic_describe_project",
                    {"project_id": PID, "revision": rev},
                ))
                nets = {n["name"]: n for n in
                        desc["model"]["canonical_typed_project"]["nets"]}
                assert "AGENT_NET" in nets
                assert len(nets["AGENT_NET"]["members"]) == 2

                # 8. render the new revision as real ImageContent.
                rendered = await session.call_tool("schematic_render_project", {
                    "project_id": PID, "revision": rev,
                    "target_dpi": 200, "include_svg": False,
                })
                assert not rendered.isError, _text(rendered)
                images = [c for c in rendered.content if isinstance(c, ImageContent)]
                assert len(images) == 1
                assert images[0].mimeType == "image/png"
                assert base64.b64decode(images[0].data).startswith(b"\x89PNG\r\n\x1a\n")
                meta = json.loads(_text(rendered))
                assert meta["project_revision"] == rev

                # 9. cold re-read of the saved state (persistence).
                reopened = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                assert reopened["head_revision"] == rev
                assert reopened["generation"] == gen
                assert reopened["component_count"] == 8

                # 10. old revision remains immutable and readable.
                old = _object(await session.call_tool(
                    "schematic_open_project",
                    {"project_id": PID, "revision": imported.head.revision},
                ))
                assert old["component_count"] == 6
    asyncio.run(verify())


def test_agent_error_paths_do_not_corrupt_head(tmp_path: Path):
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                # Unknown part -> CATALOG_PART_MISSING, no write.
                res = await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": imported.head.revision,
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "no.such.part",
                         "reference": "R9", "origin_um": [100000, 100000]},
                    ],
                })
                assert res.isError and "CATALOG_PART_MISSING" in _text(res)
                # Conflicting net merge -> NET_MERGE_DENIED.
                res = await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": imported.head.revision,
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "ConnectPins", "pins": [["R1", "2"], ["C2", "2"]]},
                    ],
                })
                assert res.isError and "NET_MERGE_DENIED" in _text(res)
                # Head is still the initial revision/generation.
                state = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                assert state["head_revision"] == imported.head.revision
                assert state["generation"] == 1
    asyncio.run(verify())

def test_readonly_param_and_selection_negatives(tmp_path: Path):
    """MCP-QA-01: bad parameters are rejected with stable codes, no partial output."""
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)
    rev = imported.head.revision

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()

                # render_project: bad dpi; missing revision.
                # (include_svg="yes" is coerced to True by FastMCP's lenient
                # pydantic validation before the function runs, so the strict
                # INVALID_ARGUMENT branch is covered by the direct unit call below.)
                res = await session.call_tool("schematic_render_project", {
                    "project_id": PID, "revision": rev, "target_dpi": 5000,
                })
                assert res.isError and "INVALID_DPI" in _text(res)
                res = await session.call_tool("schematic_render_project", {
                    "project_id": PID, "revision": "0" * 64,
                })
                assert res.isError and "REVISION_NOT_FOUND" in _text(res)

                # validate_project: unknown revision.
                res = await session.call_tool("schematic_validate_project", {
                    "project_id": PID, "revision": "1" * 64,
                })
                assert res.isError and "REVISION_NOT_FOUND" in _text(res)

                # describe_project: unknown project id / path escape.
                res = await session.call_tool("schematic_describe_project", {
                    "project_id": "../../outside",
                })
                assert res.isError and "PROJECT_ACCESS_DENIED" in _text(res)

                # vision tools over fixed specimens: unknown ref, bad selector, bad check.
                res = await session.call_tool("schematic_inspect_component", {
                    "project_ref": "six-part", "reference": "NOPE",
                })
                assert res.isError and "UNKNOWN_COMPONENT" in _text(res)
                res = await session.call_tool("schematic_inspect_region", {
                    "project_ref": "six-part", "selector": {"nope": 1},
                })
                assert res.isError and "INVALID_SELECTOR" in _text(res)
                res = await session.call_tool("schematic_get_diagnostics", {
                    "project_ref": "six-part", "check": "bogus",
                })
                assert res.isError and "INVALID_CHECK" in _text(res)

                # visual loop metrics: invalid iteration cap.
                res = await session.call_tool("schematic_visual_loop_metrics", {
                    "project_ref": "six-part", "max_iterations": 999,
                })
                assert res.isError and "INVALID_ARGUMENT" in _text(res)

                # Head still untouched after all rejected calls.
                state = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                assert state["head_revision"] == rev
                assert state["generation"] == 1
    asyncio.run(verify())


def test_render_project_rejects_non_boolean_include_svg(tmp_path: Path, monkeypatch):
    """MCP-QA-01: the render function itself requires a real boolean.

    FastMCP's lenient pydantic validation coerces "yes" to True before the
    function runs, so the strict INVALID_ARGUMENT branch is exercised directly.
    """
    import pytest
    from mcp.types import ToolAnnotations

    from gost_schematic.mcp_server.saved_projects import register_saved_project_tools

    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)
    monkeypatch.setenv("GSE_P11_READONLY_ENABLED", "1")
    monkeypatch.setenv("GSE_P11_WRITE_ENABLED", "1")
    monkeypatch.setenv("GSE_P11_WORKSPACE", str(workspace))
    monkeypatch.setenv("GSE_P11_ALLOWED_PROJECT_IDS", PID)

    captured: dict = {}

    class _FakeMCP:
        def tool(self, *args, **kwargs):
            def deco(fn):
                captured[fn.__name__] = fn
                return fn
            return deco

    register_saved_project_tools(_FakeMCP(), ToolAnnotations(readOnlyHint=True))
    render = captured["schematic_render_project"]
    with pytest.raises(ValueError, match="INVALID_ARGUMENT"):
        render(project_id=PID, revision=imported.head.revision, include_svg="yes")


def test_agent_reconnect_sees_persisted_state(tmp_path: Path):
    """MCP-QA-01: a reconnect (new server process + new session) sees the
    committed state, continues editing, and cannot replay a stale write."""
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        # Session 1: commit one component, then disconnect.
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
                    ],
                }))
                rev1 = added["project_revision"]
                assert added["generation"] == 2

        # Session 2: brand-new server process on the same workspace.
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                state = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                assert state["head_revision"] == rev1
                assert state["generation"] == 2
                assert state["component_count"] == 7
                desc = _object(await session.call_tool(
                    "schematic_describe_project", {"project_id": PID},
                ))
                refs = {c["reference"] for c in
                        desc["model"]["canonical_typed_project"]["components"]}
                assert "R9" in refs
                report = _object(await session.call_tool(
                    "schematic_validate_project", {"project_id": PID},
                ))
                assert not any(d["severity"] == "error"
                               for d in report["diagnostics"])

                # Continue editing from the persisted head.
                added2 = _object(await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": rev1,
                    "expected_generation": 2,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "capacitor.fixed",
                         "reference": "C9", "origin_um": [200000, 200000]},
                    ],
                }))
                rev2 = added2["project_revision"]
                assert added2["generation"] == 3

                # A stale write based on the pre-reconnect revision is rejected.
                stale = await session.call_tool(WRITE_TOOL, {
                    "project_id": PID,
                    "expected_revision": imported.head.revision,
                    "expected_generation": 1,
                    "idempotency_key": str(uuid.uuid4()),
                    "commands": [
                        {"type": "AddComponent", "part_id": "resistor.fixed",
                         "reference": "R8", "origin_um": [180000, 180000]},
                    ],
                })
                assert stale.isError and "CONFLICT" in _text(stale)

        # Session 3: cold re-read confirms both edits persisted.
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                final = _object(await session.call_tool(
                    "schematic_open_project", {"project_id": PID},
                ))
                assert final["head_revision"] == rev2
                assert final["generation"] == 3
                assert final["component_count"] == 8
    asyncio.run(verify())


def test_protocol_level_negatives(tmp_path: Path):
    """MCP-QA-01: unknown tool, missing required arg, extra arg, empty catalog search."""
    workspace = tmp_path / "allowed"
    import_six_part(workspace, project_id=PID, idempotency_key=KEY)

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools = await session.list_tools()
                assert len(tools.tools) == 17

                # Unknown tool: protocol error, no crash, no partial result.
                res = await session.call_tool("schematic_does_not_exist", {})
                assert res.isError and "Unknown tool" in _text(res)

                # Missing required argument: validation error from the SDK.
                res = await session.call_tool("schematic_open_project", {})
                assert res.isError and "validation error" in _text(res).lower()

                # Extra unexpected argument: FastMCP silently IGNORES unknown
                # fields (pydantic default), so the call still succeeds.
                # Recorded as a QA finding, not a pass-through guarantee.
                res = await session.call_tool("schematic_list_projects", {"bogus": 1})
                assert not res.isError
                assert _object(res)["count"] == 1

                # Empty catalog search is a normal empty result, not an error.
                res = await session.call_tool("schematic_list_catalog", {
                    "search": "zzz-no-such-part",
                })
                out = _object(res)
                assert out["total"] == 0 and out["items"] == []

                # The session still works after all rejected calls.
                state = _object(await session.call_tool(
                    "schematic_list_projects", {},
                ))
                assert state["count"] == 1
    asyncio.run(verify())



def test_mcp_surface_has_no_export_write_and_no_artifacts(tmp_path: Path):
    """MCP-QA-01: export (trusted local filesystem write) is not exposed over
    MCP, and a normal MCP session must not create the artifacts directory."""
    workspace = tmp_path / "allowed"
    imported = import_six_part(workspace, project_id=PID, idempotency_key=KEY)
    rev = imported.head.revision

    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools = await session.list_tools()
                names = {t.name for t in tools.tools}
                # 17 tools, none of them an export / write-file endpoint.
                assert len(names) == 17
                assert not any("export" in n for n in names)
                assert not any(n in names for n in (
                    "schematic_export", "schematic_export_project",
                    "schematic_export_svg", "schematic_write_view",
                ))

                # Read an existing project and render it: PNG comes back
                # inline as ImageContent, no file is written to the workspace.
                res = await session.call_tool("schematic_render_project", {
                    "project_id": PID, "revision": rev, "target_dpi": 150,
                })
                assert not res.isError, _text(res)
                assert any(isinstance(c, ImageContent) for c in res.content)

                described = _object(await session.call_tool(
                    "schematic_describe_project", {"project_id": PID},
                ))
                assert "artifacts" not in described
    asyncio.run(verify())
    # No derived artifacts directory was created by the MCP server.
    assert not (workspace / "artifacts").exists()
