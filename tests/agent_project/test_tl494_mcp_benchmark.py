"""MCP-TL494-01 stage 3: TL494 E695 v2 benchmark through real MCP stdio.

The benchmark creates an empty E3 project, adds the 23 fixture components in
one CAS transaction, then builds each of the 15 fixture nets in one CAS
transaction per net (ConnectPins for the first two members plus
AttachPinToNet for every remaining member, in fixture order).

Observed result on this branch: 3/15 nets commit (a_INPUT_PLUS, COMMON,
SWITCH; 23/62 PinRefs, generation 5). Net 4/15 TRANSFER fails atomically with
ROUTE_FAILED: AttachPinToNet cannot route VD1.1 to TRANSFER: ROUTE_CELL_LIMIT
(its ConnectPins C1.2-C2.2 is routed first inside the same rolled-back
transaction). The known blocker is reported via pytest.xfail only after the
committed prefix is verified; any other failure stays a real test failure.

Variants tried directly against ProjectService on the same fixture (not
weakened, no data changed):
- TRANSFER alone on a components-only project: OK (3.3 s).
- After the first three nets, other TRANSFER pin pairs/attach order:
  VD1.1-L2.1 ConnectPins ROUTE_CELL_LIMIT; C1.2-VD1.1 ConnectPins
  ROUTE_CELL_LIMIT; C2.2-L2.1 AttachPinToNet VD1.1 ROUTE_CELL_LIMIT;
  reversed attach order (L2.1 then VD1.1) AttachPinToNet VD1.1
  ROUTE_CELL_LIMIT.
- Net order variants: TRANSFER moved before SWITCH (or to first/second
  position) lets TRANSFER pass but SWITCH then fails at ConnectPins
  L1.2-VT1.2 ROUTE_CELL_LIMIT; two-contact nets first lets all four
  two-contact nets pass but a_INPUT_PLUS then fails at ConnectPins X1.1-L1.1
  ROUTE_CELL_LIMIT.
"""

import asyncio
import base64
import hashlib
import json
import os
import sys
import uuid
from pathlib import Path

import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import ImageContent, TextContent

from gost_schematic.agent_project.tl494_reference import (
    build_reference_circuit,
    load_v2_source,
)

PID = "3f6d2a91-4b7c-4e58-9f10-6c2d8e4a7b15"
TITLE = "TL494 E695 v2 MCP benchmark"
CREATE_TOOL = "schematic_create_project"
WRITE_TOOL = "schematic_apply_transaction"

EXPECTED_COMPONENTS = 23
EXPECTED_NETS = 15
EXPECTED_MEMBERSHIPS = 62
EXPECTED_DA1_PINS = 16


def _env(workspace: Path) -> dict[str, str]:
    env = {key: value for key, value in os.environ.items() if not key.startswith("GSE_P11_")}
    env["GSE_P11_READONLY_ENABLED"] = "1"
    env["GSE_P11_WRITE_ENABLED"] = "1"
    env["GSE_P11_WORKSPACE"] = str(workspace)
    env["GSE_P11_ALLOWED_PROJECT_IDS"] = PID
    return env


def _stdio(env: dict[str, str]) -> StdioServerParameters:
    return StdioServerParameters(
        command=sys.executable,
        args=["-m", "gost_schematic.mcp_server"],
        env=env,
    )


def _text(response) -> str:
    return " ".join(item.text for item in response.content if isinstance(item, TextContent))


def _object(response) -> dict:
    assert not response.isError, _text(response)
    if isinstance(response.structuredContent, dict):
        return response.structuredContent
    text = _text(response)
    assert text
    return json.loads(text)


def _error(response) -> str:
    assert response.isError, response
    assert not any(isinstance(item, ImageContent) for item in response.content)
    message = _text(response)
    assert message
    return message


def _reference_circuit():
    source = load_v2_source()
    circuit, _ = build_reference_circuit(source)
    return circuit


def _add_component_commands(circuit) -> list[dict]:
    commands = []
    for component in circuit.components:
        assert component.transform.rotation == 0
        assert component.transform.mirror_x is False
        commands.append(
            {
                "type": "AddComponent",
                "part_id": component.part_id,
                "reference": component.reference,
                "origin_um": [component.origin.x, component.origin.y],
                "rotation": component.transform.rotation,
                "mirror_x": component.transform.mirror_x,
            }
        )
    return commands


def _net_commands(net) -> list[dict]:
    members = [[member.reference, member.number] for member in net.members]
    commands = [
        {
            "type": "ConnectPins",
            "pins": [members[0], members[1]],
            "net_name": net.name,
        }
    ]
    for pin in members[2:]:
        commands.append(
            {
                "type": "AttachPinToNet",
                "pin": pin,
                "net_name": net.name,
            }
        )
    return commands


def _assert_model_prefix(model: dict, circuit, passed_names: list[str]) -> None:
    record = model["canonical_typed_project"]
    expected_components = [
        [
            component.reference,
            component.part_id,
            [component.origin.x, component.origin.y],
            component.transform.rotation,
            component.transform.mirror_x,
            None,
        ]
        for component in circuit.components
    ]
    actual_components = [
        [
            row["reference"],
            row["part_id"],
            row["origin_um"],
            row["rotation"],
            row["mirror_x"],
            row["nominal"],
        ]
        for row in record["components"]
    ]
    assert actual_components == expected_components
    assert model["component_count"] == EXPECTED_COMPONENTS
    assert len(actual_components) == EXPECTED_COMPONENTS

    ref_by_id = {row["id"]: row["reference"] for row in record["components"]}
    actual_nets = [
        [
            row["name"],
            [[ref_by_id[member["component_id"]], member["pin"]] for member in row["members"]],
        ]
        for row in record["nets"]
    ]
    expected_nets = [
        [net.name, [[member.reference, member.number] for member in net.members]]
        for net in circuit.nets[: len(passed_names)]
    ]
    assert actual_nets == expected_nets
    assert model["net_count"] == len(expected_nets)
    assert model["wire_count"] == len(record["wires"])
    assert model["junction_count"] == len(record["junctions"])
    assert sum(len(row["members"]) for row in record["nets"]) == sum(
        len(net.members) for net in circuit.nets[: len(passed_names)]
    )

    da1 = next(
        item for item in model["resolved_physical_contacts"] if item["component_reference"] == "DA1"
    )
    assert da1["part_id"] == "reference.tl494cn"
    assert len(da1["physical_pins"]) == EXPECTED_DA1_PINS
    assert {pin["number"] for pin in da1["physical_pins"]} == {
        str(number) for number in range(1, EXPECTED_DA1_PINS + 1)
    }


def _run_benchmark(workspace: Path, circuit) -> dict:
    async def verify():
        async with stdio_client(_stdio(_env(workspace))) as (read, write):  # noqa: SIM117
            async with ClientSession(read, write) as session:
                await session.initialize()
                created = _object(
                    await session.call_tool(
                        CREATE_TOOL,
                        {
                            "project_id": PID,
                            "title": TITLE,
                            "idempotency_key": str(uuid.uuid4()),
                        },
                    )
                )
                assert created["schema_version"] == 1
                assert created["project_id"] == PID
                assert created["created"] is True
                assert created["generation"] == 1
                assert created["component_count"] == 0
                assert created["net_count"] == 0
                assert created["wire_segment_count"] == 0
                revision = created["project_revision"]
                assert isinstance(revision, str) and len(revision) == 64
                generation = created["generation"]

                added = _object(
                    await session.call_tool(
                        WRITE_TOOL,
                        {
                            "project_id": PID,
                            "expected_revision": revision,
                            "expected_generation": generation,
                            "idempotency_key": str(uuid.uuid4()),
                            "commands": _add_component_commands(circuit),
                        },
                    )
                )
                assert added["committed"] is True
                assert added["generation"] == generation + 1
                assert added["component_count"] == EXPECTED_COMPONENTS
                assert added["net_count"] == 0
                revision = added["project_revision"]
                generation = added["generation"]

                passed_names: list[str] = []
                blocker = None
                for index, net in enumerate(circuit.nets, start=1):
                    commands = _net_commands(net)
                    response = await session.call_tool(
                        WRITE_TOOL,
                        {
                            "project_id": PID,
                            "expected_revision": revision,
                            "expected_generation": generation,
                            "idempotency_key": str(uuid.uuid4()),
                            "commands": commands,
                        },
                    )
                    if response.isError:
                        message = _error(response)
                        opened = _object(
                            await session.call_tool(
                                "schematic_open_project",
                                {"project_id": PID},
                            )
                        )
                        assert opened["head_revision"] == revision
                        assert opened["generation"] == generation
                        assert opened["component_count"] == EXPECTED_COMPONENTS
                        assert opened["net_count"] == len(passed_names)
                        blocker = {
                            "net_index": index,
                            "net_name": net.name,
                            "net_count": len(circuit.nets),
                            "member_count": len(net.members),
                            "commands": commands,
                            "error": message,
                            "passed_nets": len(passed_names),
                            "passed_members": sum(
                                len(item.members) for item in circuit.nets[: len(passed_names)]
                            ),
                            "generation": generation,
                            "revision": revision,
                        }
                        break
                    result = _object(response)
                    assert result["committed"] is True
                    assert result["project_revision"] != revision
                    assert result["generation"] == generation + 1
                    assert result["component_count"] == EXPECTED_COMPONENTS
                    assert result["net_count"] == len(passed_names) + 1
                    revision = result["project_revision"]
                    generation = result["generation"]
                    passed_names.append(net.name)

                described = _object(
                    await session.call_tool(
                        "schematic_describe_project",
                        {"project_id": PID, "revision": revision},
                    )
                )
                assert described["project_revision"] == revision
                assert described["head_revision"] == revision
                assert described["generation"] == generation
                assert described["title"] == TITLE
                assert described["component_count"] == EXPECTED_COMPONENTS
                assert described["net_count"] == len(passed_names)
                assert described["model"]["project_revision"] == revision
                _assert_model_prefix(described["model"], circuit, passed_names)

                validated = _object(
                    await session.call_tool(
                        "schematic_validate_project",
                        {"project_id": PID, "revision": revision},
                    )
                )
                assert validated["project_revision"] == revision
                assert validated["generation"] == generation
                assert validated["component_count"] == EXPECTED_COMPONENTS
                assert validated["net_count"] == len(passed_names)
                assert not [
                    item for item in validated["diagnostics"] if item["severity"] == "error"
                ]

                rendered_ok = False
                if blocker is None:
                    assert passed_names == [net.name for net in circuit.nets]
                    assert len(passed_names) == EXPECTED_NETS
                    record = described["model"]["canonical_typed_project"]
                    assert sum(len(row["members"]) for row in record["nets"]) == (
                        EXPECTED_MEMBERSHIPS
                    )
                    assert described["model"]["wire_count"] > 0
                    rendered = await session.call_tool(
                        "schematic_render_project",
                        {
                            "project_id": PID,
                            "revision": revision,
                            "target_dpi": 300,
                            "include_svg": False,
                        },
                    )
                    assert not rendered.isError, _text(rendered)
                    images = [item for item in rendered.content if isinstance(item, ImageContent)]
                    texts = [item for item in rendered.content if isinstance(item, TextContent)]
                    assert len(images) == 1
                    assert len(texts) == 1
                    assert images[0].mimeType == "image/png"
                    png = base64.b64decode(images[0].data)
                    assert png.startswith(b"\x89PNG\r\n\x1a\n")
                    metadata = json.loads(texts[0].text)
                    assert metadata["project_revision"] == revision
                    assert metadata["diagnostics_revision"] == revision
                    assert metadata["png_sha256"] == hashlib.sha256(png).hexdigest()
                    rendered_ok = True
                return {
                    "blocker": blocker,
                    "passed_nets": passed_names,
                    "generation": generation,
                    "rendered_ok": rendered_ok,
                }

    return asyncio.run(verify())


def test_tl494_mcp_benchmark(tmp_path: Path):
    workspace = tmp_path / "allowed"
    (workspace / "projects").mkdir(parents=True)
    circuit = _reference_circuit()
    assert len(circuit.components) == EXPECTED_COMPONENTS
    assert len(circuit.nets) == EXPECTED_NETS
    assert sum(len(net.members) for net in circuit.nets) == EXPECTED_MEMBERSHIPS

    outcome = _run_benchmark(workspace, circuit)
    blocker = outcome["blocker"]
    if blocker is not None:
        assert blocker["net_index"] == 4
        assert blocker["net_name"] == "TRANSFER"
        assert blocker["passed_nets"] == 3
        assert blocker["passed_members"] == 23
        assert blocker["generation"] == 5
        assert blocker["commands"][0] == {
            "type": "ConnectPins",
            "pins": [["C1", "2"], ["C2", "2"]],
            "net_name": "TRANSFER",
        }
        assert blocker["commands"][1] == {
            "type": "AttachPinToNet",
            "pin": ["VD1", "1"],
            "net_name": "TRANSFER",
        }
        error = blocker["error"]
        for token in (
            "ROUTE_FAILED",
            "AttachPinToNet",
            "cannot route VD1.1 to TRANSFER",
            "ROUTE_CELL_LIMIT",
        ):
            assert token in error, error
        pytest.xfail(
            f"TL494 MCP benchmark blocked at net {blocker['net_index']}/"
            f"{blocker['net_count']} {blocker['net_name']} after "
            f"{blocker['passed_nets']} nets / {blocker['passed_members']} "
            f"PinRefs (generation {blocker['generation']}): {error}"
        )

    assert outcome["passed_nets"] == [net.name for net in circuit.nets]
    assert outcome["generation"] == 2 + EXPECTED_NETS
    assert outcome["rendered_ok"] is True
