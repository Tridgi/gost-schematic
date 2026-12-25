"""P0 transactional MCP tool backed by typed ProjectService.apply_transaction.

Write capability is gated behind an explicit GSE_P11_WRITE_ENABLED flag and
the same project UUID allowlist as reads. The tool accepts only typed mutation
command envelopes (AddComponent/MoveComponent/ConnectPins/DisconnectPins/
RouteTwoPins/AttachPinToNet),
performs CAS on revision+generation, guarantees idempotency and returns the
new immutable revision; it never accepts raw JSON patches or filesystem paths.
"""
from typing import Any

from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations

from gost_schematic.agent_project.commands import command_from_dict
from gost_schematic.agent_project.read_access import WriteProjectAccess

from .catalog_errors import project_error_message


def register_write_tools(mcp: FastMCP, annotations: ToolAnnotations | None = None) -> None:
    """Register the transactional ProjectService write tool (default DENY)."""

    @mcp.tool(
        name="schematic_apply_transaction",
        annotations=annotations or ToolAnnotations(
            readOnlyHint=False, destructiveHint=True,
            idempotentHint=False, openWorldHint=False,
        ),
    )
    def schematic_apply_transaction(
        project_id: str,
        expected_revision: str,
        expected_generation: int,
        idempotency_key: str,
        commands: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Atomically apply typed mutation commands to a persisted E3 project.

        CAS on revision+generation; idempotent by key; full model validation
        before commit; returns the new HEAD (revision+generation). Commands:
        AddComponent, MoveComponent, ConnectPins, DisconnectPins,
        RouteTwoPins, AttachPinToNet.
        """
        def work() -> dict[str, Any]:
            from gost_schematic.agent_project import ProjectError

            scope = WriteProjectAccess.from_environment()
            scope.require(project_id)
            if not isinstance(commands, list) or not commands:
                raise ProjectError("INVALID_ARGUMENT", "commands must be a non-empty list")
            typed = [command_from_dict(item) for item in commands]
            snapshot = scope.service.apply_transaction(
                project_id, expected_revision, expected_generation,
                idempotency_key, typed,
            )
            return {
                "schema_version": 1,
                "project_id": project_id,
                "project_revision": snapshot.head.revision,
                "generation": snapshot.head.generation,
                "component_count": len(snapshot.project.circuit.components),
                "net_count": len(snapshot.project.circuit.nets),
                "wire_segment_count": len(snapshot.project.graph.segments),
                "committed": True,
            }
        try:
            return work()
        except Exception as exc:
            message = project_error_message(exc)
            raise ValueError(message) from exc