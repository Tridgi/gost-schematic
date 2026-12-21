# Authoring session — copy and paste placement errors

`session.ts` throws typed `WireError` instances (see `../wires/manual-wire.ts`).
Copy/paste and placement commands use these session-level codes:

| Code | When it is raised | Document state |
| --- | --- | --- |
| `NO_SAFE_PASTE_ORIGIN` | Strict placement (`suggestPasteOrigin`, `suggestGroupPasteOrigin`) found no grid-aligned origin inside the printable margins where the pasted objects keep their conservative bounds clear of existing symbols, keep-outs and wires. | Unchanged |
| `NO_PASTE_SPACE` | Interactive placement (`suggestGroupPastePlacement`) examined shifted and lattice origins, and none passed full paste validation — for example the group is wider or taller than the printable area. | Unchanged |
| `INVALID_GROUP` | Group selection has fewer than two distinct existing instances, or a group template has fewer than two components. | Unchanged |
| `INVALID_CLIPBOARD` | Clipboard template is malformed: wrong value length, rotation or mirror flags, or missing/duplicated component keys. | Unchanged |
| `UNKNOWN_SYMBOL` | Template references a symbol definition that is missing or deprecated. | Unchanged |

Behavior notes:

- `suggestGroupPastePlacement` first searches for a clear origin, then searches a
  fallback origin whose complete insertion still passes `pasteGroup` validation;
  the returned placement carries `clear: false` so the user is told the copy was
  shifted and may need to be moved or placed on another sheet. It never returns
  an origin that fails insertion.
- `pasteGroup` is atomic: the document, revision and history change only after
  full validation. A rejected candidate does not modify the document.
- While checking a candidate, `WIRE_KEEPOUT_COLLISION` and `NET_CONFLICT` caused
  by a copied junction touching a foreign Net's wire or physical pin
  (`WireError.foreignContact === true`) mean "origin does not fit" and the
  search continues. Other validation errors (for example `COORDINATE_RANGE`)
  describe a malformed template and are propagated to the caller.
- UI messages for these failures are built in `../App.tsx`: `NO_PASTE_SPACE`
  gets a dedicated Russian explanation prefixed `PASTE_FAILED: NO_PASTE_SPACE:`
  or `DUPLICATE_FAILED: NO_PASTE_SPACE:`; other errors are shown as
  `PASTE_FAILED: <WireError>` / `DUPLICATE_FAILED: <WireError>`.
