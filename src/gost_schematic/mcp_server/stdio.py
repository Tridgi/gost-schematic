"""Bridge modern stdio discovery and SEP-2640 to the initialization-based MCP 1.x SDK."""

from importlib.metadata import version

import anyio
from mcp import types
from mcp.server.fastmcp import FastMCP
from mcp.server.stdio import stdio_server
from mcp.shared.message import SessionMessage
from pydantic import ValidationError

from . import skills

PROTOCOL = "2026-07-28"
PREFIX = "io.modelcontextprotocol/"
CACHE = {"ttlMs": 300_000, "cacheScope": "public"}
SDK_METHODS = {
    "tools/list": types.ListToolsRequest,
    "tools/call": types.CallToolRequest,
    "resources/list": types.ListResourcesRequest,
    "resources/templates/list": types.ListResourceTemplatesRequest,
    "resources/read": types.ReadResourceRequest,
    "ping": types.PingRequest,
}


async def _reply(app: FastMCP, request: types.JSONRPCRequest):
    def error(code, message, data=None):
        return types.JSONRPCError(
            jsonrpc="2.0", id=request.id, error=types.ErrorData(code=code, message=message, data=data)
        )

    params = request.params or {}
    meta = params.get("_meta")
    if not isinstance(meta, dict) or not isinstance(meta.get(PREFIX + "clientCapabilities"), dict):
        return error(-32602, "Missing or invalid client capabilities")
    requested = meta.get(PREFIX + "protocolVersion")
    if not isinstance(requested, str):
        return error(-32602, "Missing or invalid protocol version")
    if requested != PROTOCOL:
        return error(-32022, "Unsupported protocol version",
                     {"requested": requested, "supported": [PROTOCOL]})

    method = request.method
    if method in ("skills/get", "resources/read") and params.get("uri") != skills.URI:
        return error(-32602, "Unknown skill or resource")
    if method.endswith("/list") and "cursor" in params:
        return error(-32602, "Unknown cursor")

    result = {"resultType": "complete"}
    if method not in ("tools/call", "ping"):
        result.update(CACHE)
    if method == "server/discover":
        result.update(
            supportedVersions=[PROTOCOL],
            capabilities={"resources": {}, "tools": {}, "extensions": {PREFIX + "skills": {}}},
            instructions=app.instructions,
            _meta={PREFIX + "serverInfo": {"name": app.name, "version": version("gost-schematic")}},
        )
    elif method == "skills/list":
        result["skills"] = [skills.ENTRY]
    elif method == "skills/get":
        result["skill"] = skills.ENTRY
    elif method in SDK_METHODS:
        # Keep the same FastMCP validation, read-only tools and serialization in both eras.
        model = SDK_METHODS[method]
        try:
            parsed = model.model_validate(request.model_dump(by_alias=True))
        except ValidationError:
            return error(-32602, "Invalid params")
        response = await app._mcp_server.request_handlers[model](parsed)
        result.update(response.model_dump(mode="json", by_alias=True, exclude_none=True))
    else:
        return error(-32601, "Method not found")
    return types.JSONRPCResponse(jsonrpc="2.0", id=request.id, result=result)


async def serve(app: FastMCP) -> None:
    """Route initialization-based clients through the unchanged FastMCP session."""
    async with stdio_server() as (incoming, outgoing), anyio.create_task_group() as tasks:
        sender, receiver = anyio.create_memory_object_stream(0)
        sdk = app._mcp_server
        tasks.start_soon(sdk.run, receiver, outgoing, sdk.create_initialization_options())
        legacy = False
        async with sender:
            async for frame in incoming:
                request = None if isinstance(frame, Exception) else frame.message.root
                if isinstance(request, types.JSONRPCRequest) and request.method == "initialize":
                    legacy = True
                if legacy or not isinstance(request, types.JSONRPCRequest):
                    await sender.send(frame)
                    continue
                try:
                    reply = await _reply(app, request)
                except Exception:  # noqa: BLE001 - never disclose server internals over RPC
                    reply = types.JSONRPCError(
                        jsonrpc="2.0", id=request.id,
                        error=types.ErrorData(code=-32603, message="Internal error"),
                    )
                await outgoing.send(SessionMessage(types.JSONRPCMessage(reply)))
