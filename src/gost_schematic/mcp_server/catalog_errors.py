"""Stable MCP error mapping for agent_project application errors.

MCP tool execution errors must be actionable text with a stable machine code
prefixed for agent self-correction. ProjectError carries that code; any other
ValueError/TypeError from typed command parsing is treated as an invalid
argument so clients can retry with corrected input. Filesystem details are
never surfaced.
"""
from gost_schematic.agent_project import ProjectError


def project_error_message(exc: Exception) -> str:
    """Return a stable code-prefixed message or a generic INVALID_ARGUMENT."""
    if isinstance(exc, ProjectError):
        # exc string already starts with "CODE: message"; keep it single-prefixed.
        text = str(exc)
        if text.startswith(exc.code + ":"):
            return text
        return f"{exc.code}: {text}"
    if isinstance(exc, (ValueError, TypeError)):
        return f"INVALID_ARGUMENT: {exc}"
    return "PROJECT_READ_FAILED: mutation rejected"