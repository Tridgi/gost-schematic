# AI Integration: authentic SVG → PNG feedback over MCP (Issue #65)

**Status:** the MCP server exposes **18 tools**: 7 read-only vision tools over
the fixed `six-part` specimen (including `schematic_visual_loop_metrics`), 5
saved-project read tools (P1.1, default-deny), 4 installed-catalog read tools
(P1.2), and 2 opt-in write tools (`schematic_apply_transaction` and
`schematic_create_project`, enabled only by host env `GSE_P11_WRITE_ENABLED=1`
plus the project allowlist).
This is not a general free-form project editor. The known project is `six-part`
(R1, R2, C1, C2, C3, L1). The live review specimen has C3 origin
`(100000, 80000)` µm, **16** authored wire segments, 5 Circuit nets and 3
explicitly marked junctions.

## Install and launch (verified Windows 11 checkout)

Run from the repository checkout, not an unrelated working directory:

```powershell
cd C:\Users\User\Documents\gost-schematic
uv venv --python 3.13 .venv
uv pip install --python .venv\Scripts\python.exe -e ".[mcp,dev]"
.\.venv\Scripts\python.exe -m gost_schematic.mcp_server
```

The final command is a long-lived **stdio** server; it prints no interactive
prompt and reserves stdout for MCP frames. Do not use unauthenticated HTTP.
`mcp>=1.17,<2` supplies the Python SDK; `resvg_py>=0.5,<1` supplies a
Windows-compatible raster backend that needs no Cairo DLL. Optional installed
CairoSVG is a fallback. The first working implementation was smoke-tested with
`mcp 1.30.0`, `resvg_py 0.5.0`, Python 3.13.

## Verified Codex CLI config.toml (Windows 11, local checkout)

The paths below were checked on the connected Windows 11 machine. The current
checkout with this feature (including PR #73) is
`C:\\Users\\User\\Documents\\gost-schematic` (branch `r75/dot-installer-fit`):

```toml
[mcp_servers.gost_schematic_vision]
command = "C:\\Users\\User\\Documents\\gost-schematic\\.venv\\Scripts\\python.exe"
args = ["-m", "gost_schematic.mcp_server"]
cwd = "C:\\Users\\User\\Documents\\gost-schematic"
startup_timeout_sec = 20

[mcp_servers.gost_schematic_vision.env]
GSE_MCP_WORKSPACE = "C:\\Users\\User\\Documents\\gost-schematic"
```

The working directory makes the fixed `examples.review_end_to_end_circuit`
module available, and `GSE_MCP_WORKSPACE` identifies the server-authorized
artifact directory. Tool callers **cannot** supply file paths. Generated
review artifacts are written only to `artifacts/ai-mcp/view-<hash>.{png,svg}`
inside that workspace. Set this directory to the trusted checkout and protect
it from untrusted modifications. There is no separate network listener.

Full environment set (all are host/operator controlled, never MCP arguments):

| Variable | Effect |
| --- | --- |
| `GSE_MCP_WORKSPACE` | Workspace for the fixed-specimen vision tools (defaults to process cwd); artifact root for `artifacts/ai-mcp/`. |
| `GSE_P11_READONLY_ENABLED` | `=1` enables the 5 saved-project read tools; default DENY. |
| `GSE_P11_WRITE_ENABLED` | `=1` enables `schematic_apply_transaction` and `schematic_create_project`; default DENY. |
| `GSE_P11_WORKSPACE` | Absolute path to an existing trusted workspace containing a pre-existing `projects/` directory (saved-project read and write). |
| `GSE_P11_ALLOWED_PROJECT_IDS` | Comma-delimited canonical UUID allowlist, at most 32 entries (saved-project read and write). |

The 4 catalog tools require no variables (they read only the installed package
catalog, never user files) and need no allowlist. Saved-project reads fail
closed with `PROJECT_ACCESS_DENIED` unless `GSE_P11_READONLY_ENABLED=1`,
`GSE_P11_WORKSPACE` and `GSE_P11_ALLOWED_PROJECT_IDS` are all set; writes
require `GSE_P11_WRITE_ENABLED=1` plus that same workspace and allowlist.

After configuring, run `codex mcp list`, then open Codex and use `/mcp`
to confirm discovery. Codex's image display behavior can vary by surface;
the same tool response includes the exact local PNG/SVG artifact locations as
fallback. A *real MCP SDK stdio client* is exercised in
`tests/agent_api/test_mcp_stdio.py`; it asserts an actual `ImageContent`,
not a path/base64 string masquerading as a screenshot.

## Real Codex CLI result (verified)

The real Codex CLI 0.169.0 on the connected Windows 11 machine discovered
our server, completed an agent tool cycle, received 12 native image/png blocks
and requested subsequent component zooms. That smoke ran when the server
exposed six vision tools; the current surface is 18 tools (below). Read-only
MCP ToolAnnotations are required for unattended CLI exec to allow inspection
without sandbox bypass. See [full Codex proof](codex-cli-smoke.md) and
[C3 symbol/source evidence](pr73-c3-evidence.md).

## Tools and response contract

All 16 read-only tools carry `ToolAnnotations(readOnlyHint=True,
destructiveHint=False, idempotentHint=True, openWorldHint=False)`.
`schematic_apply_transaction` is annotated `readOnlyHint=False,
destructiveHint=True, idempotentHint=False, openWorldHint=False`;
`schematic_create_project` is annotated `readOnlyHint=False,
destructiveHint=False, idempotentHint=True, openWorldHint=False`.

### Vision tools over the fixed `six-part` specimen (7)

| Tool | Input | Output |
| --- | --- | --- |
| `schematic_render_overview` | `project_ref` (`six-part`), `mode` `clean\|diagnostic`, `max_px` 64–4096 | ImageContent PNG + TextContent metadata |
| `schematic_inspect_region` | `project_ref`, selector by reference, physical pin, net or `bbox_mm`, `padding_mm`, `target_dpi` 72–600, `mode` | ImageContent PNG + TextContent metadata |
| `schematic_inspect_component` | `project_ref`, `reference` (e.g. C3), `padding_mm`, `target_dpi`, `mode` | ImageContent PNG + TextContent metadata |
| `schematic_inspect_connection` | `project_ref`, `a`/`b` physical PinRefs of the same declared net, `padding_mm`, `target_dpi`, `mode` | ImageContent PNG + TextContent metadata |
| `schematic_get_diagnostics` | `project_ref`, `check` `erc\|geometry\|labels\|all` | model-driven JSON diagnostics |
| `schematic_list_views` | `project_ref` | available view types and SHA revisions (JSON) |
| `schematic_visual_loop_metrics` | `project_ref`, `max_iterations` (default 8, 1–32), `mode`, `max_px`, optional `components` list | JSON visual-loop budget and per-view metrics; renders overview and optional crops internally, returns no image |

### Saved-project read tools (P1.1, default-denied, 5)

Require `GSE_P11_READONLY_ENABLED=1`, `GSE_P11_WORKSPACE` and
`GSE_P11_ALLOWED_PROJECT_IDS` (see environment table above).

| Tool | Input | Output |
| --- | --- | --- |
| `schematic_list_projects` | none | JSON of already-saved allowed project UUIDs (max 32); no workspace scan |
| `schematic_open_project` | `project_id`, optional `revision` | verified HEAD/revision, counts, generation (JSON) |
| `schematic_describe_project` | `project_id`, optional `revision` | full canonical E3 model, physical pins/world-µm positions, net/wire/junction geometry, catalog locks (JSON, bounded at 700 KB) |
| `schematic_validate_project` | `project_id`, optional `revision` | independent Circuit and ExternalWireGraph diagnostics (JSON) |
| `schematic_render_project` | `project_id`, `revision` (required), `mode`, optional `reference`, `target_dpi`, `include_svg` | ImageContent PNG + TextContent metadata; optional third TextContent with source SVG |

### Installed-catalog read tools (P1.2, no env/allowlist, 4)

Read only the installed package catalog; every item reports DRAFT status
verbatim.

| Tool | Input | Output |
| --- | --- | --- |
| `schematic_list_catalog` | optional `category`, `search`, `cursor`, `limit` 1–50 | JSON page of installed parts with DRAFT approval status |
| `schematic_describe_part` | `part_id` | JSON PartDefinition, related symbol, provenance, catalog lock, DRAFT warnings |
| `schematic_get_pinout` | `part_id`, `include_graphic` | JSON physical pins with type/polarity/function and graphic anchors |
| `schematic_preview_symbol` | `part_id`, `rotation` 0/90/180/270, `mirror_x`, `max_px` 64–1024 | ImageContent PNG + TextContent metadata |

### Transactional and project-creation write tools (opt-in, 2)

| Tool | Input | Output |
| --- | --- | --- |
| `schematic_apply_transaction` | `project_id`, `expected_revision`, `expected_generation`, `idempotency_key` (canonical UUID), non-empty `commands` list of typed commands (`AddComponent`, `MoveComponent`, `ConnectPins`, `DisconnectPins`, `RouteTwoPins`, `AttachPinToNet`) | JSON committed result: new `project_revision`, `generation`, component/net/wire counts, `committed: true` |
| `schematic_create_project` | `project_id` (allowlisted canonical UUID), `title`, `idempotency_key` (canonical UUID) | JSON created result: `project_revision`, `generation: 1`, zero component/net/wire counts, `created: true` |

Both tools are registered unconditionally but every call goes through
`WriteProjectAccess.from_environment()`: without `GSE_P11_WRITE_ENABLED=1`
(plus the workspace and allowlist) they fail closed with
`PROJECT_ACCESS_DENIED`. `schematic_create_project` creates an empty
`Circuit`/`ExternalWireGraph` project for an allowlisted UUID; replaying the
same `idempotency_key` returns the same HEAD, while a different key for an
existing project returns `PROJECT_ALREADY_EXISTS`. No raw JSON patch or
filesystem path is accepted.

The **six image-returning tools** (`schematic_render_overview`,
`schematic_inspect_region`, `schematic_inspect_component`,
`schematic_inspect_connection`, `schematic_render_project` and
`schematic_preview_symbol`) each return an
`ImageContent(type="image", mimeType="image/png", data=<base64 PNG bytes>)`
plus a `TextContent` with compact JSON. Vision views carry
`project_revision`, `view_id`, `geometry_sha256`, `catalog_sha256`, `bbox_mm`,
`pixels`, `effective_dpi`, rasterizer, provenance and warnings;
`schematic_render_project` adds `png_sha256`, `diagnostics_revision` and, when
`include_svg=true`, a second `TextContent` with the source SVG;
`schematic_preview_symbol` returns part/symbol identity, rotation, pixels and
DRAFT warnings. `schematic_visual_loop_metrics` returns JSON only.

Example inputs:

```json
{"project_ref":"six-part","selector":{"reference":"C3"},"padding_mm":4,"target_dpi":500,"mode":"diagnostic"}
```

```json
{"project_ref":"six-part","selector":{"bbox_mm":[65,35,75,45]},"target_dpi":500}
```

```json
{"project_ref":"six-part","a":{"component":"R1","number":"2"},"b":{"component":"C3","number":"1"}}
```

To test an intentional short, use the fixed negative scenario
`six-part:short_at_unmarked_crossing` and
`schematic_get_diagnostics(check="geometry")`. The error
`WIRE_NET_SHORT` must come from `validate_external_wires`, not image
classification. Raw SVG is never treated as netlist authority.

## Rendering and safety

- SVG starts at `render_sheet_svg` with genuine transformed symbol
  primitives and original authored `ExternalWireGraph` segments.
- Exactly specified millimetre viewBox is applied **before** rasterization;
  there is no pixel-space crop of a thumbnail. `resvg_py` 0.5 requires
  pixel-valued width/height in its *temporary raster source*; the saved
  canonical SVG retains millimetre width/height and the same metric viewBox.
- Bounds are integer-micrometre-aligned. Padding is 2–10 mm; image dimensions
  are capped at 4096 per side and 12 million pixels, PNG response 8 MB.
  Refdes, pin, net, and bbox input validation fail closed with stable error codes.
- The current specimen refdes are `sans-serif`; **OpenGost Type A font
  provenance is not established**. The service reports this fact explicitly.
  This is geometry review, not a normative ГОСТ approval or a font conformity test.
- The labels diagnostic is explicitly *unimplemented*, rather than a fabricated
  pass. Certain clearance/label design checks remain outside the MVP.
- The read-only tools accept no arbitrary filename, Python expression, command
  or user-supplied SVG. Project mutation exists only through the opt-in
  `schematic_apply_transaction` typed-command envelope described below; there
  is no raw JSON patch, no user-selected path, no MCP export/write-file
  endpoint (trusted `ProjectService.export_project_view` stays local-CLI only)
  and no network transport.

## Reproduce PR artifacts and tests

```powershell
python -m examples.review_ai_mcp_vision
python -m pytest tests/agent_api -q
python -m pytest -q
ruff check .
python scripts/audit_symbol_catalog.py
python -m build --wheel
python scripts/verify_wheel_payload.py dist
```

The proof files in `docs/assets/ai-mcp` are from the live renderer:
`six-part-overview.png`, `c3-at-80mm.png`, and
`unmarked-wire-crossing.png`. Each has canonical cropped SVG and JSON
metadata. `diagnostics.json` is authoritative model output.

## Transactional write boundary (implemented, host opt-in)

`ProjectService.apply_transaction` and the MCP tool
`schematic_apply_transaction` are implemented. The tool is visible in tool
discovery but denies every call unless the host operator sets
`GSE_P11_WRITE_ENABLED=1` together with `GSE_P11_WORKSPACE` (existing
`projects/` directory) and `GSE_P11_ALLOWED_PROJECT_IDS`.

- **Typed commands only:** `AddComponent`, `MoveComponent`, `ConnectPins`,
  `DisconnectPins`, `RouteTwoPins`. Each envelope accepts exactly its declared
  field set; unknown fields, missing fields or unknown command types fail
  closed (`INVALID_COMMAND` / `INVALID_ARGUMENT`). No raw JSON patch, Python
  execution or user-selected path is accepted.
- **CAS:** the caller presents `expected_revision` and `expected_generation`
  read from HEAD. A stale revision or generation returns `CONFLICT` and leaves
  bytes unchanged. `MoveComponent` re-routes attached two-contact or branching
  nets through the sheet adapter and fails closed (`WIRE_MOVE_BLOCKED`) when
  it cannot do so safely; `RouteTwoPins` re-routes an existing two-contact net
  or returns `ROUTE_FAILED`. No silent routing or junction authoring.
- **Idempotency:** `idempotency_key` must be a canonical UUID. Replaying the
  same key against the same parent returns the committed HEAD without a
  second write; same key with different data returns `IDEMPOTENCY_CONFLICT`.
- **Validation and atomicity:** commands apply to an in-memory copy; the
  whole model (Circuit and ExternalWireGraph) is revalidated before commit.
  Any error (including ERC errors → `VALIDATION_REJECTED`) rolls back with no
  HEAD change. A successful call publishes a new immutable revision and
  increments `generation`.
- **Not exposed:** export/write-file MCP tools, arbitrary file paths, raw
  patches. Editable UI/editor workflows remain separate; this is a bounded
  typed transaction API, not free-form project editing.

Acceptance tests: `tests/agent_project/test_mcp_write_stdio.py`,
`test_mcp_create_project.py`, `test_transactions_tx01.py`,
`test_mcp_conflict_agents.py` and `test_mcp_qa_e2e.py`.
