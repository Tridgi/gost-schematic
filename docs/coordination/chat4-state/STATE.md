# STATE — «Схематик» (gost-schematic)

Обновлено: 2026-12-25 (ветка `r75/dot-installer-fit`, HEAD `7c6ee877`)

## Новые инструкции (VISION, 16 MD, 2026-12-21, origin @ 09a07063)

- Ветка инструкций обновлена: `origin/docs/deepseek-goal-20261221` `8b88ff79..09a07063`; прочитаны все 16 MD (VISION, GOAL, 01–14).
- **VISION.md:** исходная цель — AI-first инженерная САПР с полноценным MCP-сервером для Codex и других внешних агентов; GUI и MCP используют одну электрическую модель и единое ядро; приоритет — сквозное проектирование агентом, визуальная самопроверка, нормативность, редактируемый результат в Windows; Computer Use проверяет GUI, но не заменяет MCP. **MCP — основное направление после инвентаризации, не факультатив.**
- 08-MCP-V2: проверить актуальную спецификацию (https://modelcontextprotocol.io/specification), не утверждать «v2» как номер; negotiation, capabilities, transports, lifecycle, tools/list|call, schemas, ошибки, отмена, progress, Tasks если доступны; инвентаризировать существующий сервер, не создавать дубликат; для каждого инструмента JSON Schema/единицы/ID/предусловия/результат/ошибки/side effects/тест; ImageContent где нужно; malformed inputs, неизвестные ID, лимиты, авторизация, изоляция проектов, отсутствие утечек.
- 09-AGENT-SDK: совместимость с Codex/Claude Code/DeepSeek-Мультитул (версия, транспорт, подключение, discovery, вызов, изображения, ограничения, реальный результат); минимальный воспроизводимый пример: подключить сервер → проект → УГО → компоненты → соединение → проверка → рендер → сохранить → открыть в GUI; не подменять клиент прямым вызовом Python; локальный безопасный режим по умолчанию.
- 10-PARALLEL-EXECUTION: параллельные вызовы клиента ≠ задачи протокола ≠ оркестрация субагентов; Tasks и fallback синхронного вызова; записи — revision/optimistic concurrency; атомарность, idempotency, конфликт двух агентов, отмена, timeout, повтор после обрыва, отсутствие частичных изменений; план изменений с base revision и проверяемым merge; конфликт не затирать молча.
- 11-AUTO-DESIGN: вход — описание/утверждённая netlist/эталонная схема; не выдумывать соединения; логический граф отделён от геометрии; план: УГО+pin mapping → компоненты → nets → компоновка → ортогональная трассировка → ERC/DRC → рендер → корректировка → сохранение; ручные ограничения приоритетны; не менять netlist ради красоты; детерминизм, препятствия, плотные схемы.
- 12-VISION-LOOP: рендер через MCP — настоящий ImageContent (data, mimeType), не путь/base64 в тексте; проверять, что реальный клиент видит изображение; обзор листа и детальные фрагменты (координаты/масштаб/ревизия); цикл «найди дефект → проверь граф инструментами → исправь малым патчем → пере-рендер» с лимитом итераций и метриками; не ставить PASS по субъективной картинке.
- 13-TL494-BENCHMARK: найти оригинальный fixture TL494CN и историю испытаний, зафиксировать SHA и эталонный граф; внешний агент через MCP воспроизводит схему, сверяет выводы/nets, компоновка, трассировка, ERC/DRC, визуальный цикл, экспорт SVG/PNG, сохранение; открыть в Windows, изменить, сохранить, повторно прочитать через MCP; если эталон отсутствует — BLOCKED и запрос источника.
- 14-MCP-QA: независимая матрица по каждому инструменту (happy/negative), concurrency, revision conflicts, cancellation, progress/tasks, reconnect, persistence, ImageContent, export, GUI roundtrip; реальные клиенты Codex и другие; сквозной тест «агент создал схему только MCP → человек открыл/отредактировал в GUI → агент перечитал»; независимый ревьюер проверяет электрический граф; **релиз не готов, если основной MCP-сценарий не доказан, даже при идеальном GUI**. Приоритет P0 — потеря данных и ложные связи, P1 — недоступность основного агентного сценария.

## Сверка с официальной спецификацией MCP (2026-12-21)

- SDK `mcp==1.30.0` (FastMCP 1.x) в `.venv`; `LATEST_PROTOCOL_VERSION = 2025-11-25`; SDK поддерживает `2024-11-05, 2025-03-26, 2025-06-18, 2025-11-25`.
- Официальная спецификация https://modelcontextprotocol.io/specification/2025-11-25 — серверные примитивы: Prompts/Resources/Tools; клиентские: Sampling/Roots/Elicitation; utilities: progress, cancellation, error, logging, pagination.
- **Tasks (2025-11-25, experimental):** task-параметр на запросе (`{task:{ttl}}`), `tasks/get|result|list|cancel`, capabilities `tasks.list/cancel/requests.tools.call`, `execution.taskSupport: forbidden|optional|required` на инструментах (умолчание forbidden); состояние: working→input_required→working|completed|failed|cancelled; ошибки -32600/-32602/-32603; security: привязка task к auth-контексту или криптографически случайные ID + короткие TTL, не объявлять `tasks.list` без идентификации. Поддержка в SDK есть (`mcp.types.Task/TaskStatus`).
- ImageContent: `{type:image, data:base64, mimeType}`; ToolAnnotations: readOnlyHint/destructiveHint/idempotentHint/openWorldHint.

## Факты реализации MCP/agent (актуально)

- `src/gost_schematic/mcp_server/server.py` — stdio FastMCP `gost-schematic-vision`; 6 read-only vision-инструментов против фиксированного `six-part` (все возвращают настоящий PNG ImageContent + JSON TextContent) + `schematic_list_views`.
- `mcp_server/saved_projects.py` — 5 read-only инструментов сохранённых E3-проектов (list/open/describe/validate/render) через `ReadOnlyProjectAccess.from_environment()`: default DENY, явный `GSE_P11_READONLY_ENABLED=1`, абсолютный `GSE_P11_WORKSPACE`, allowlist `GSE_P11_ALLOWED_PROJECT_IDS` (макс 32 канонических UUID), запрет symlink/junction, отказ не раскрывает путь; никаких write-инструментов.
- `agent_project/contracts.py` — immutable E3 v1 (`gse-project` v1, `GSE_PROJECT_V1\x00`), стабильные UUID, canonical+digest revision, точные PhysicalPinRefs, ExternalWireGraph, CatalogResolver lock.
- `agent_project/service.py` — типизированный `ProjectService` (open/describe/validate/render/export), immutable revision reads, `read_only: true`, атомарная запись ревизий; **мутаций нет**.
- `agent_project/repository.py`, `view.py`, `evidence.py`, `trusted_import.py` (включая `import_six_part`), `read_access.py`; `agent_api/vision.py`, `specimen.py`.
- Реальные stdio-тесты: `tests/agent_api/test_mcp_stdio.py` (ImageContent PNG, discovery, ToolAnnotations), `tests/agent_project/test_mcp_saved_stdio.py` (list/open/describe/validate/render через ClientSession, access denied на чужих/redirect/PATH, отсутствие write-инструментов), `test_readonly_p11.py`, `test_store_hardening.py`, `test_immutable_identity.py`, `test_followup_audit_p11.py`.
- Доказано реальным Codex CLI 0.169: `docs/assets/ai-mcp/codex-cli-smoke-summary.json` (12 image/png, MCP discovery, ожидаемая ошибка по invalid-connection). Документация: `docs/ai-integration/mcp-vision.md`, `docs/architecture/cycle7-agent-catalog-mcp-contract.md` (матрица доступа, будущий `apply_transaction`): read — P1.1, catalog reads — P1.2 (list/describe/get_pinout/preview_symbol), мутации — BLOCKED до транзакционного гейта.
- На машине: Codex CLI `0.179.0-alpha.5.1` (`C:\Users\User\AppData\Local\OpenAI\Codex\bin\6345be12207e4cb0\codex.exe`, `codex mcp list` работает; в конфиге нет gost-schematic), Claude не установлен, `uv` есть. `codex` в PATH нет (полный путь или shortcut).

## MCP-TXN-01: транзакционные мутации (закоммичено `a1b362da`, 2026-12-22)

## MCP-CAT-01: read-only catalog tools P1.2 (в рабочем дереве, не закоммичено; 2026-12-23)

- Новый модуль `mcp_server/catalog_tools.py`: `list_catalog(category, search, cursor, limit)`, `describe_part(part_id)`, `get_pinout(part_id, include_graphic)`, `preview_symbol_bytes(part_id, rotation, mirror_x, max_px)`; `register_catalog_tools(mcp, READ_ONLY)` вызывается в `server.py`.
- Каталог: только установленный `CatalogResolver` (118 parts / 118 symbols, все `draft`, ревизии 1–3); без user-files и без allowlist (не требует `GSE_P11_*`). Статус DRAFT отдаётся как есть с предупреждением; `part_sha256` — из `catalog.lock`.
- `preview_symbol`: рендер одного УГО через `render_sheet_svg`; для `resvg_py` временная копия SVG получает пиксельные width/height (как в `view.py`), канонический SVG в мм возвращается отдельно; PNG ImageContent + метаданные DRAFT.
- Тесты: `tests/agent_project/test_mcp_catalog_stdio.py` — 4 passed (discovery + readOnly-аннотации; работа без GSE_P11; stable errors `CATALOG_PART_MISSING`/`INVALID_ARGUMENT`; preview PNG ImageContent). Весь `tests/agent_project` — 59 passed; ruff по `mcp_server` и новому тесту — чисто.
- Статус: не закоммичено (по решению цикл без коммита); следующий шаг — коммит MCP-CAT-01 с разрешения пользователя, затем MCP-CLIENT-01 (self-клиент уже подключён, проверить видимость инструментов в MultiTool) / MCP-CONFLICT-01.

## MCP-TXN-01: транзакционные мутации (реализовано 2026-12-21)

- Новые файлы: `agent_project/commands.py` (типизированные `AddComponentCommand/MoveComponentCommand/ConnectPinsCommand/DisconnectPinsCommand` + `command_from_dict` для JSON-обёртки), `mcp_server/writes.py` (MCP `schematic_apply_transaction`), `mcp_server/catalog_errors.py`.
- `ProjectService.apply_transaction(project_id, expected_revision, expected_generation, idempotency_key, commands)`:
  - CAS на revision+generation; конфликт → `CONFLICT`; генерация растёт с каждым коммитом.
  - Idempotency: тот же key + тот же запрос → replay без записи; key + другие данные → `IDEMPOTENCY_CONFLICT`.
  - No-op транзакция (итог = текущая ревизия) → возврат текущего HEAD без записи.
  - Полная валидация Circuit/ExternalWireGraph перед коммитом; ERC-ошибки → `VALIDATION_REJECTED` (rollback, HEAD не меняется).
  - `repository.commit_transaction`: атомарная публикация новой immutable-ревизии + HEAD (stage + rename); повторное использование уже существующей immutable-ревизии разрешено только при точном совпадении байтов (переход к прежнему состоянию).
  - `LocalProjectStore.read_head(project_id)` добавлен для чтения HEAD без загрузки проекта.
- Семантика команд (fail-closed, без скрытой трассировки):
  - `AddComponent`: свободный refdes из установленного каталога; nominal kind сверяется.
  - `MoveComponent`: разрешён только для компонента **без прикреплённых проводников**; иначе `WIRE_MOVE_BLOCKED` (нужен отдельный роутер, см. MCP-ROUTE-01).
  - `ConnectPins`: свободные пины → новая net (обязательное явное имя) + один прямой проводник между пинами; пины из разных nets → `NET_MERGE_DENIED` (без молчаливого объединения).
  - `DisconnectPins`: удаляет пару из net (и прямой провод, реализующий её); если net становится пустым и на неё ссылается сценарий потенциалов → `SCENARIO_NET_INVALID` (rollback).
- MCP: `schematic_apply_transaction` требует `GSE_P11_WRITE_ENABLED=1` (default DENY), тот же workspace+allowlist, что и read; мутирующий инструмент помечен `readOnlyHint=False, destructiveHint=True`; стабильные коды ошибок (`CONFLICT`, `IDEMPOTENCY_CONFLICT`, `INVALID_ARGUMENT`, `PROJECT_ACCESS_DENIED`).
- Проверки (все зелёные): `test_transactions_tx01.py` 16 new, `test_mcp_write_stdio.py` 6 new; `tests/agent_project` 55 passed; `tests/agent_api` 29 passed; ruff чист.
- Пока не реализовано (в BACKLOG): `MoveComponent` с проводами (нужен ортогональный роутер), `RouteTwoPins`, concurrent-тест «два агента» отдельным процессом (покрыт CAS-юнитами), MCP catalog reads P1.2, TL494 benchmark, клиентская интеграция Codex (добавить `[mcp_servers.gost_schematic]` в `.codex/config.toml`).

- **Дата:** 2026-12-21
- **Ветка:** `r75/dot-installer-fit` (tracking `origin/r75/dot-installer-fit`)
- **SHA:** `90e4a9ef` (R75-WIRE-01 — транзакционное удаление сегмента провода с сохранением посторонних цепей; 10 файлов, +491/−24; родитель `9a725a36` → `e33da8ee` → `51322ee1` → `7e17c423`; origin — `e6b2a53e`; локальные коммиты не запушены). Установленная копия и `ui/editor/dist` соответствуют `e33da8ee`/`7e17c423` (код `90e4a9ef` в NSIS ещё не пересобирался)
- **Актуальная рабочая версия:** `origin/r75/dot-installer-fit` @ `e6b2a53e`; редактор `0.1.0-r2-preview`, Tauri-оболочка `0.1.0` (`dev.gostschematic.desktop.ipc`, publisher `Tridgi`, NSIS `installMode: currentUser`); Python-ядро `0.0.1`; тегов/релизов нет.
- **Версия установленного приложения:** тестовая копия r75 `e33da8ee` (пересобранный NSIS SHA256 `5ECBE16A46357DD1DD2DF824545CD169F2144666A612CCC7463FA16CC3BBCDEF`, 339 970 018 б, 08:47:24; установленный `gost-cad-desktop.exe` 16 129 536 б, 08:45:46, SHA256 `47F45F3383CD6281D7D1E3CF8FFE3B3110341600221707CA6C653ECF7FE6005C`; `engine-bridge.exe` SHA256 `5B95C4AE…89EAC1` без изменений) в `%LOCALAPPDATA%\GOST Schematic CAD - Desktop IPC Preview`; установлена `/S` 21.12.2026 (exit=0, D-19). Приложение запущено (pid 11412, StartTime 08:49:14, Responding=True, HWND 28444036); GUI-ретест Ctrl+D не выполнен — Computer Use отказал.
- **Источник инструкций:** `origin/docs/deepseek-goal-20261221` @ `8b88ff79` (PR #248, open) — все 8 MD прочитаны.
- **Этап GOAL.md:** инициализация завершена; этап 1 — локальная Windows-сборка r75, проверка установленной тестовой копии (R75.1–R75.4), исправление найденных дефектов.
- **Текущий ID:** шаг 6 — Ctrl+D (`7e17c423`), G-17 (`51322ee1`), G-14 README (`e33da8ee`), E2E R75-KBD-04/05 (`9a725a36`), **R75-WIRE-01 (`90e4a9ef`)**: FIX_COMMITTED — unit 214/214, E2E-спек 4 passed, полный E2E 83 passed (3.1m); `USER_RETEST_PASS` не получен, GUI EXE BLOCKED (Computer Use). Диагноз №43: в модели посторонние цепи не разрушались; дефект — UI (сегмент нельзя было выделить/удалить, Delete слал `deleteWire`). Коммит `90e4a9ef` содержит 10 файлов кода/тестов; `dist` и NSIS не пересобирались. Следующая задача без GUI по §5 #235 — R75-IO-01 (№53).

## Состояние сборки (подтверждено)

- Тулчейн: node v24.19.0, cargo/rustc 1.98.1 msvc, MSVC BuildTools, Windows SDK 10.0.26100.0, WebView2 159.0.4402.72; `.venv` Python 3.12.14 (pyinstaller 6.22.3, CairoSVG 2.8.2, cairocffi 1.7.1, Pillow 12.3.0, jsonschema 4.26.0, pytest 9.0.2).
- MSYS2 `C:\tools\msys64`, junction `C:\msys64`; cairo 1.18.6; PS5-дефект `build-sidecar.ps1:41` обойдён запуском через `pwsh` (EXIT=0).
- Sidecar: `ui/desktop/dist/engine-bridge.exe`, `ui/desktop/src-tauri/binaries/engine-bridge-x86_64-pc-windows-msvc.exe` (36 938 445 б, SHA256 `5B95C4AE…89EAC1`); smoke: `PACKAGED_SVG_PASS`, `PACKAGED_PNG300_PASS`, `PACKAGED_CLEAN_PATH_AND_RUNTIME_PASS`.
- `cargo test` EXIT=0 (27 passed, 5 warnings); Tauri NSIS EXIT=0 (339 971 713 б, SHA256 `1F1385AB…481F2E`).
- Шрифт OpenGOST Type A установлен (SHA256 `f77d96f8…e0773a`), gitignored.
- `ui/editor/dist` пересобран на `7e17c423`; NSIS пересобран на `7e17c423` (EXIT=0, лог `tauri-nsis-r75group.log`; первая попытка EXIT=1 — системный `python` без `jsonschema`, повтор с `.venv\Scripts` впереди PATH), установщик 339 971 849 б, SHA256 `5F610BD6…6FC2C4`; установлен `/S` exit=0 (до установки процессов приложения — 0).

## Проверки на `7e17c423` (итерация Ctrl+D, п. (g) BACKLOG)

| Проверка | Результат | Доказательство |
|---|---|---|
| `npx tsc --noEmit` | EXIT=0 | `%TEMP%\gigatool\r75build\typecheck-r75group11.log` |
| Фокусные тесты `R75 duplicating\|R75 group placement\|R15 copy remaps` | EXIT=0, 4/4 pass | `session-domain-r75group11.log` |
| `npm test` | EXIT=0, 208/208 pass | `unit-r75group11.log` |
| `npm run build` | EXIT=0, 2.60s | `build-r75group11.log` |
| Полный E2E (Chrome, временный конфиг) | EXIT=0, 79 passed (2.9m) | `e2e-r75group11.log` |
| `git diff --check` | EXIT=0 (только предупреждение LF→CRLF `Cargo.toml`) | вывод команды |
| Коммит | `7e17c423`, 4 файла, +351/−75 | `git show --stat HEAD` |

## Проверки на `51322ee1` (G-17, поверх `7e17c423`)

| Проверка | Результат | Доказательство |
|---|---|---|
| Фокусные тесты `R75 junction contact\|R75 group placement\|R15 copy remaps` | EXIT=0, 5/5 pass | `%TEMP%\gigatool\r75build\session-domain-r75group12.log` |
| `npx tsc --noEmit` | EXIT=0 | `typecheck-r75group12.log` |
| `npm test` | EXIT=0, 210/210 pass | `unit-r75group12.log` |
| `npm run build` | EXIT=0, 2.59s | `build-r75group12.log` |
| Полный E2E (Chrome, временный конфиг) | EXIT=0, 79 passed (2.9m) | `e2e-r75group12.log` |
| `diag-r75group-g17.mjs` (A4-пример с узлами/сплайсом/свободной вершиной) | EXIT=0; `mut strict` snap и nosnap → `NO_SAFE_PASTE_ORIGIN` (до правки был `NET_CONFLICT`) | `diag-r75group-g17-after.log` |
| `git diff --check` | EXIT=0 | вывод команды |
| Коммит | `51322ee1`, 3 файла, +65/−10 | `git log --oneline -2` |

- G-17 суть: `WireError` получил флаг `foreignContact` (третий параметр конструктора, `fail(..., true)`); в `validateDocument` флаг ставят только два зависящих от места контакта случая — узел на физическом выводе чужой Net и узел на проводе чужой Net (`NET_CONFLICT`). `groupPlacementFits` считает такой `NET_CONFLICT` неподходящей позицией (наряду с `WIRE_KEEPOUT_COLLISION`), структурные `NET_CONFLICT` по-прежнему пробрасываются.
- Тесты: `R75 junction contact with a foreign Net disqualifies an origin instead of failing copy validation` (strict даёт чистый origin, вставка в якорь → `NET_CONFLICT` с `foreignContact===true`, документ/ревизия не меняются, `suggestGroupPastePlacement` даёт тот же чистый origin с `clear:true`, вставка → 2 объекта, 4 инстанса, 2 узла, 2 сплайса, `validateNet` partial, round-trip) и `R75 group placement propagates a malformed template instead of treating it as an unfittable origin` (шаблон с дробной координатой → `COORDINATE_RANGE`, `!foreignContact`, документ не меняется).

## Проверки на `e33da8ee` (G-14 README, пересборка NSIS, установка)

| Проверка | Результат | Доказательство |
|---|---|---|
| `git diff --check` / коммит G-14 | EXIT=0; `e33da8ee`, 1 файл +31 (`ui/editor/src/authoring/README.md`), не pushed | вывод команды, `git log --oneline -3` |
| Пересборка Tauri NSIS | `TAURI_EXIT=0`; 339 970 018 б (324.22 MiB), 08:47:24, SHA256 `5ECBE16A46357DD1DD2DF824545CD169F2144666A612CCC7463FA16CC3BBCDEF`; warning 6040 `choowHowToInstall` (не новый) | `%TEMP%\gigatool\r75build\tauri-nsis-r75g17.log` |
| Установка `/S` тестовой копии (D-19) | `INSTALL_EXIT=0`; exe 16 129 536 б, 08:45:46, SHA256 `47F45F3383CD6281D7D1E3CF8FFE3B3110341600221707CA6C653ECF7FE6005C`; sidecar SHA256 `5B95C4AE…89EAC1` | вывод команды |
| Запуск установленной копии | PID 11412, StartTime 08:49:14, Responding=True, HWND 28444036, Title «GOST CAD Desktop IPC Preview» | вывод команды |
| Computer Use `list_windows` (экз. 7) | `permission_denied: authorization context expired`, status `refused`; не повторялось | результат инструмента |
| Компиляция/тесты на `e33da8ee` | не запускались: изменение только README (doc-only); unit 210/210 и E2E 79 passed относятся к `51322ee1`; `ui/editor/dist` на `7e17c423` | — |

## Проверки на `9a725a36` (R75-KBD-04/05: реальные клавиши Undo/Redo, no-op оптимизации)

| Проверка | Результат | Доказательство |
|---|---|---|
| Новый спек `ui/editor/e2e/r75-undo-keyboard.spec.mjs` (3 теста, Chrome, временный конфиг) | EXIT=0, `3 passed (11.0s)`; тест 1 — T-ответвление и Ctrl+Z/Ctrl+Y/Ctrl+Shift+Z (`ok 1`, 4.1s); тест 2 — повторный `simplify-routes` = no-op и точные снимки (`ok 2`, 3.3s); тест 3 — Ctrl+Z/Ctrl+Y в поле `inspector-nominal` не отменяют схему (`ok 3`, 1.7s) | `%TEMP%\gigatool\r75build\e2e-r75undo-kbd.log` |
| Полный E2E Chrome (все спеки) | EXIT=0, `82 passed (3.1m)` (79 прежних + 3 новых); `r75-keyboard-retest` ok 77, новые ok 78–80, `starter-example` ok 81–82 | `e2e-full-e33da8ee.log` |
| `diag-r75undo2.mjs` (esbuild-диагностика `AuthoringSession`, `e33da8ee`) | EXIT=0; A (`bends=[]`): `c99ae2fecc21` → `de0cece43eb3` → tap `ef3b78dc1d9f` → undo/redo/undo2/undo3 дают `de0cece43eb3`/`ef3b78dc1d9f`/`de0cece43eb3`/`c99ae2fecc21`, `canUndo/canRedo` верны; A с `bends=[[80000,95000]]`: `tap ERR REROUTE_REQUIRED`, undo возвращает `de0cece43eb3`; B: `b1d48c868205` → `57151c335b8b rev 1` (`checked:3, changed:2, removedBends:0, removedLengthUm:183400`), undo даёт исходную геометрию, redo — равно `57151c335b8b`, `simplify2`/`simplify3` → `NO_CHANGE`, после них `rev 3` (вопрос открыт) | `diag-r75undo2.log` |
| `npx tsc --noEmit` на `9a725a36` | не запускался: изменён только `.mjs`-спек (вне tsc); последний EXIT=0 относится к `51322ee1` | — |
| `git diff --check` / коммит | EXIT=0; `9a725a36` (1 file changed, +135), не pushed; ` M ui/desktop/src-tauri/Cargo.toml` не затронут | `git log --oneline -2` |
| Computer Use `list_windows` (экз. 7, повторно) | `permission_denied: authorization context expired`, status `refused`; не повторялось и не обходилось | результат инструмента |

- Уроки спека: `saved()` (клик `save-project`) снимает фокус с canvas и перезаписывает `issue` сообщением экспорта — проверять `diagnostic-last-operation` до `saved()`, фокус восстанавливать; до T-ответвления нарисован 1 провод (1 группа `.electric-wires > g`), после ответвления 3, после undo 1, после второго undo 0; Escape в `inspector-nominal` восстанавливает черновик, но оставляет фокус в поле.
- Факт браузерного E2E: реальные `Control+z`/`Control+y`/`Control+Shift+z` на канвасе отменяют/повторяют ответвление и `simplify-routes` с точными снимками `saved().project`; в поле инспектора не отменяют схему.

## Проверки на `90e4a9ef` (R75-WIRE-01: транзакционное удаление сегмента провода, №43/№44)

| Проверка | Результат | Доказательство |
|---|---|---|
| `npx tsc --noEmit` | EXIT=0 | `%TEMP%\gigatool\r75build\typecheck-r75wire2.log` |
| `npm test` | EXIT=0, 214/214 pass | `unit-r75wire2.log` |
| `manual-wire.test.mjs` | 90/90 pass (9 новых тестов `deleteSegment`, строки 503–609) | `unit-r75wire2.log` |
| `session-domain.test.mjs` | 145/145 pass (`r75wireSession()` + 4 теста) | `domain-r75wire.log` |
| `controller.test.mjs` | 26/26 pass | `controller-r75wire.log` |
| Сборка wires (`tsc -p tsconfig.json`) и `probe-seg3.log` | EXIT=0; internal → `manual-1` + `manual-1:part1` (`needs_routing_review:true`); first → free `manual-1:start`; last → free `manual-1:end`; единственный сегмент → `'unrouted'`; undo/redo true; ошибки `'Selected segment no longer exists'`, `'Segment ID must be nonempty'`, `'Unknown wire'`, `'STALE_REVISION'` без мутаций | `probe-seg3.log` |
| E2E-спек `ui/editor/e2e/r75-undo-keyboard.spec.mjs` | EXIT=0, `4 passed (14.7s)`; 4-й тест — реальные Delete/Backspace по сегменту, точные снимки до/после и Ctrl+Z/Ctrl+Y | `e2e-r75wire-kbd.log` |
| Полный E2E Chrome (все спеки) | EXIT=0, `83 passed (3.1m)`; `ok 81` — новый тест, `ok 82–83` — `starter-example` | `e2e-full-r75wire.log` |
| `git diff --check` / коммит | EXIT=0 (только LF→CRLF `r75-undo-keyboard.spec.mjs`, `session-domain.test.mjs`); `90e4a9ef` (10 files changed, +491/−24), не pushed; `Cargo.toml` не затронут | `git show --stat HEAD` |
| GUI установленного EXE | NOT RUN / BLOCKED — Computer Use `permission_denied: authorization context expired` (не повторялось, не обходилось) | — |

- Суть: `manual-wire.ts` — `deleteSegment` (:569–601) + выделен `cleanupOrphanNodes` (:536–556); `session.ts` — `deleteWireSegment` (:3015–3018); `controller.mjs` — выделение любого сегмента, drag только `movable`, Delete/Backspace по segment → intent `deleteWireSegment`; `App.tsx` :773–778 — обработчик; `CanvasViewport.tsx` — `selectedSegment`, `data-selected`, подсветка `#e29225`.
- Тест проверяет: после удаления сегмента `validateNet('N1').status==='partial'`, 2 группы выводов, `needs_routing_review===true`; посторонний провод `other` deepEqual; id незатронутых проводов стабильны; id вершин после пересборки НЕ стабильны (`:v0..:vN`) — сверять `at_um`/`anchor.kind`.
- Открытые вопросы: `saved()` перезаписывает `issue` сообщением экспорта (статус последней операции виден только в `diagnostic-last-operation` внутри ERC/DRC); рост `rev` до 3 после `NO_CHANGE`.

## Состояние рабочего дерева

- Закоммичено в `90e4a9ef` (R75-WIRE-01): `ui/editor/e2e/r75-undo-keyboard.spec.mjs`, `ui/editor/src/App.tsx`, `ui/editor/src/authoring/session-domain.test.mjs`, `ui/editor/src/authoring/session.ts`, `ui/editor/src/canvas/CanvasViewport.tsx`, `ui/editor/src/canvas/controller.d.mts`, `ui/editor/src/canvas/controller.mjs`, `ui/editor/src/canvas/controller.test.mjs`, `ui/editor/src/wires/manual-wire.ts`, `ui/editor/src/wires/tests/manual-wire.test.mjs`.
- Рабочее дерево после коммита: отслеживаемые чисты, кроме ` M ui/desktop/src-tauri/Cargo.toml` (не коммитить).
- Закоммичено в `7e17c423`: `ui/editor/src/App.tsx`, `ui/editor/src/authoring/session.ts`, `ui/editor/src/authoring/session-domain.test.mjs`, `ui/editor/src/wires/manual-wire.ts`.
- Закоммичено в `51322ee1`: `ui/editor/src/wires/manual-wire.ts`, `ui/editor/src/authoring/session.ts`, `ui/editor/src/authoring/session-domain.test.mjs`.
- Закоммичено в `e33da8ee`: `ui/editor/src/authoring/README.md` (G-14).
- Закоммичено в `9a725a36`: `ui/editor/e2e/r75-undo-keyboard.spec.mjs` (3 E2E-теста, 135 строк).
- Не коммитить: ` M ui/desktop/src-tauri/Cargo.toml` (только пустые `features = []`).
- Untracked: `engine-bridge.spec`, `ui/desktop/.pyi/`, `ui/desktop/src-tauri/{Cargo.lock,binaries/,gen/,target/}`, `ui/editor/{e2e/playwright-report/,node_modules/,public/fixtures/,test-results/}`.
- Push не выполнялся (токена нет; force-push/публикация запрещены).

## Итерация Ctrl+D (`7e17c423`) — суть

- `manual-wire.ts`: `KEEP_OUT_MARGIN_UM = 550` экспортирован.
- `session.ts`: `suggestGroupPastePlacement` → `locateGroupPaste(..., allowShift=true)`: strict-проход clear-поиска с полной проверкой `fits`; при отсутствии — fallback с пред-фильтром `geometryOk` (включая `geometryOk(start)`), проверкой `fits(origin)`; ни один кандидат не коммитится → `NO_PASTE_SPACE`. `groupPlacementFits` ловит только `WIRE_KEEPOUT_COLLISION`, прочие ошибки пробрасывает. `suggestGroupPasteOrigin` (strict) → `NO_SAFE_PASTE_ORIGIN`. `insertGroup` без изменения логики.
- `App.tsx`: `handlePaste`/`handleDuplicate` используют `suggestGroupPastePlacement`; понятные сообщения для `clear:false`, `NO_PASTE_SPACE`, regex баннера дополнен `NO_PASTE_SPACE`.
- Тесты: усилены R75 group-placement и R75 A4-пример (реальная вставка, границы, без перекрытий, undo/redo, `deepEqual`); добавлен тест oversize-группы (`NO_SAFE_PASTE_ORIGIN`/`NO_PASTE_SPACE`, документ не меняется).
- Независимое ревью: критические замечания (инверсия `lo>hi` в `fit`, дорогой fallback) и замечания учтены в коде.

## GUI установленной копии (сборка `e6b2a53e`, до Ctrl+D) — факты

- Меню «Файл»/«Правка», «Настройки интерфейса», тема, Ctrl+A → «Выбрано УГО: 3» PASS.
- **Ctrl+D → `DUPLICATE_FAILED: WireError: NO_SAFE_PASTE_ORIGIN`** FAIL (первопричина исправлена в `7e17c423`; на установленной копии `7e17c423` ретест НЕ выполнен: Computer Use ответил `permission_denied: authorization context expired`, см. Блокеры).
- Esc тост не убирает; Ctrl+S → диалог; Save As → `Светодиод от 5 В.json` (637 356 б, `gscad-project` v2); повторный Ctrl+S при чистом состоянии — без диалога; перезапуск/«Открыть…»/«Сохранить как…» копия = оригинал побайтно; «Показать сетку» → «НЕ СОХРАНЕНО», Ctrl+S меняет только `grid_visible`; возврат → SHA = оригинал; стрелка вправо на R1 → «no change» (не выяснено).
- Сетка не рисуется при «Сетка: вкл.»; панели не видны при `panels_px` — в BACKLOG (k/l).
- Тестовые файлы: `C:\Users\User\Documents\Тестовые проекты Схематика\Светодиод от 5 В.json` (SHA256 `972BFF5313D929E834315692F0FDCBB375EF9583B10E0F265404A3EAD3605`), `… — копия.json` (тот же SHA).

## Следующие шаги

0. **MCP — основной приоритет (VISION/08–14).** Не теряя выполненной работы: завершить инвентаризацию, затем по порядку:
   - **(а) Зафиксировать контракт транзакционных мутаций** (по `cycle7-agent-catalog-mcp-contract.md`): `ProjectService.apply_transaction(...)` с `expected_revision`+`expected_generation`, idempotency key, атомарный rollback, полная валидация Circuit/ExternalWireGraph перед коммитом; команды `AddComponent/MoveComponent/ConnectPins/DisconnectPins/RouteTwoPins/DeleteComponent`; конфликт ревизии → `CONFLICT`, не затирать молча (10-PARALLEL-EXECUTION). Без raw JSON-патчей и Python-вызовов.
   - **(б) Цепочка «два агента на одной ревизии»:** оба читают одну ревизию; первый мутирует; второй получает либо явный `CONFLICT`, либо безопасное объединение; итоговый граф валиден; undo/redo транзакции (ревизия+generation).
   - **(в) Read-only catalog tools P1.2** (по контракту): `schematic_list_catalog/describe_part/get_pinout/preview_symbol` — типизированные, DRAFT-статус, `part_id`/символ/ревизия, реальные физические выводы, никакого OCR.
   - **(г) Vision-loop настоящими ImageContent:** обзор листа + детальные фрагменты (координаты/масштаб/ревизия), цикл «нашли дефект → проверили граф инструментами → исправили малым патчем → пере-рендер» с лимитом итераций и метриками (12-VISION-LOOP).
   - **(д) TL494 benchmark (13):** найти оригинальный fixture (E695 — 23 компонента, 15/15 Net, 62 PinRef, 16 физических выводов TL494), зафиксировать SHA и эталонный граф; внешний агент через MCP воспроизводит схему, сверяет выводы/nets, компоновка, трассировка, ERC/DRC, визуальный цикл, экспорт SVG/PNG, сохранение; открыть в Windows, изменить, сохранить, перечитать через MCP. Если эталон отсутствует — BLOCKED и запрос источника.
   - **(е) Реальные клиенты (09/14):** Codex CLI 0.179.0-alpha.5.1 доступен (`C:\Users\User\AppData\Local\OpenAI\Codex\bin\6345be12207e4cb0\codex.exe`) — добавить `[mcp_servers.gost_schematic]` в `.codex/config.toml` (локальный stdio, `GSE_P11_*`), `codex mcp list`; минимальный сквозной сценарий; Claude Code — не установлен (BLOCKED/NOT RUN), зафиксировать.
   - **(ж) MCP QA (14):** матрица happy/negative по каждому инструменту, concurrency, revision conflicts, cancellation, progress/tasks (экспериментальные — только через negotiation `taskSupport`), reconnect, persistence, ImageContent, export, GUI roundtrip. **Релиз не готов без доказанного основного MCP-сценария.**

1. (Сделано) NSIS на `7e17c423` пересобран: 339 971 849 б, SHA256 `5F610BD6…6FC2C4`; тестовая копия установлена `/S` (exe `A022E9FA…`, 08:09:12); приложение запущено (pid 19224).
2. (Заблокировано) Computer Use: Ctrl+D на 3 УГО на установленной копии `7e17c423` (ожидание: «Группа продублирована со смещением…» либо чистая вставка; объектов 3→6, уникальные refdes/id, «Не сохранено»), Undo/Redo, Ctrl+C/V группы, сохранение — после восстановления авторизации Computer Use.
3. (Сделано в `51322ee1` и `e33da8ee`) Тесты G-17: fallback с junction/splice/free-вершинами и проброс структурной/некоординатной ошибки шаблона; G-14 — `NO_PASTE_SPACE` и другие коды размещения задокументированы в `ui/editor/src/authoring/README.md`. Остаётся из замечаний: `snap=false`, multi-sheet, повторная вставка тем же clipboard (G-15), отсутствие наложения копии на оригинал.
4. Продолжить обход установленной копии (BACKLOG (d)–(q)): «Свойства» VD1/GB1/сети/провода; баннер без ×; панели; сетка; стрелка; «Экспорт» SVG/PNG300; «Команды Ctrl+K»; «Инспектор»; «Масштаб»; «ERC/DRC»; библиотека/поиск УГО; транзистор; V/W/T/H/J; переоткрытие `Светодиод от 5 В — копия.json`; R75.1 (RU/EN и др.); тема.
5. Визуальная проверка установщика R74 (4 страницы, DPI 100/125/150%) только на тестовой копии; разбор `TimeoutExpired` после «Готово» (#236).
6. (Сделано в `9a725a36`, расширено в `90e4a9ef`) R75-KBD-04/05 + R75-WIRE-01: E2E реальных Ctrl+Z/Y/Shift+Z, no-op оптимизации, защита полей инспектора; транзакционное удаление сегмента провода. Полный E2E 83 passed. Открыто: видимость сообщений Undo/Redo вне панели ERC/DRC, `rev 3` после `NO_CHANGE`, GUI-ретест EXE (BLOCKED), `USER_RETEST_PASS` №43/№44.
7. Далее по §5 #235 без GUI: R75-IO-01 (№53 — кириллица/пробелы в путях: `native_files.rs` `native_open_project` :260, `native_save_project` :282, `native_save_as_project` :338, `App.tsx` сохранение :445–464; тест-путь `Documents\Тестовые проекты Схематика\Кириллица и пробелы`), R75-IO-02 (№54 — round-trip), R75-EXP-01/02 (№56/№57 — `native_export_project` :405–471, `op:"native_export_preview"`, PNG-сигнатура и `pixel_dimensions`, `starter-example.spec.mjs:51`), R75-ERC-01/02 (§58–59), R75.3 §97 (пересечение без узла `NET_CONFLICT`, `splitWire`/`mergeSplice`, orphan junction), «Явный узел» (#199), демо-схема, УГО; HANDOFF в #125 и прогресс в #235 в конце часового запуска. При изменении кода приложения — пересборка NSIS (D-16) и переустановка тестовой копии (D-19) со smoke-installed.

## Блокеры

- push/PR невозможны: токена GitHub нет (анонимные GET работают).
- Computer Use (экземпляр 7): вызов `list_windows` после запуска новой установленной копии → `permission_denied: authorization context expired`; инструмент требует не повторять и не обходить отказ. Нужна повторная авторизация Computer Use пользователем; GUI-проверка (G-09) — NOT RUN.
- Базовый pytest старой ветки: 4 failed / 191 errors (`PINNED_BLOBS`) — исходное состояние, не регрессия.

## Карта проекта (кратко)

- `src/gost_schematic/`: `core`, `model`, `electrical`, `catalog`, `standards`, `validation`, `engines`, `rendering`, `agent_api`, `agent_project`, `mcp_server`.
- `ui/editor/`: React/TS-редактор; r75: 118 canonical base catalog entries, `npm test` 210 тестов, e2e Playwright (`e2e/playwright.config.mjs`, временный chrome-конфиг в `%TEMP%\gigatool\r75build\playwright.chrome.config.mjs`), сборка `tsc --noEmit && vite build`.
- `ui/desktop/`: Tauri 2 оболочка + Python sidecar (`build-sidecar.ps1`, `smoke-packed-sidecar.py`, `smoke-installed-windows.ps1`, `src-tauri/`).
- `ui/contracts/`, `ui/integration/`, `ui/fixtures/`, `tests/`, `.github/workflows/`.

## Артефакты

- `Chat-4\STATE.md`, `BACKLOG.md`, `TEST-MATRIX.md`, `DECISIONS.md` (D-01…D-19; D-01/D-08 устарели по D-15).
- `%TEMP%\gigatool\r75build\`: логи проверок `*-r75group11.log`, `*-r75wire2.log`, `e2e-r75wire-kbd.log`, `e2e-full-r75wire.log` (83 passed), `probe-seg3.log`, `domain-r75wire.log`, `controller-r75wire.log`, диагностика `diag-*.mjs` (в т.ч. `diag-r75wire01.mjs`), `session-bundle.mjs`, `playwright.chrome.config.mjs`, `diff-r75group.patch` (устарел).
- `ui/desktop/src-tauri/target/release/bundle/nsis/GOST Schematic CAD - Desktop IPC Preview_0.1.0_x64-setup.exe` — сборка `e33da8ee`, 339 970 018 б, SHA256 `5ECBE16A46357DD1DD2DF824545CD169F2144666A612CCC7463FA16CC3BBCDEF`; ранее `5F610BD6…6FC2C4` (`7e17c423`), `1F1385AB…481F2E` (`e6b2a53e`).
- `%TEMP%\gigatool\goal-init\issue-{125,107,199,235,236}.md`.
- Сохранённая цель `get_goal`: objective и criteria; поле `progress` устарело (ранняя стадия), не перечитывать целиком.

## Значимые факты инициализации

- GitHub: repo public, default `main` (`2f4056d4`), MIT; releases 0, tags 0; открытые non-PR Issues: #236, #235, #125, #199, #107; веток 187.
- `r75/dot-installer-fit` — R75-линия от main (merge-base `7ea3304a`), 118 УГО, стартовая схема, история, установщик Ambient.
- Замысел основателя: Tridgi; «электрическая связность ≠ геометрическая проводка»; физическая идентичность вывода не меняется при повороте/зеркале; каталог иммутабелен и версионирован; УГО утверждается явным процессом с нормативными ссылками и фикстурами; движок обязан явно падать.
- README experimental: не реализованы динамическое моделирование напряжений, проверка напряжения конденсаторов, автотрассировка, полный ERC, сертифицированные шрифты ГОСТ, PDF, утверждённый каталог УГО, BOM.
- Все УГО в DRAFT; зелёный CI ≠ ЕСКД; E695 TL494 — инвариант (23 компонента, 15/15 Net, 62 PinRef, 16 DA1, 2 неэлектрических b).

## MCP подключён к MultiTool (self) — 2026-12-22

- Конфиг: `C:\Users\User\.config\gigatool\opencode.json` → `mcp.gost_schematic` (type local, enabled, timeout 120000, бэкап `%TEMP%\gigatool\opencode.json.bak-before-gost-schematic`).
- Команда: `C:\Users\User\Documents\gost-schematic\.venv\Scripts\python.exe -m gost_schematic.mcp_server`; env: `PYTHONPATH`, `GSE_MCP_WORKSPACE` = корень репо, `GSE_P11_READONLY_ENABLED=1`, `GSE_P11_WRITE_ENABLED=1`, `GSE_P11_WORKSPACE` = `C:\Users\User\Documents\gost-schematic\artifacts\ai-mcp\workspace`, `GSE_P11_ALLOWED_PROJECT_IDS` = `a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d`.
- Рабочее пространство: `artifacts/ai-mcp/workspace` (в .gitignore), проект six-part засеян: revision `610f46dc423ace9b38b7f697d79ede592d7adf74b71387b01cf4ed287d194be7`, generation 1, 6 компонентов / 5 цепей / 16 сегментов.
- Проверено отдельным MCP ClientSession с этой же командой/окружением из `%TEMP%`: 12 инструментов (6 vision + list_views + 5 saved-project + `schematic_apply_transaction`); `list_views`, `list_projects`, `open_project`, `render_overview` (ImageContent image/png) — OK.
- В логах MultiTool запуск сервера пока не виден (конфиг записан при работающем приложении) — для появления инструментов в сессии может понадобиться новое сообщение/новый чат/перезапуск MultiTool.

## MCP-CONFLICT-01: конкурентные агенты (в рабочем дереве, не закоммичено; 2026-12-23)

- Найден реальный дефект гонки при межпроцессном E2E: два MCP-сервера (два агента) с одной ревизией оба получали коммит — `commit_transaction` читал HEAD, затем публиковал без межпроцессной блокировки.
- Исправлено в `agent_project/repository.py`: эксклюзивная блокировка `HEAD.lock` (O_CREAT|O_EXCL) вокруг CAS; устаревший lock (>60 с) перехватывается, живой — `CONFLICT`; повторная проверка HEAD непосредственно перед публикацией; `CONFLICT` при изменении HEAD во время staging.
- Тест `tests/agent_project/test_mcp_conflict_agents.py`: 2 passed — два реальных stdio-клиента читают одну ревизию, ровно один коммит, второй получает `CONFLICT`, его компонент не появился, граф валиден, проигравший перечитывает head и успешно повторяет; плюс replay того же ключа (не конфликт) и `IDEMPOTENCY_CONFLICT`.
- Весь `tests/agent_project` — 61 passed; ruff — чисто. Не закоммичено.

## MCP-CLIENT-01: проверка подключения self-клиента (2026-12-23)

- Конфиг `C:\Users\User\.config\gigatool\opencode.json` содержит `mcp.gost_schematic` (enabled, timeout 120000) — запись валидна.
- НО запущенный MultiTool (main pid 17808, sidecar 127.0.0.1:64547) читал конфиг при старте: `GET /config` возвращает `mcp = {"blender": ...}` без `gost_schematic`; `GET /mcp` — `{"blender":{"status":"connected"}}`; `POST /mcp/gost_schematic/connect` вернул 200/true, но в логе `service=mcp name=gost_schematic MCP config not found or invalid` (лог `2026-12-22T203043.log` 23:05:59) — сервер не создан, hired-процесс не запущен.
- Вывод: для появления MCP-инструментов «Схематика» в MultiTool нужен перезапуск приложения (тогда конфиг подхватится), либо добавление сервера через UI/API с записью в загруженный конфиг. В текущей сессии инструменты не видны (tool_catalog: только blender).
- Проверено также: `test_mcp_catalog_stdio.py` + `test_mcp_conflict_agents.py` — 6 passed (basetemp: %TEMP%\gigatool\pytest-tmp-*); без basetemp pytest падает PermissionError на старом `pytest-of-Turbo` (права, не код).

## MCP-VISION-01: визуальный цикл агента (в рабочем дереве, не закоммичено; 2026-12-23)

- Проанализирован `agent_api/vision.py`: метаданные фрагментов уже содержат `bbox_mm`, `sheet_bbox_mm`, `pixels`, `effective_dpi`, `project_revision`, `geometry_sha256`, `png_sha256`, `view_id`; `inspect_component` добавляет `selector` и `selected_component` (physical_pins, symbol_revision). Не хватало лимита итераций и метрик цикла.
- Добавлен `agent_api/visual_loop.py`: `VisualLoopBudget` (лимит итераций по умолчанию 8, жёсткий 32; при исчерпании `VISUAL_LOOP_BUDGET_EXHAUSTED`), `view_metrics(metadata, iteration)` (извлекает view_id/ревизию/пиксели/dpi/bbox/хэши), `loop_summary(budget, metrics)` (агрегация, `image_changed` по сравнению соседних PNG, `pass_status: NOT_DECIDED` — визуальные метрики не дают PASS и не заменяют проверку графа/ERC). Чистый модуль без I/O.
- Тесты: `tests/agent_api/test_visual_loop.py` — 4 passed (бюджет, валидация лимитов, извлечение метрик из реального render_overview, loop_summary с image_changed и NOT_DECIDED). `tests/agent_api` + `tests/agent_project` — 94 passed; ruff по новым файлам — чисто.
- Осталось по задаче: подключить бюджет/метрики к MCP-поверхности (если нужно), обсудить коммит с разрешения пользователя.

### MCP-VISION-01, дополнение (2026-12-23): MCP-инструмент метрик
- `mcp_server/server.py`: добавлен read-only `schematic_visual_loop_metrics(project_ref, max_iterations, mode, max_px, components)` — рендерит overview + кропы по компонентам через существующий vision-рендерер и возвращает `loop_summary` (бюджет итераций + метрики: ревизия, пиксели, dpi, bbox, хэши, `image_changed`, `pass_status: NOT_DECIDED`). Инструмент не решает PASS.
- Проверено stdio-клиентом: инструмент виден (17 инструментов), вызов `components=["C3"]` → `isError=False`, `budget.used=2`.
- `tests/agent_api` + `tests/agent_project` — 94 passed; ruff по `agent_api`/`mcp_server`/новому тесту — чисто.

## MCP-QA-01: сквозной MCP e2e (в рабочем дереве, не закоммичено; 2026-12-23)

- Выбран пробел QA-матрицы: сквозной сценарий «агент строит схему только через MCP».
- Добавлен `tests/agent_project/test_mcp_qa_e2e.py` (2 теста, реальный stdio `ClientSession`):
  1) discovery каталога (без allowlist, DRAFT) → `open_project` → `validate_project` (0 error) → 2×`AddComponent` (R9, C9; gen 2, 6→8 компонентов) → `ConnectPins` в новую цепь `AGENT_NET` (gen 3, 6 цепей, 17 сегментов) → `validate_project` (0 error) → `describe_project` (граф: `AGENT_NET` с 2 members) → `render_project` (реальный `ImageContent` PNG, подпись `project_revision` = rev) → повторный `open_project` (persistence: head=rev, gen, 8 компонентов) → чтение старой ревизии (immutable, 6 компонентов).
  2) error-path: неизвестная часть → `CATALOG_PART_MISSING`; конфликтный merge цепей → `NET_MERGE_DENIED`; после обеих ошибок head не изменился (та же ревизия/поколение).
- Проверки: `tests/agent_project/test_mcp_qa_e2e.py` — 2 passed; `tests/agent_api` + `tests/agent_project` — 96 passed (basetemp `%TEMP%\gigatool\pt-hourly-final`); ruff по `agent_api`, `mcp_server`, новому тесту — чисто.
- Не покрыто (остаётся по MCP-QA-01): cancellation, progress/tasks, reconnect после обрыва, export, GUI roundtrip, negative-пути по остальным инструментам.

### MCP-QA-01, дополнение (2026-12-23, второй цикл): negative-пути read-only MCP

- В `tests/agent_project/test_mcp_qa_e2e.py` добавлены ещё 2 теста:
  1) `test_readonly_param_and_selection_negatives` (реальный stdio): `render_project` с `target_dpi=5000` → `INVALID_DPI`, с несуществующей ревизией → `REVISION_NOT_FOUND`; `validate_project` с неизвестной ревизией → `REVISION_NOT_FOUND`; `describe_project` с `../../outside` → `PROJECT_ACCESS_DENIED`; `inspect_component` с `NOPE` → `UNKNOWN_COMPONENT`; `inspect_region` с `{"nope":1}` → `INVALID_SELECTOR`; `get_diagnostics` с `check="bogus"` → `INVALID_CHECK`; `visual_loop_metrics` с `max_iterations=999` → `INVALID_ARGUMENT`; после всех отказов head не изменился.
  2) `test_render_project_rejects_non_boolean_include_svg` (unit): прямой вызов обёрнутой функции при `include_svg="yes"` → `ValueError("INVALID_ARGUMENT")`.
- Находка: FastMCP (строгого `model_config` нет, `strict` по умолчанию False) **коэрсит** `"yes"` → `True` ДО вызова функции, поэтому через stdio не-булев `include_svg` проходит и исполняется как `True`. Вызов не вреден (read-only), но строгая проверка в функции достижима только прямым вызовом; если нужна строгость на границе MCP — настроить валидацию аргументов инструмента (кандидат в BACKLOG).
- Проверки: `test_mcp_qa_e2e.py` — 4 passed; `tests/agent_api` + `tests/agent_project` — 98 passed (basetemp `%TEMP%\gigatool\pt-hourly-final2`); ruff по `agent_api`/`mcp_server`/тесту — All checks passed.
- Остаётся по MCP-QA-01: cancellation, progress/tasks, reconnect после обрыва, export, GUI roundtrip.

### MCP-QA-01, дополнение (2026-12-23, третий цикл): reconnect/персистентность

- В `tests/agent_project/test_mcp_qa_e2e.py` добавлен 5-й тест `test_agent_reconnect_sees_persisted_state` (реальный stdio, 3 отдельные сессии = 3 процесса сервера на одном хранилище):
  1) сессия 1: `AddComponent` R9 → gen 2, ревизия rev1, затем disconnect;
  2) сессия 2 (новый процесс): `open_project` → head=rev1, gen=2, 7 компонентов, R9 в `describe`, `validate` без ошибок → продолжение работы `AddComponent` C9 → gen 3, rev2 → попытка записи с устаревшей ревизией/поколением (`imported.head.revision`, gen 1) → `CONFLICT`, без записи;
  3) сессия 3 (новый процесс): `open_project` → head=rev2, gen=3, 8 компонентов — оба изменения сохранились.
- Проверки: `test_mcp_qa_e2e.py` — 5 passed; `tests/agent_api` + `tests/agent_project` — 99 passed (basetemp `%TEMP%\gigatool\pt-hourly-final3`); ruff по `agent_api`/`mcp_server`/тесту — All checks passed.
- Остаётся по MCP-QA-01: cancellation, progress/tasks, export (через MCP не экспонируется — `export_project_view` только доверенный локальный), GUI roundtrip.

### MCP-QA-01, дополнение (2026-12-23, четвёртый цикл): protocol-level негативы

- В `tests/agent_project/test_mcp_qa_e2e.py` добавлен 6-й тест `test_protocol_level_negatives` (реальный stdio, 17 инструментов при пустой конфигурации GSE_P11):
  * неизвестный инструмент `schematic_does_not_exist` → `isError=True`, «Unknown tool …», без падения сервера и без частичного результата;
  * отсутствие обязательного аргумента (`open_project` без `project_id`) → `isError=True`, pydantic `validation error`, вызов не выполняется;
  * **лишний аргумент** (`list_projects` с `bogus=1`) → FastMCP **молча игнорирует** неизвестные поля, вызов успешен. Зафиксировано как находка (не гарантия «строгого» отклонения);
  * пустой поиск по каталогу (`search="zzz-no-such-part"`) → нормальный пустой результат (`total=0`, `items=[]`), не ошибка;
  * сессия после всех отказов работоспособна (`list_projects` → `count=1`).
- Исследовано (не реализовано): FastMCP не имеет опции строгой валидации аргументов — `arg_model` конструируется с pydantic по умолчанию (`strict=False`), `FastMCP.__init__` опций валидации не принимает; строгий режим потребовал бы отдельной обёртки/ручной проверки типов в каждом инструменте.
- Проверки: `test_mcp_qa_e2e.py` — 6 passed; `tests/agent_api` + `tests/agent_project` — 100 passed (basetemp `%TEMP%\gigatool\pt-hourly-final4`); ruff по `agent_api`/`mcp_server`/тесту — All checks passed.
- Остаётся по MCP-QA-01: cancellation, progress/tasks, export (через MCP не экспонируется — `export_project_view` предназначен для доверенного локального экспорта), GUI roundtrip.

### MCP-QA-01, дополнение (2026-12-23, пятый цикл): граница tasks/capabilities и отмена

- Проверено фактически через stdio `ClientSession.initialize()`: сервер объявляет capabilities `{experimental: {}, prompts: {listChanged: false}, resources: {subscribe: false, listChanged: false}, tools: {listChanged: false}}` — **секции `tasks` нет**; у всех 17 инструментов `execution.taskSupport = None` (не задан). То есть Tasks (experimental, 2025-11-25) сервером не обещаются и negotiation даёт fallback к синхронному вызову (08/10). Зафиксировано как факт для QA-матрицы (пункт tasks/progress).
- Строка SDK: `mcp` 1.30.0 содержит типы `Task`, `TasksCapability`, `CancelTaskRequest`, `TASK_FORBIDDEN/OPTIONAL/REQUIRED` и `ToolExecution(taskSupport=...)` — то есть фича доступна в SDK, но сервером не включена.
- Попытка теста «клиент отменяет/рвёт вызов render посреди выполнения»: тест **не проходит** — после отмены `ClientSession`/`stdio_client` при выходе дают `anyio.BrokenResourceError` в задаче чтения stdout; это ограничение клиентского транспорта SDK, а не порча данных сервера. Тест из файла удалён (в дереве осталось 6 тестов, 6 passed). Отмена на уровне протокола для синхронных инструментов не доказана и не заявлена.
- Проверки: `test_mcp_qa_e2e.py` — 6 passed (basetemp `%TEMP%\gigatool\pt-qa-final-check`).
- Остаётся по MCP-QA-01: cancellation (не доказана, ограничение клиента), progress/tasks (сервер не объявляет, fallback синхронный — пункт MCP-TASKS-01 P2), export (через MCP не экспонируется намеренно), GUI roundtrip.

## MCP-ROUTE-01: ConnectPins через ортогональный роутер (в рабочем дереве, не закоммичено; 2026-12-23)

- `src/gost_schematic/agent_project/service.py`, ветка `ConnectPinsCommand`: вместо прямой диагонали `WireSegment(first_pos, second_pos)` вызывается `route_circuit_two_pins` (`engines/routing/two_pin_sheet.py`) — обход всех прочих контактов/keepout-ов УГО, существующие провода передаются как `foreign_wires` (геометрические препятствия, `net_name=None` — иначе адаптер отказывает `ROUTE_ELECTRICAL_REJECTED`: владение цепью из геометрии не доказывается). При `not route.ok` — fail-closed `ProjectError("ROUTE_FAILED", ...через коды диагностик...)`, ничего не коммитится. Электрическая корректность подтверждается общей валидацией кандидата перед коммитом (ExternalWireGraph/Circuit).
- `DisconnectPinsCommand`: удаляет весь связный маршрут между пинами (`_connected_segments_between`: сегменты одной цепи, соединённые общими концами или явными `junctions`, без выдуманных T-стыков); если связной компоненты между пинами нет — возвращает пустое множество, отказ даёт общая валидация модели (новых кодов ошибки не вводили). Дублирование сброса графа убрано.
- Наблюдение: маршрут R9.1–C9.1 в фикстуре six-part — 2 ортогональных сегмента `(142000,150000)→(142000,200000)→(192000,200000)` (вместо одной диагонали), общее число сегментов после ConnectPins 16→18; после Disconnect снова 16, цепь `NEWNET` удалена.
- Тесты: `tests/agent_project/test_transactions_tx01.py` + новый `test_connect_pins_routes_orthogonally_and_disconnect_removes_route` — 17 passed; `test_mcp_qa_e2e.py` — обновлено ожидание `wire_segment_count == 18` (MCP-ROUTE-01), 6 passed; `tests/agent_api` + `tests/agent_project` — **101 passed** (basetemp `%TEMP%\gigatool\pt-route-full3`); ruff — All checks passed.
- Не сделано по MCP-ROUTE-01: `MoveComponentCommand` с прикреплёнными проводниками остаётся `WIRE_MOVE_BLOCKED` (перемаршрутизация при переносе не реализована); не найдено лёгкого сценария отказа роутинга для отдельного теста `ROUTE_FAILED` (R8/C8 в одной точке даёт `COINCIDENT_PINS`).

## Правило отчётности: JPEG-скриншоты (2026-12-24, по просьбе владельца)

- В план почасового цикла (`Chat-5\autocontinue\prompt.txt`, пункт 5) добавлено: при любых проверках интерфейса/приложения обязательно делать скриншоты окна (как всё выглядит и что меняется) и сохранять их в сжатом JPEG (качество ~60, ширина до 1280 px) в `C:\Users\User\Documents\MultiTool\HomeChats\Chat-5\screenshots\` с понятными именами; в отчёте указывать пути к скриншотам.
- Первый обход установленной копии (`GOST Schematic CAD - Desktop IPC Preview`, `gost-cad-desktop.exe`) выполнен 2026-12-24: 12 JPEG-скриншотов (всего ~379 KB): 01-main (главный экран, библиотека УГО 119, лист A4), 02-menu-file, 03-menu-edit, 04-menu-help, 05-settings, 06-commands (Ctrl+K), 07-inspector, 08-theme-dark, 09-export, 10-transistor, 11-erc-check (панель ERC/DRC «Без замечаний»), 12-scale-menu.
- Приложение открыто и закрыто штатно (кнопка «Закрыть»); после закрытия процесс `gost-cad-desktop` не найден.

## Push в GitHub и расширение плана автозапуска (2026-12-24, по просьбе владельца)

- Ветка `r75/dot-installer-fit` отправлена в origin: `e6b2a53e..5a576b1f` (7 коммитов, включая MCP-TXN-01, MCP-CAT-01, MCP-CONFLICT-01, MCP-VISION-01, MCP-QA-01, MCP-ROUTE-01). `git status -sb` — ветка синхронизирована с `origin/r75/dot-installer-fit`; origin head = `5a576b1f`.
- Владелец разрешил в дальнейшем коммитить и пушить ветку после каждого цикла (пункт 4 нового промпта).
- `Chat-5\autocontinue\prompt.txt` переписан: цикл 35–40 минут реальной работы, несколько задач за цикл (довести выбранную до результата; при блокере — следующая по приоритету; при остатке времени — ещё одна задача), обязательные тесты/ruff и обновление файлов состояния, push ветки после коммита, скриншоты JPEG для GUI-проверок.
- Планировщик Windows `MultiTool-Chat5-AutoContinue` без изменений: ежечасный запуск в :05, скрипт `autocontinue.ps1` читает обновлённый `prompt.txt`.

## MCP-ROUTE-01, продолжение: MoveComponent с двухконтактными цепями (2026-12-24)

- `src/gost_schematic/agent_project/service.py`: ветка `MoveComponentCommand` теперь умеет перемаршрутизировать привязанные проводники, если каждая затронутая цепь — двухконтактная (пин переносимого компонента + один фиксированный пин другого компонента) и весь её маршрут — один связный остров между этими двумя пинами. Для такой цепи старые сегменты удаляются, `route_circuit_two_pins` строит новый ортогональный маршрут от новой позиции пина к фиксированному пину (существующие провода — foreign-препятствия), результат проходит общую валидацию модели. Всё остальное (общие ветвящиеся цепи вроде TOP/RIGHT, несколько сегментов на цепь, стыки с пинами того же компонента) по-прежнему fail-closed `WIRE_MOVE_BLOCKED` — авторство junction не реализовано.
- Проверено пробой: R9 (цепь NEWNET, 2 сегмента после ConnectPins) переносится (150000,150000)→(160000,160000): маршрут `(152000,160000)→(152000,200000)→(192000,200000)`, валидация ExternalWireGraph без ошибок; перенос C3 (общая цепь TOP/RIGHT) — `WIRE_MOVE_BLOCKED`; перенос R9 обратно — успешен.
- Теперь `tests/agent_project/test_transactions_tx01.py` — 18 passed (новый `test_move_component_with_two_contact_net_reroutes`); `tests/agent_api` + `tests/agent_project` — **102 passed** (basetemp `%TEMP%\gigatool\pt-move-full`); ruff по `service.py` и тесту — All checks passed.
- Осталось по MCP-ROUTE-01: многоконтактные ветвящиеся цепи и `RouteTwoPins` как отдельная команда; тест отказа `ROUTE_FAILED` для MoveComponent не найден (лёгкий сценарий — блокировка, а не отказ роутера).

### MCP-QA-01, дополнение (2026-12-24): export-граница

- В `tests/agent_project/test_mcp_qa_e2e.py` добавлен 7-й тест `test_mcp_surface_has_no_export_write_and_no_artifacts`: через реальный stdio — ровно 17 инструментов, ни одного с `export` в имени, `render_project` возвращает PNG как `ImageContent` (не пишет файл), `describe_project` без ключа `artifacts`; после сессии `(workspace / "artifacts")` не существует.
- Это подтверждает намеренную границу: `export_project_view` (доверенный локальный экспорт в `service.py`, `repository.write_view`) не экспонирован как MCP-инструмент — агент получает только inline-рендер; запись артефактов остаётся у хост-приложения.
- Проверки: `test_mcp_qa_e2e.py` — 7 passed; `tests/agent_api` + `tests/agent_project` — **103 passed** (basetemp `%TEMP%\gigatool\pt-qa-export-full`); ruff — All checks passed.
- Остаётся по MCP-QA-01: GUI roundtrip (Computer Use + JPEG-скриншоты); cancellation — ограничение клиентского SDK (не доказана).

## MCP-QA-01: GUI roundtrip (2026-12-24)

- Приложение `GOST CAD Desktop IPC Preview` открыто штатно, выполнен сценарий: главный экран → «Сохранить» → диалог «Сохранение» → введено имя `Светодиод от 5 В — MCP-QA-01 roundtrip.json` → «Сохранить» → файл создан → «Файл» → «Открыть…» → выбран он же → файл открыт в приложении.
- Файл: `C:\Users\User\Documents\Тестовые проекты Схематика\Светодиод от 5 В — MCP-QA-01 roundtrip.json` (637 356 байт; SHA256 `5596821A…7E194A`); формат `gscad-project` v2: `project.components=3`, `project.nets=3`, `title="Пример: светодиод от 5 В"`, `sheets=1`. Исходный `Светодиод от 5 В.json` не перезаписывался (SHA256 `972BFF53…3605`, mtime 21.12.2026 6:03).
- Наблюдение: сохранённый GUI-файл — формат ProjectV2 редактора (3 компонента, 3 цепи), а не E3-снимок MCP (`six-part`: 6/5/16) — это разные модели; существующий `test_mcp_saved_stdio.py` от этого не зависит (он использует только E3-workspace).
- Скриншоты JPEG в `Chat-5\screenshots\`: `13-gui-roundtrip-start.jpeg`, `14-gui-canvas.jpeg`, `14b-gui-before-save-dialog.jpeg`, `15-save-dialog.jpeg`, `16-after-save.jpeg`, `17-open-dialog.jpeg`, `18-opened-roundtrip.jpeg`. Промежуточных PNG не осталось.
- Приложение всё ещё запущено (pid 8492) — закрыть штатно кнопкой «Закрыть». Вывод: GUI roundtrip (сохранение/открытие файла через GUI) работает; после закрытия зафиксировать в TEST-MATRIX и закрыть пункт QA-матрицы.
- Приложение закрыто штатно: после кнопки «Закрыть» процесс gost-cad-desktop не найден. В папке скриншотов 19 JPEG (промежуточных PNG нет).

## MCP-ROUTE-01, продолжение: MoveComponent с ветвящимися цепями (2026-12-25)

- Правка src/gost_schematic/agent_project/service.py (незакоммиченная, в рабочем дереве) доведена до рабочего состояния: в ветке _plan_branch_move из foreign-проводов исключаются сегменты той же цепи, инцидентные якорю (иначе их hazard-бокс накрывает якорь → ROUTE_PORT_BLOCKED), а ранее проложенные ветви этого же переноса добавляются в foreign как planned_wires (иначе TAP и TOP у L1 пересекались по y=61000 → WIRE_NET_SHORT). Удалены неиспользуемые ranch_candidate, junction_points.
- Проверено пробой: C3 (111000,91000) — gen 2, 17 сегментов (было 16), 3 junction без изменений, TOP-хвост (102000,91000)→(102000,80000)→(40000,80000), RIGHT-хвост (120000,91000)→(120000,80000); L1 (88000,52000) — gen 2, 25 сегментов, 3 junction, TOP/TAP/RIGHT перемаршрутизированы без пересечений. R1/C1 по-прежнему WIRE_MOVE_BLOCKED (цепи LEFT/BOTTOM/TAP/RIGHT не ветвятся по правилу _plan_branch_move — у них привязанные сегменты не по одному на пин).
- Тест 	est_move_component_with_conductors_blocked заменён на 	est_move_component_with_branching_nets_reroutes_tails (C3 переносится, junctions и остаток графа сохранены, 17 сегментов).
- Проверки: 	est_transactions_tx01.py — **18 passed**; 	ests/agent_api + 	ests/agent_project — **103 passed** (basetemp %TEMP%\gigatool\run-full-*); ruff по изменённым файлам — All checks passed.
- Осталось по MCP-ROUTE-01: RouteTwoPins как отдельная команда; тест отказа ROUTE_FAILED для MoveComponent; перенос компонентов с несимметричным ветвлением (R1/C1) — вне текущего правила fail-closed.

## MCP-ROUTE-01, продолжение: команда RouteTwoPins и отказ ROUTE_FAILED (2026-12-25)

- В commands.py добавлена RouteTwoPinsCommand (pins, 	ype="RouteTwoPins"), описана в llowed/equired, command_from_dict и alidate_mutation_command; экспортирована из gent_project/__init__.py.
- В service.py в _apply_commands добавлена ветка RouteTwoPinsCommand: проверяет, что оба пина — члены одной существующей цепи ровно из двух контактов (PIN_NOT_CONNECTED / ROUTE_NET_NOT_TWO_CONTACT), снимает старый проводной путь цепи (через _connected_segments_between), строит новый через oute_circuit_two_pins с остальными проводами как foreign; при отказе роутера — ROUTE_FAILED с кодами диагностик; финальный граф и штрихи сохраняют остаток и новый маршрут.
- Тесты в 	est_transactions_tx01.py: 	est_route_two_pins_replaces_path_and_keeps_rest_valid (перемаршрутизация NEWNET, граф/стыки/члены цепи сохранены), 	est_route_two_pins_fails_closed_when_router_refuses (нерутинный TAP-обход → ROUTE_FAILED с ROUTE_CELL_LIMIT, ревизия не записана), 	est_route_two_pins_rejects_unknown_or_multi_member_net (PIN_NOT_CONNECTED, ROUTE_NET_NOT_TWO_CONTACT, head не изменён).
- Замечание: RouteTwoPins для TAP на нерутинном пути даёт ROUTE_CELL_LIMIT (окно поиска сетки при max_cells=50000 не находится в пределах лимита); для NEWNET детерминированный роутер даёт тот же маршрут, что ConnectPins, — транзакция возвращает текущий head (no-op).
- Проверки: 	est_transactions_tx01.py — **21 passed**; 	ests/agent_api + 	ests/agent_project — **106 passed** (basetemp %TEMP%\gigatool\run-full-*); ruff по изменённым файлам — All checks passed.
- Осталось по MCP-ROUTE-01: перенос R1/C1 остаётся fail-closed (WIRE_MOVE_BLOCKED); ROUTE_CELL_LIMIT на нерутинных путях ветвящихся цепей — ограничение 
oute_circuit_two_pins (max_cells).

## Итоги сеанса 2026-12-25 (ветка `r75/dot-installer-fit`, HEAD `7c6ee877`)

- **Коммиты MCP:** MCP-CAT-01, MCP-CONFLICT-01, MCP-VISION-01 закоммичены в `5a576b1f` (`mcp_server/catalog_tools.py`, `agent_project/repository.py` с `HEAD.lock`, `agent_api/visual_loop.py`; тесты `tests/agent_project/test_mcp_catalog_stdio.py`, `tests/agent_project/test_mcp_conflict_agents.py`, `tests/agent_api/test_visual_loop.py`). MCP-ROUTE-01 закоммичен полностью (`5a576b1f`, `95968600`, `300cd036`, `7c6ee877`), незакоммиченных правок нет; осталось: R1/C1 fail-closed (`WIRE_MOVE_BLOCKED`) и `ROUTE_CELL_LIMIT` на нерутинных путях.
- **MCP-CLIENT-01 (Codex CLI):** в `C:\Users\User\.codex\config.toml` добавлен `[mcp_servers.gost_schematic]` (cwd `gost-schematic`, env `GSE_P11_*`); `codex mcp get gost_schematic` показывает enabled; отдельный stdio-прогон с этим env дал 17 инструментов и рабочий `schematic_list_projects`. Осталось: смоук через `codex exec` и перезапуск MultiTool (self-клиент).
- **MCP-TL494-01 (субагент):** локальный эталон найден в репо — `ui/fixtures/tl494-source-e695-v2.gscad.json` (`gscad-project` v2, 23 компонента, 15 цепей, 62 PinRef, 16 выводов DA1, 2 неэлектрических b — сходится с E695; SHA-256 `6056ABA68E49631979AB6EACE2F3C2CABC09974FEB26FA59D946B8837B2EDCC2`), но `WireSegments=0`, `junctions=0`: все цепи unrouted, 91 провод/37 junction из handoff в v2 отсутствуют; provenance `source_sha=e695c415fdced164b0e0c39c5249d030795a0aa6`. Подчасть `ui/fixtures/tl494-subset-e695-v2.gscad.json` (3 компонента, 3 цепи). `TL494CN` (`part_id reference.tl494cn`) есть только внутри фикстуры, в Python-каталоге `gost_schematic` отсутствует; E3-импорта/бенчмарка нет. Статус: не BLOCKED по источнику — нужна реализация (каталог TL494CN, импорт/трассировка v2, бенчмарк).
- **Причина R1/C1 fail-closed (субагент):** `_plan_move_reroutes` — `len(members) != 2` для цепи TOP; `_plan_branch_move` — `anchor_touch` пуст.
- **MCP Tasks (субагент):** в `mcp` 1.30.0 tasks помечены deprecated/legacy (SEP-1686 удалён из спецификации, низкоуровневый `server.experimental`), FastMCP не поддерживает; рекомендация — оставить MCP-TASKS-01 в P2 (D-36).
- **Аудит QA (субагент):** 4 MCP-инструмента без negative-тестов; документация устарела — описывает 6 инструментов вместо 17.
- **Ревью `service.py` (субагент, 5 замечаний, в работу):** (1) обход junction в `_connected_segments_between`; (2) foreign без новых сегментов; (3) штрих не из заменяемого сегмента; (4) `_plan_branch_move` — `len(attached) != len(old_pins)` и отсутствие уникальности на пин; (5) `_move_keepouts` — неиспользуемые параметры.
- Файлы состояния обновлены: BACKLOG (MCP-CAT-01, MCP-CONFLICT-01, MCP-VISION-01, MCP-ROUTE-01, MCP-CLIENT-01, MCP-TXN-01, MCP-TL494-01, MCP-TASKS-01), TEST-MATRIX (M-23, M-24), DECISIONS (D-36, D-37).

## MCP-ROUTE-01 + QA: исправления по ревью и доки (2026-12-25, коммит `61cce2fa`)

- Исправлено в `src/gost_schematic/agent_project/service.py` (ревью-находки, подтверждены основным чатом): (1) `_connected_segments_between` — соседство по общим концам **или** по общей явной точке `junctions` (конец/внутренняя точка сегмента), `_plan_move_reroutes` получает `junctions` и вызывается однократно; (2) ветка MoveComponent через `_plan_move_reroutes` пополняет foreign новыми сегментами после каждой цепи; (3) штрих перемаршрутизации берётся из заменяемого сегмента/цепи (RouteTwoPins — из исходного `strokes` по удалённым сегментам); (4) `_plan_branch_move` возвращает штрих хвоста.
- Тесты `test_transactions_tx01.py`: +4 новых (две двухконтактные цепи с разными штрихами; ветвящийся MoveComponent сохраняет штрих; RouteTwoPins сохраняет штрих; junction-обход только по явным junction), обновлён `test_disconnect_of_shared_route_fails_closed_without_write` (допустимый fail-closed код `JUNCTION_OWNER_AMBIGUOUS`).
- Новый `tests/agent_project/test_mcp_tool_matrix_extra.py`: 5 тестов — negative для `render_overview`, `inspect_connection`, `list_views`, `preview_symbol`; happy для `visual_loop_metrics`.
- Доки `docs/ai-integration/{{mcp-vision,p11-readonly-project-service,codex-cli-smoke}}.md` обновлены (17 инструментов, opt-in `apply_transaction`, env `GSE_P11_*`, пути приведены к `C:\Users\User\...`).
- Проверки (основной чат): `tests/agent_api` + `tests/agent_project` — **115 passed** (basetemp `%TEMP%\gigatool\run-full-*`); ruff по изменённым файлам — All checks passed.
- Решение D-38: остаток ROUTE (R1/C1 и ROUTE_CELL_LIMIT) оставлен fail-closed в этом цикле; вынести отдельной задачей.

## MCP-TL494-01: каталог TL494CN и коннекторов добавлен (2026-12-25, коммит `848344ba`)

- Субагент добавил в каталог: `src/gost_schematic/catalog/parts/reference/{tl494cn,connector.x1,connector.x2}.json` и `src/gost_schematic/catalog/symbols/reference/{...}.json` — TL494CN 16 выводов (DRAFT, геометрия из эталона: прямоугольник 60[х]92 мм, выводы 10..80 мм); новый тест `tests/agent_project/test_tl494_reference_catalog.py`. Все 11 типов деталей эталона теперь резолвятся в Python-каталоге.
- Интеграционный тест `tests/test_qa_final_pr39_integrated_catalog.py` адаптирован: дистанция LINK увеличена с ±60000 до ±90000 мкм — иначе 16-пиновый TL494CN в роли blocker давал совпадение pin 7 с R2.1 (ROUTE_PORT_BLOCKED); теперь 18 passed.
- Проверки: новый тест + tx01 — 27 passed; tests/agent_project — 84 passed (субагент); интегр. тест каталога — 18 passed; ruff — All checks passed. Остаются наследственные падения на Windows из-за CRLF/SHA (test_catalog_cycle7_semiconductors — 1, test_qa_final_pr39 — SHA-1), не связанные с изменением каталога.
- Codex CLI smoke (MCP-CLIENT-01): `codex exec` (read-only, ephemeral) — MCP-сессия Codex установлена (protocol 2025-06-18, `gost-schematic-vision` 1.30.0, ListToolsRequest, `mcp.binding_catalog` tool_count=17), но модельный turn упал до вызова модели (403 chatgpt.com, workspace routing discovery failed). Наблюдения: `server/discover` даёт 31 validation error (шум), затем ок; `-c ...GSE_P11_WRITE_ENABLED="false"` требует строку TOML, не bool.
- ROUTE_CELL_LIMIT: фоновая проба — `route_circuit_two_pins` для TAP-обхода даёт `ROUTE_CELL_LIMIT` и при `max_cells=150000` → путь не найден ни в одном окне; лимит не единственная причина.

## MCP-TL494-01: конвертер v2→E3, блокер импорта и инструкции MCP (2026-12-25, коммит `c13a08e1`)

- Субагент добавил `src/gost_schematic/agent_project/tl494_reference.py`: `load_v2_source`, `build_reference_circuit` (23 компонента из instances: origin_um, rotation_deg, mirror_x; 15 цепей из nets через component_id→refdes; ExternalWireGraph(0,0)), `import_reference_project`, `non_electrical_items` (2 graphics source_b_continuation + 1 label b). Тест `tests/agent_project/test_tl494_e3_project.py` (4 теста).
- Импорт эталона в E3 заблокирован валидатором (без обхода): `validate_circuit` — 0 ошибок, 28 предупреждений (23 UNAPPROVED_SYMBOL, 5 POLARITY_UNVERIFIABLE); `validate_external_wires` — 77 ошибок: 62 WIRE_PIN_UNWIRED + 15 WIRE_NET_DISCONNECTED → VALIDATION_REJECTED; workspace пуст.
- Второй субагент: instructions в `src/gost_schematic/mcp_server/server.py` актуализированы (17 инструментов: 6 vision + visual_loop_metrics, 5 saved-project read, 4 catalog, 1 opt-in write schematic_apply_transaction с типами команд, CAS, идемпотентностью; убрано «No mutating tools exist»); новый тест `tests/agent_project/test_mcp_instructions.py`.
- Проверки (основной чат): новые тесты — 5 passed; tests/agent_api + tests/agent_project — 122 passed (basetemp %TEMP%\gigatool\run-full-*); ruff по изменённым файлам — All checks passed.
- Коммит c13a08e1 (4 файла, +516/−3) запушен в r75/dot-installer-fit (848344ba..c13a08e1).

## MCP-ROUTE-01: MoveComponent для R1 и C1 (2026-12-26, коммит `85476bf8`)

- Расширена `_plan_branch_move` (service.py:775-886): в диспетчер передаются junctions; для attached-сегмента ищется ближайшая от пина Т-точка (конец другого сегмента той же цепи, лежащий на сегменте, либо явный junction); хвост «пин → Т-точка» заменяется маршрутом, остаток «Т-точка → дальний конец» сохраняется как remainder-сегмент с тем же net и stroke; при отсутствии Т-точек anchor = дальний конец сегмента, допускается пин другого компонента (R2.1 для LEFT у R1, L1.3 для TAP у C1).
- Тесты tx01: `test_move_r1_splits_shared_top_at_t_junction_and_keeps_left_pin_anchor`, `test_move_c1_splits_shared_top_at_t_junction_and_keeps_tap_bend` — 27 passed; всего agent_api+agent_project — 124 passed; ruff чист.
- R1 и C1 фактически переносятся (R1→(12000,22000), C1→(52000,22000)): junctions сохранены, состав цепей не изменён, 19 сегментов, ERC без ошибок. Ограничения: несколько Т-точек в одном сегменте режутся по ближайшей; несколько attached на один пин — fail-closed.
- Анализ (explore): MCP сейчас не может создавать цепи >2 контактов — ConnectPins жёстко 2 пина, пин из существующей цепи даёт NET_MERGE_DENIED; RouteTwoPins требует len(members)==2. Для бенчмарка TL494 (11 из 15 цепей многоконтактные) предложена команда AttachPinToNetCommand + маршрутизация по якорю (средний объём, дизайн без реализации).

## MCP-TL494-01 / MCP-ROUTE-01: команда AttachPinToNet (2026-12-26, коммит `5f7604c2`)

- Реализована `AttachPinToNetCommand(pin, net_name)` (commands.py, __init__.py) и ветка в `_apply_commands` (service.py): `UNKNOWN_NET`, `_pin_world_position` (UNKNOWN_COMPONENT/UNKNOWN_PIN), отказ `PIN_ALREADY_CONNECTED` (в т.ч. для пина уже в этой же цепи); выбор якоря на проводнике цепи (концы, изломы, junction, ортогональная проекция для Т-ответвления), якоря на чужих цепях отбрасываются; маршрут через route_two_pins с keepouts/foreign по образцу _plan_branch_move; при контакте с серединой провода добавляется junction; `ROUTE_FAILED` если нет проводника/якоря/маршрута.
- MCP-контракт: writes.py docstring, server.py instructions (AttachPinToNet в списке команд), test_mcp_instructions.py.
- Тесты tx01: успешное присоединение R10.1 к NEWNET с новым junction; отказы UNKNOWN_NET/UNKNOWN_PIN/UNKNOWN_COMPONENT/PIN_ALREADY_CONNECTED без частичной записи; разбор MCP-конверта command_from_dict. Итого tx01 — 30 passed; полный `tests/agent_api` + `tests/agent_project` — 127 passed; ruff — All checks passed.
- Коммит 5f7604c2 (7 файлов, +373/−10) запушен: 85476bf8..5f7604c2.
- Анализ (explore): через MCP пока нельзя создать новый E3-проект (нет инструмента); предложен `schematic_create_project(project_id, title, idempotency_key)` за GSE_P11_WRITE_ENABLED=1 + allowlist; пустой Circuit/Graph проходит ERC (validate_circuit/validate_external_wires пусты); учесть статичный allowlist и рендер пустого проекта.

## MCP-TL494-01: MCP-инструмент schematic_create_project (2026-12-26, коммит `46b18454`)

- `ProjectService.create_empty_project(project_id, title, idempotency_key)` (service.py:75): канонические UUID project_id/idempotency_key (INVALID_ARGUMENT), title (непустая до 256), вызывает `import_circuit(Circuit((), ()), ExternalWireGraph((), ()), strokes_um=(), scenario=None)`; тот же ключ+данные → тот же HEAD; другой ключ на существующем → `PROJECT_ALREADY_EXISTS`; тот же ключ с другими данными → `IDEMPOTENCY_CONFLICT`.
- `mcp_server/writes.py:76-124`: зарегистрирован tool `schematic_create_project(project_id, title, idempotency_key)` в register_write_tools (WriteProjectAccess.from_environment(); scope.require(project_id)); ответ: schema_version, project_id, project_revision, generation, component_count, net_count, wire_segment_count, created=True; аннотации readOnlyHint=False, destructiveHint=False, idempotentHint=True, openWorldHint=False.
- 17→18 инструментов: обновлены server.py instructions (2 write-инструмента), test_mcp_qa_e2e.py, test_mcp_instructions.py, docs/ai-integration/{mcp-vision,p11-readonly-project-service,codex-cli-smoke}.md.
- Новый тест tests/agent_project/test_mcp_create_project.py (5 тестов, stdio): отказ без GSE_P11_WRITE_ENABLED; UUID вне allowlist; создание (generation 1, нули); replay/PROJECT_ALREADY_EXISTS/IDEMPOTENCY_CONFLICT; затем apply_transaction AddComponent reference.tl494cn (generation 2) и устаревший CAS отклонён; describe/validate пустого — без ошибок.
- Ограничение: schematic_render_project на пустом проекте падает ValueError «Cannot render an empty sheet» (rendering/sheet_svg.py:78) — вне зоны; отмечено в docs (p11).
- Проверки (основной чат): целевые тесты — 53 passed; полный tests/agent_api + tests/agent_project — 132 passed; ruff — All checks passed. Коммит 46b18454 (9 файлов, +394/−50) запушен (5f7604c2..46b18454).
- План сценария TL494 через MCP (explore): 23 компонента (rotation 0, mirror false), 15 цепей; 71 команда: create_project + 23 AddComponent + 15 ConnectPins (4 двухконтактные + 11 многоконтактных) + 32 AttachPinToNet; риск ROUTE_CELL_LIMIT у OSCILLATOR_CT (pad 4 → 48 393, pad 8 → 52 089 > 50 000 ячеек) и длинных ветвей COMMON; AddComponent не проверяет пересечения; nominal/scenario не нужны.

## MCP-TL494-01: бенчмарк-сценарий через MCP — частичный проход 3/15 цепей (2026-12-26, коммит `adb01d91`)

- Субагент добавил `tests/agent_project/test_tl494_mcp_benchmark.py` (409 строк): через реальный MCP stdio ClientSession: `schematic_create_project` (generation 1) → одна CAS-транзакция `AddComponent` × 23 (generation 2) → по одной транзакции на цепь (ConnectPins + AttachPinToNet): прошли 3 цепи из 15 — a_INPUT_PLUS, COMMON, SWITCH (23 из 62 PinRef; generation 5); describe совпадает по 23 компонентам и 3 цепям, validate без error.
- Блокер: цепь 4/15 TRANSFER — `ROUTE_FAILED: AttachPinToNet cannot route VD1.1 to TRANSFER: ROUTE_CELL_LIMIT` (транзакция откатывается целиком, HEAD не меняется). Тест оформлен честным `pytest.xfail` с точной причиной; прогон основного чата — 1 xfailed за 344,84 с (5:44); ruff — All checks passed.
- Проверенные варианты (субагент): TRANSFER на проекте только с компонентами проходит (3,3 с); другие пары/порядки в TRANSFER после первых 3 цепей — ROUTE_CELL_LIMIT; перенос TRANSFER раньше даёт блокер на SWITCH; порядок «сначала двухконтактные» — блокер на a_INPUT_PLUS.
- Анализ (explore): `max_cells=50000` по умолчанию в two_pin_sheet.py:42 и two_pin_orthogonal.py:149, вызовы service.py его не передают; pad=4/8 → 48 393/52 089 (C7.1–DA1.5; по установленному каталогу 48 051/51 731); ROUTE_CELL_LIMIT возвращается сразу; подъём дефолта до 60000–70000 (или передача max_cells в service.py) — минимальный фикс, но время расчёта ~16 с на 48k ячеек; tests/agent_project/test_transactions_tx01.py:694-735 ждёт ROUTE_CELL_LIMIT без явного max_cells.
- Коммит adb01d91 (1 файл, +409) запушен (46b18454..adb01d91).

## MCP-TL494-01: лимит маршрутизации 120k; бенчмарк — 4/15 цепей (2026-12-26, коммит `c66cd849`)

- В `service.py:43` добавлен `_CONNECTION_ROUTE_MAX_CELLS = 120_000`; передан в ConnectPins (route_circuit_two_pins, ~529) и AttachPinToNet (route_two_pins, ~779); RouteTwoPins/MoveComponent остались с дефолтом 50_000 — tx01/роутер-тесты не затронуты.
- Проба (субагент): max_cells 80k и 100k TRANSFER не проходят (174 с, 261 с); 120k проходят за ~115 с (нужен pad=96, окно ~113 700 ячеек).
- Бенчмарк test_tl494_mcp_benchmark.py (основной чат: 1 xfailed за 271,71 с): проходят 4/15 цепей — a_INPUT_PLUS, COMMON, SWITCH, TRANSFER (27/62 PinRef, generation 6). Блокер 5/15 OUT_BEFORE_FUSE: AttachPinToNet cannot route C5.2 to OUT_BEFORE_FUSE: ROUTE_CELL_LIMIT, но по анализу субагента это не лимит: область C5.2 замкнута препятствиями (583 клетки, 58×9 мм), пути нет ни при каком окне.
- Проверки: tx01 — 30 passed; ruff — All checks passed; тесты роутера/PR39: 376 passed; 2 failed + 74 errors в test_qa_final_pr39* — предсуществующее расхождение frozen-исходников (SHA), не связано с правкой.
- Анализ (explore): _search — 4-связный Dijkstra по (x,y,направление) без эвристики; адаптер даёт сотни боксов (дубли/вложенность routing_boxes, _move_keepouts + повторное добавление); варианты — дедуп/предрастеризация, A*; без расширения окна не выйдет.
- Коммит c66cd849 (2 файла, +34/−30) запушен (adb01d91..c66cd849).

## MCP-TL494-01: A*-роутер и порядок цепей — 5/15 (2026-12-26, коммиты `b92a6046`, `af713874`)

- `two_pin_orthogonal.py` (77–158, 160–277): hazard-боксы растеризуются один раз в маски заблокированных рёбер (2D-разностный массив; эквивалентность segment_intersects_box проверена на 600 случайных наборах); _search переведён на детерминированный A* с манхэттенской эвристикой (цена «длина, затем изгибы»). Бенчмарк TL494: 274,3 с → 12,1 с (~22,6×), исход 4/15. Проверки роутера: 295 passed; tx01+бенчмарк: 48 passed + 1 xfailed; ruff — All checks passed.
- Перебор порядка цепей (субагент): выбран `a_INPUT_PLUS → SWITCH → TRANSFER → OUT_BEFORE_FUSE → COMMON → остальные` — 5/15 цепей (a_INPUT_PLUS, SWITCH, TRANSFER, OUT_BEFORE_FUSE, COMMON; 31/62 PinRef, generation 7), блокер 6/15 `b_NEGATIVE_OUTPUT`: `ConnectPins FU1.2–X2.1: ROUTE_CELL_LIMIT`. Вариант 1 (OUT перед TRANSFER) — 3/15 (C5.2); вариант 2 (fallback C5.2–C6.2) — 3/15 (SWITCH, L1.2–VT1.2).
- Анализ C5.2 (explore): C5.2=(234,18) мм, C6.2=(302,18); COMMON обходит C5 снизу, TRANSFER сверху — замкнутая полоса; рекомендации по порядку цепей дали вариант 3.
- Тест `tests/agent_project/test_tl494_mcp_benchmark.py` обновлён (NET_ORDER, _ordered_nets, ожидания 5/net 6/generation 7, xfail). Прогон основного чата: 1 xfailed за 126,03 с; ruff — All checks passed.
- Коммиты: b92a6046 (A*: 1 файл, +124/−16), af713874 (тест: +70/−33); запушены (c66cd849..b92a6046..af713874).

## MCP-TL494-01: перебор порядка цепей — 10/15 (2026-12-26, коммит `bbe8ab91`)

- Перебор порядка/пар (субагент): лучший вариант — `a_INPUT_PLUS → SWITCH → TRANSFER → OUT_BEFORE_FUSE → b_NEGATIVE_OUTPUT → RC_CORRECTION → CONTROL_REFERENCE → SOFT_START → GATE_DRIVE → COMMON → ERROR_INPUT → FEEDBACK → ADJUSTED_DIVIDER → OSCILLATOR_CT → OSCILLATOR_RT`; overrides: SOFT_START ConnectPins DA1.4–R6.1 (затем Attach R1.2, C3.2); GATE_DRIVE ConnectPins VT1.1–R8.1 (затем Attach DA1.9, DA1.10).
- Итог бенчмарка: 10/15 цепей (49/62 PinRef, generation 12), блокер 11/15 `ERROR_INPUT` (`ConnectPins DA1.2–R2.2: ROUTE_CELL_LIMIT`). Проверка основного чата: 1 xfailed за 238,40 с; ruff — All checks passed. Коммит bbe8ab91 (1 файл, +84/−42) запушен (af713874..bbe8ab91).
- Анализ (explore): X2.1 запирается в кармане после COMMON (обход снизу) и OUT_BEFORE_FUSE (стена сверху); другая пара ConnectPins при том же префиксе бесполезна; главный рычаг — порядок цепей; для COMMON можно попробовать ConnectPins X1.2–VT1.3 вместо X1.2–X2.2.

## MCP-TL494-01: перебор 111 вариантов порядка/пар — 10/15 не улучшено (2026-12-26, без изменений кода)

- Два раунда перебора (субагент-экспериментатор + аналитик explore): COMMON X1.2–VT1.3 / X1.2–R8.2, ERROR_INPUT ConnectPins R4.1–C4.1 в разных позициях, 12 пар/порядков Attach для ERROR_INPUT, CONTROL_REFERENCE/SOFT_START после ERROR, ERROR последним, ADJUSTED_DIVIDER/OSC/FEEDBACK после COMMON, варианты до COMMON — максимум 10/15; блокер ERROR_INPUT (DA1.2–R2.2: ROUTE_CELL_LIMIT) перестановками не обходится. Тест и src не менялись; коммитов нет (HEAD bbe8ab91).
- Анализ (explore): DA1.2=(284,206), R2.2=(166,74); R2.2 заперт корпусом R2/коридором R2.1 + обходами CONTROL_REFERENCE и SOFT_START (R6.1→R1.2, C3.2); DA1.2 — стволами SOFT_START (DA1.4), COMMON (DA1.1/DA1.7), a_INPUT_PLUS (DA1.8) и коридорами DA1.1/3; ROUTE_CELL_LIMIT здесь = ROUTE_NO_PATH на почти всём листе (pad≈110 мм > 120 000 клеток).
- Вывод: нужен не перебор порядка, а изменение маршрутизации/размещения/алгоритма (или иной план сценария).

## MCP-TL494-01: масштабирование компоновки не помогло; требования 13-TL494-BENCHMARK (2026-12-26, без изменений кода)

- Эксперимент (субагент, temp): масштабирование координат компонентов ×1.2/×1.5/×2.0 (от левого-нижнего угла, округление до 1 мм) — число пройденных цепей падает: ×1.0 — 10/15 (блокер ERROR_INPUT, 236 с), ×1.2 — 9/15 (COMMON Attach C5.1), ×1.5 — 6/15 (CONTROL_REFERENCE R1.1), ×2.0 — 2/15 (TRANSFER VD1.1). Причина: при росте расстояний растёт окно поиска при том же бюджете 120k клеток; раздвижение компоновки не обходит D-48. Скрипты/результаты — %TEMP%\gigatool\sub-layout.
- Explore по origin/docs/deepseek-goal-20261221/docs/deepseek-goal/13-TL494-BENCHMARK.md: обязателен электрический граф (23 компонента, 15 net, 62 PinRef, 16 выводов TL494), но 1:1 совпадение координат не требуется («выполняет компоновку и трассировку», «сравни граф, геометрию, количество изгибов, пересечения, читаемость»); также нужны сверка выводов/nets, ERC/DRC, визуальный цикл (ImageContent, метрики), экспорт SVG/PNG, сохранение, открытие в Windows → изменение → сохранить → перечитать через MCP, сравнение графа/геометрии/изгибов/пересечений/читаемости. В текущем бенчмарке отсутствуют: GUI-изменение с перечитыванием через MCP, сравнение метрик геометрии, визуальный цикл/рендер на полном проекте.
- Codex CLI smoke: повтор 2026-12-26 неудачен — codex exec (read-only, ephemeral) не доходит до модели: workspace routing discovery failed (reconnect 5/5 ×2), как и раньше (сеть/доступ); попытка с -c дала ошибку TOML-типа (PowerShell цитаты), без -c — сетевой блокер. MCP-CLIENT-01 остаётся.

## MCP-TL494-01: частичные этапы бенчмарка закрыты; первопричина блокера — COMMON-ветка R6.2 (2026-12-26, коммит `b07504be`)

- Субагент (general): `tests/agent_project/test_tl494_mcp_benchmark.py` расширен на частичном проекте 10/15 (+367/−34): (1) `schematic_render_project` с `include_svg=True` (1 PNG + 2 TextContent: метаданные и SVG; `png_sha256`, `view_svg_sha256`, `svg_included`, слои SVG), `mode="diagnostic"` (`data-layer="geometry-review"`, другой `source_svg_sha256`/`view_id`/PNG/SVG), `reference="DA1"` (кроп, `selector={"component":"DA1"}`, `svg_included=False`); (2) persistence/readback во второй MCP-сессии (list_projects содержит PID; open/describe/validate совпадают, модель идентична); (3) негативные пути/CAS: устаревшие `expected_revision`/`expected_generation` → `CONFLICT`, неразрешённый project_id → `PROJECT_ACCESS_DENIED`, неизвестный revision → `REVISION_NOT_FOUND`, `mode="review"` → `INVALID_MODE`; (4) литеральный оракул `LITERAL_COMPONENTS` (23) и `LITERAL_NET_MEMBERS` (15 цепей, порядок с учётом overrides), независимый от фикстуры в рантайме. Частичные проверки выполняются до `pytest.xfail` и входят в `partial_checks_ok`.
- Проверка основного чата: `pytest tests/agent_project/test_tl494_mcp_benchmark.py` — 1 xfailed за 240,31 с (honest xfail 11/15 ERROR_INPUT); ruff — All checks passed. Коммит `b07504be` запушен (`bbe8ab91..b07504be`).
- Перебор пар (субагент, temp `sub-order5`): 42+4 новых пары COMMON без DA1 — 10 пар дают 10/15 с тем же блокером ERROR_INPUT (DA1.2–R2.2: ROUTE_CELL_LIMIT), остальные падают на COMMON; диагностика с бюджетом 500k на `X2.2–C7.2` — всё равно ROUTE_CELL_LIMIT (107,6 с). CONTROL_REFERENCE (9 пар) — 7/15, SOFT_START (5 пар) — максимум 10/15. Тест/src не менялись.
- Диагностика первопричины (субагент, temp `sub-block6`): в сетке маршрутизатора пути НЕТ — BFS/полнолистовой A* c `bounds` на весь лист (104 706 клеток) даёт ROUTE_NO_PATH за 0,26 с; `ROUTE_CELL_LIMIT` при pad≈110 — артефакт роста pad в `two_pin_orthogonal.py:328-336` (окно растёт, пока не превысит max_cells; docstring `:276` трактует это как «нет большего поиска»). Разрез: стена из проводников COMMON (19 сегментов у DA1.2), SOFT_START (#56–#59, #64, #65, #68, #69), RC_CORRECTION #45–#46 и keepout-ов; снятие всех COMMON или всех SOFT_START открывает путь; одиночно путь открывают ровно два сегмента ветки AttachPinToNet R6.2 → COMMON: `#133 (362000,24000)→(303000,24000)` и `#132 (362000,17000)→(362000,24000)`. В копии состояния перекладка ветки R6.2 к якорю COMMON (285000,256000) через import_circuit дала проход `ConnectPins DA1.2–R2.2` (2,6 с, 120k), но полная транзакция ERROR_INPUT упирается в `AttachPinToNet R4.1 → ROUTE_CELL_LIMIT`. Вывод: блокер — не бюджет и не порядок, а замыкание контура веткой AttachPinToNet.

## MCP-TL494-01: сценарий с отложенным R6.2 и разделённым ERROR_INPUT — 11 записей цепей / 51 PinRef (2026-12-26, коммит `c6aacfbd`)

- Субагент-экспериментатор (temp `sub-plan7`): COMMON первой транзакцией из 13 членов (без `AttachPinToNet R6.2`), `Attach R6.2 → COMMON` отложен в конец; `ConnectPins DA1.2–R2.2` проходит (2,9 с), но атомарная транзакция ERROR_INPUT (все 6 пар ConnectPins × оба порядка Attach, C4.1 перед R4.1 и др.) всё равно падает на `AttachPinToNet R4.1 → ROUTE_CELL_LIMIT`. Разбиение ERROR_INPUT на 3 транзакции: `ConnectPins DA1.2–R2.2` OK (gen 13), `Attach C4.1` OK (gen 14), `Attach R4.1` — FAIL `ROUTE_CELL_LIMIT`; следом FEEDBACK (`ConnectPins R3.2–DA1.3`) — FAIL `ROUTE_CELL_LIMIT` (0,33 с). Итог: 11 записей цепей / 51 PinRef / generation 14; COMMON 13/14 членов, ERROR_INPUT 3/4 (DA1.2, R2.2, C4.1).
- Тест обновлён: `COMMON_DEFERRED_PIN`/`COMMON_DEFERRED_COMMANDS`, `ERROR_INPUT_SPLIT_COMMANDS`, `LITERAL_NET_MEMBERS` (COMMON: R6.2 последним; ERROR_INPUT: DA1.2, R2.2, C4.1, R4.1), `_assert_model_prefix(..., pending_members)` с усечённым префиксом, ожидания блокера (net 11, passed_nets=11, passed_members=51, generation=14, `AttachPinToNet cannot route R4.1 to ERROR_INPUT: ROUTE_CELL_LIMIT`), докстринг и xfail.
- Диагностика `AttachPinToNet R4.1` (субагент, temp `sub-r41`): до 12 якорей на проводнике ERROR_INPUT; полнолистовой BFS/A* (116 820 клеток) — пути НЕТ, область R4.1 — изолированный карман 282 клетки. Разрез: сверху `RC_CORRECTION/ConnectPins #46 (368,71)→(216,71)` (y=71), снизу `SOFT_START/Attach R1.2` ветка #61–67, `#65 (150,77)→(351,77)` (y=77), слева корпус R3 и пин R3.2, справа корпус R4. Открывают: удаление #46, #65/ветки R1.2 или корпуса R3. Отложение только `Attach R1.2` бесполезно — `Attach C3.2` перекладывает проводник по y=77 и снова запирает R4.1. Компромисс (отложить обе Attach SOFT_START: R1.2 и C3.2) на быстрой копии: ERROR_INPUT целиком коммитится (0,44 с), Attach R1.2/C3.2 восстанавливаются (0,64 с); в полном сценарии с нуля (COMMON без R6.2, SOFT_START без R1.2/C3.2): ERROR_INPUT коммитится (3,05 с, gen 13, 11 цепей, 50 членов), но восстановить R1.2, C3.2, R6.2 после него не удаётся (ROUTE_CELL_LIMIT), FEEDBACK падает — итог 11/15.
- Проверка основного чата: `pytest tests/agent_project/test_tl494_mcp_benchmark.py` — 1 xfailed за 222,91 с (11 записей / 51 PinRef, generation 14, блокер `Attach R4.1`); ruff — All checks passed. Коммит `c6aacfbd` запушен (`b07504be..c6aacfbd`).

## MCP-TL494-01: порядок с FEEDBACK/RC до ERROR_INPUT и отложенными Attach SOFT_START — 12 записей / 52 PinRef / 11 полных цепей (2026-12-26, коммит `12e4e245`)

- Субагент-экспериментатор (temp `sub-plan8`): новый порядок `a_INPUT_PLUS → SWITCH → TRANSFER → OUT_BEFORE_FUSE → b_NEGATIVE_OUTPUT → CONTROL_REFERENCE → SOFT_START (только ConnectPins DA1.4–R6.1) → GATE_DRIVE → FEEDBACK → RC_CORRECTION → ERROR_INPUT (полная атомарная: ConnectPins DA1.2–R2.2 + Attach R4.1, C4.1) → COMMON → ADJUSTED_DIVIDER → OSCILLATOR_CT → OSCILLATOR_RT`; отложенные Attach SOFT_START (R1.2, C3.2) восстанавливаются после ERROR_INPUT перед COMMON — обе проходят (SOFT_START полная). COMMON — транзакция из 11 членов (ConnectPins X1.2–X2.2 + Attach VT1.3, VD1.2, DA1.7, DA1.1, DA1.16, DA1.13, R7.2, R8.2, C6.1); C5.1 и C7.2 оставлены pending (их Attach — известные ROUTE_CELL_LIMIT), следующая команда `AttachPinToNet R6.2 → COMMON` — блокер `ROUTE_FAILED: AttachPinToNet cannot route R6.2 to COMMON: ROUTE_CELL_LIMIT`. Итог: 12 записей цепей / 52 PinRef / generation 15 (11 полных цепей + COMMON 11/14); полных цепей по сравнению с прошлым циклом: 11 (ERROR_INPUT теперь полная), было 9–10.
- Прочие пробы (sub-plan8): ERROR_INPUT до RC без FEEDBACK — RC_CORRECTION блокируется (10 записей); RC до ERROR, SOFT_START только ConnectPins — FEEDBACK и отложенные Attach падают (11/50); FEEDBACK до RC/ERROR без COMMON — 12/52, блокер ADJUSTED_DIVIDER; C8-хвост без COMMON — 11/41; ADJUSTED_DIVIDER конфликтует с CONTROL_REFERENCE/SOFT_START; OSCILLATOR_CT/RT встраиваются только между SWITCH и TRANSFER и конфликтуют с b_NEGATIVE_OUTPUT.
- Диагностика FEEDBACK (субагент, temp `sub-feedback`): в состоянии gen 14 (прошлый цикл) пути нет — R3.2 (232,74) в кармане 280 клеток, DA1.3 (284,216) в кармане 76 клеток; разрезы: R3.2 — #46 RC_CORRECTION y=71, #65 SOFT_START y=77, корпуса R3/R4; DA1.3 — #132/#133 ERROR_INPUT, #105 COMMON, #55–#58 SOFT_START; снятие всех SOFT_START открывает путь; перенос SOFT_START после FEEDBACK в старом порядке даёт FEEDBACK, но ERROR_INPUT DA1.2–R2.2 падает (итог 9 цепей). В новом порядке (sub-plan8) FEEDBACK и RC проходят до ERROR_INPUT и ERROR_INPUT коммитится целиком.
- Тест обновлён: `NET_ORDER`, `NET_COMMAND_OVERRIDES` (SOFT_START — только ConnectPins; COMMON — 11 членов; ERROR_INPUT — атомарная полная), `SOFT_DEFERRED_PINS`/`SOFT_DEFERRED_COMMANDS`, `COMMON_PENDING_PINS` (`C5.1`, `C7.2`, `R6.2`), `COMMON_BLOCKER_COMMANDS`, `LITERAL_NET_MEMBERS` (порядок членов), ожидания блокера (net 12 COMMON, 12 записей, 52 PinRef, generation 15, `cannot route R6.2 to COMMON: ROUTE_CELL_LIMIT`), докстринг и xfail.
- Проверка основного чата: `pytest tests/agent_project/test_tl494_mcp_benchmark.py` — 1 xfailed за 105,94 с (было 222,91 с); ruff — All checks passed. Коммит `12e4e245` запушен (`c6aacfbd..12e4e245`).

## MCP-TL494-01: дробный ADJUSTED_DIVIDER перед SOFT_START — 13 записей / 54 PinRef / 11 полных цепей (2026-12-26, коммит `4f919f98`)

- Субагент-экспериментатор (temp `sub-plan9`): `ADJUSTED_DIVIDER` перенесён на позицию 7 (после CONTROL_REFERENCE, до SOFT_START) с override `ConnectPins R5.3–R5.1` (дробная цепь, `R4.2` pending); порядок дальше прежний (SOFT_START только ConnectPins DA1.4–R6.1 → GATE_DRIVE → FEEDBACK → RC_CORRECTION → ERROR_INPUT полная → отложенные Attach R1.2/C3.2 → COMMON 11 членов → OSCILLATOR_CT/RT). Итог: **13 записей цепей / 54 PinRef / 11 полных цепей / generation 16**; блокер прежний — `AttachPinToNet R6.2 → COMMON: ROUTE_CELL_LIMIT` (~11,7 с). Тест 1 xfailed за 106,62 с (проверка основного чата: 106,04 с); ruff clean. Коммит `4f919f98` запушен (`12e4e245..4f919f98`).
- Прочие пробы (sub-plan9): OSC_CT/RT после a_INPUT_PLUS/SWITCH — 7–8 записей (ломается SOFT_START); ADJUSTED_DIVIDER дробный R5.3–R5.1 в разных слотах — максимум 12/43/11, блокер Attach R4.2; полный ADJUSTED_DIVIDER до CONTROL_REFERENCE ломает SOFT_START/FEEDBACK/RC/ERROR_INPUT; COMMON полный 14 сразу после CONTROL/OUT — 8–9 записей (падают SOFT/GATE/FB/ERR); COMMON 14 после SOFT+GATE(+RC) — 11/49/9 (падают FB/ERR); восстановления до COMMON, R6.2 до FB/ERR — 11/51/10; >11 полных цепей не получено.
- Диагностика хвоста (субагент, temp `sub-tail`, состояние gen 15): `R6.2 (368,74)` — пути нет, карман 55 узлов; стена FEEDBACK #70 (232,71)–(377,71), #71 (377,71)–(377,281), SOFT_START #55 (376,280)–(376,77), #56 (376,77)–(352,77), корпус R6; одиночная цепь не открывает, минимальны пары {FEEDBACK|SOFT_START}+{COMMON|ERROR_INPUT|OUT_BEFORE_FUSE|TRANSFER}. `C5.1 (216,18)` и `C7.2 (28,74)` — нет пути (область 20 969 узлов), открывают OUT_BEFORE_FUSE или TRANSFER (#30/#31/#36/#37). `ADJUSTED_DIVIDER R4.2–R5.1` — нет пути (карманы 342 и 1523 узла); R5.1–R5.3 — путь есть (18 мм) → 13 записей/54 PinRef/11 полных. `OSC_CT C7.1–DA1.5` — нет пути (карманы 470 и 57 узлов); `OSC_RT R7.1–DA1.6` — нет пути (4856 и 57 узлов); минимальные наборы из 3 цепей. Вывод: >11 полных цепей без снятия ≥3 закреплённых цепей нет; комбинации «отложить X» не видно.
- Explore (только чтение) по pad-циклу `two_pin_orthogonal.py:328-336` и bounds: готового `Box` листа нет (viewport считается при рендере); `two_pin_orthogonal.py`/`two_pin_sheet.py` закреплены sha1 в `test_qa_final_pr39.py:142-152` и frozen-фикстурой (менять нельзя); ROUTE_CELL_LIMIT ожидают `test_two_pin_orthogonal.py:173-180`, `test_two_pin_route_hardening.py:301-310`, `test_qa_final_pr39.py:320-327`, `test_transactions_tx01.py:694-735`, `test_tl494_mcp_benchmark.py`. Рекомендация: low-level не трогать; helper в `service.py` считает `Box` листа из bbox компонентов/foreign wires/keepout-ов + margin 10–20 мм (при cells ≤ max_cells) и передаёт `bounds` в вызовах `service.py:441-446, 526-530, 634-638, 776-780`; обновить ожидания `tx01:728-733` и бенчмарка на `ROUTE_NO_PATH`; риски — тесный margin отрежет обходы. Кандидат в следующий цикл (D-57).

## MCP-ROUTE-01 / MCP-TL494-01: bounds-helper в service.py — ROUTE_NO_PATH вместо ROUTE_CELL_LIMIT (2026-12-26, коммит `a7028c26`)

- Реализовано (субагент, D-57): в `src/gost_schematic/agent_project/service.py` добавлены `_route_window_cells` (клетки окна ровно как `_search`), `_sheet_geometry_box` (bbox body_keepout/routing_keepouts/графики/pin_positions/сегментов/junctions), `_sheet_route_bounds` (адаптивный margin 10 000 / 4 000 / 0 мкм, первый с 0 < cells ≤ max_cells, иначе None). `bounds` прокинут в MoveComponent (ветка branch tails и перетрассировка, max_cells=50 000), ConnectPins и AttachPinToNet (120 000), RouteTwoPins (50 000). `two_pin_orthogonal.py`/`two_pin_sheet.py` не трогались (sha1-пины и frozen-фикстура PR39 не затронуты).
- Поведение: на TL494 полнолистовой A* в пределах margin 10 мм (120k) находит отсутствие пути за ~0,3 с → ошибка блокера теперь `ROUTE_FAILED: AttachPinToNet cannot route R6.2 to COMMON: ROUTE_NO_PATH`; результат бенчмарка прежний — 13 записей / 54 PinRef / 11 полных цепей / generation 16; прогон теста сократился ~105 с → ~9 с.
- Тесты: `test_transactions_tx01.py` — ожидание в `test_route_two_pins_fails_closed_when_router_refuses` заменено на ROUTE_NO_PATH; добавлены `test_connect_and_attach_fail_with_no_path_on_enclosed_sheet` (замкнутый контур → ROUTE_FAILED с ROUTE_NO_PATH, head не меняется), `test_sheet_route_bounds_cell_budget_and_margin_fallback` (margin 10k/4k/0, bounds=None при малом max_cells, пустая геометрия), `test_route_window_cells_matches_floor_and_ceil_for_negative_coordinates`. `test_tl494_mcp_benchmark.py`: токены ROUTE_CELL_LIMIT → ROUTE_NO_PATH, докстринг/тайминг обновлены (BOM в начале файла после правки субагента удалён вручную).
- Проверка основного чата: `pytest tests/agent_project/test_transactions_tx01.py tests/agent_project/test_tl494_mcp_benchmark.py tests/test_two_pin_orthogonal.py tests/test_two_pin_route_hardening.py tests/agent_project/test_mcp_tool_matrix_extra.py` — 281 passed, 1 xfailed за 19,53 с; ruff (service.py + 2 теста) — All checks passed. `tests/test_qa_final_pr39.py` — предсуществующие падения frozen SHA (1 failed, 74 passed, 74 errors) как до правок. Коммит `a7028c26` запушен (`4f919f98..a7028c26`).
- Explore по «render пустого проекта → ValueError» (только чтение, рекомендация D-59): ошибка в `rendering/sheet_svg.py:77-78`; `_safe_read` превращает ValueError в `PROJECT_READ_FAILED`; тестов на пустоту нет; шифры PR39 не закрепляют view.py/service.py/saved_projects.py/sheet_svg.py. Рекомендация: `ProjectError("PROJECT_EMPTY", ...)` в `view.py:72-75`/`service.render_project:186-188` (или проверка component_count в saved_projects.py), 2 теста (unit + MCP), обновить `docs/ai-integration/p11-readonly-project-service.md:295-300`.

## MCP-QA-01: PROJECT_EMPTY для schematic_render_project на пустом проекте (2026-12-26, коммит `7f318e55`)

- Реализовано (субагент, D-59): в `src/gost_schematic/agent_project/view.py:64-69` перед вызовом `render_sheet_svg` — проверка: если нет компонентов, сегментов и junctions → `ProjectError("PROJECT_EMPTY", "Project has no components, wires or junctions to render")`. Проверка стоит после валидаций `INVALID_MODE`/`INVALID_DPI` (их коды приоритетнее); низкоуровневый `ValueError` в `rendering/sheet_svg.py:77-78` оставлен как есть. Покрывает `service.render_project`, `export_project_view` и MCP `schematic_render_project`; фактический MCP-текст ошибки: `PROJECT_EMPTY: saved-project read rejected` (через `_safe_read`).
- Тесты: новый `tests/agent_project/test_empty_project_render.py` — unit (пустой проект через `create_empty_project` → `render_project` → `ProjectError.code == "PROJECT_EMPTY"`, `REVISION_REQUIRED` для отсутствующей ревизии) и stdio MCP (`schematic_create_project` → `schematic_render_project` → isError с `PROJECT_EMPTY`, без ImageContent; после `AddComponent` resistor.fixed рендер проходит, PNG). Документация: `docs/ai-integration/p11-readonly-project-service.md:295-303` — «known limitation» заменён на описание `PROJECT_EMPTY`. Sha1-пины PR39 не тронуты.
- Проверка основного чата: `pytest tests/agent_project/test_empty_project_render.py tests/agent_project/test_mcp_create_project.py tests/agent_project/test_mcp_qa_e2e.py tests/agent_project/test_mcp_saved_stdio.py tests/agent_project/test_mcp_tool_matrix_extra.py` — 22 passed за 16,81 с; `pytest tests/agent_project/` — 104 passed + 1 xfailed за 41,84 с; ruff — All checks passed. Коммит `7f318e55` запушен (`a7028c26..7f318e55`).
- Explore (D-60): метрики геометрии в MCP сейчас только count'ы (`wire_segment_count`, `junction_count`); вычислять total length, bend count, пересечения, bbox, overlaps можно в самом тесте бенчмарка (50–80 строк, без изменений src) — рекомендация следующего цикла; GUI→MCP roundtrip заблокирован отсутствием моста форматов (GUI сохраняет `gscad-project` v2 через `ui/bridge/export/project_v2.py:49`, MCP читает E3 `gse-project`; импортера gscad→E3 нет; Playwright-стенд есть: `ui/editor/e2e/native-file-races.spec.mjs`, `chrome-1194`, но нативные команды мокаются) — отдельное изделие (конвертер + allowlist-политика), отложено.

## MCP-TL494-01: геометрические метрики в бенчмарке; дефект MCP-ROUTE-02 (наложения сегментов одной цепи) (2026-12-26, коммит `e62e5092`)

- Субагент (temp `sub-geo`) добавил в `tests/agent_project/test_tl494_mcp_benchmark.py` (+334 исходно; в коммите +362): `_point_on_segment`, `_collinear_overlap_um`, `_orthogonal_intersection`, `_geometry_metrics(model)` — метрики только из `schematic_describe_project` (wires/junctions/nets + resolved_physical_contacts), точные микрометры: wire_count, junction_count, total_length_um/mm, bend_count, branch_count, crossing_count, same_net_overlap_count, connectivity_violations, junction_violations, pins_outside_segments_bbox, bbox/segments_bbox, per_net. Метрики считаются после `_assert_model_prefix`, кладутся в `outcome["geometry_metrics"]`, проверки — до `pytest.xfail`.
- Фактические значения на частичном состоянии (13 записей, 157 сегментов, 54/62 PinRef, generation 16): total_length 8 763 000 мкм (8763,0 мм); bend_count 107; branch_count 25; crossing_count 0; junction_count 12; connectivity_violations 0; junction_violations 0; pins_outside_segments_bbox 0; bbox [4000,15000]–[378000,282000] (совпадает с segments_bbox); **same_net_overlap_count 7** (суммарно 183 000 мкм): SWITCH wire 13/17 (5000, wire 17 (15000,23000)→(15000,18000) лежит внутри wire 13 (15000,18000)→(15000,112000)), b_NEGATIVE_OUTPUT 39/44 (22 000), ERROR_INPUT 86/91 (71 000), SOFT_START 96/102 (5000), COMMON 104/114 (5000), COMMON 118/141 (51 000), COMMON 134/156 (4000).
- Это реальный дефект маршрутизации (ветка получает анкер-конец/середину существующего сегмента и обходит его по той же линии → дублирование «чернил»); валидатор `sheet_wire_rules` считает совпадающие фрагменты одной цепи redundant warning, поэтому `schematic_validate_project` проходит без error-диагностик. Заведена задача **MCP-ROUTE-02** (P1).
- Решение по тесту (основной чат): строгий инвариант `same_net_overlap_count == 0` вынесен в отдельный `test_tl494_geometry_no_same_net_overlap` с `@pytest.mark.xfail(strict=False)` и точной причиной (MCP-ROUTE-02); в основном `test_tl494_mcp_benchmark` оставлена самосогласованность метрики (`same_net_overlap_count == len(...)`, `overlap_um > 0`, одинаковые имена цепей) — так honest xfail по блокеру COMMON/R6.2 сохраняется, а геометрические регрессии не скрываются. Альтернатива (статус FAILED вместо xfail) отклонена: репозиторий в этот момент уже зелёный по xfail-политике.
- Проверка основного чата: `pytest tests/agent_project/test_tl494_mcp_benchmark.py` — 2 xfailed за 18,39 с; ruff — All checks passed. Коммит `e62e5092` запушен (`7f318e55..e62e5092`).

## MCP-ROUTE-02: фикс AttachPinToNet — хвосты same-net сегментов как препятствия; наложения 7 → 0 (2026-12-26, коммит `dc414f2d`)

- Анализ (explore, D-62): первопричина — `service.py:784-800` (AttachPinToNet) полностью исключал из `foreign_obstacles` same-net сегменты, содержащие anchor → A* ехал вдоль свободной оси старой цепи до anchor (коллинеарный дубль). ConnectPins не страдает (у новой net нет same-net сегментов).
- Реализовано (субагент, temp `sub-route02`): в `service.py` добавлены `_ROUTE_CLEARANCE_UM = 400`, `_anchor_gap_um` (gap = max(grid 1000, margin+1), margin = clearance + ceil(new/2) + ceil(old/2)), `_same_net_obstacle_lines` (для interior-anchor — два подсегмента до/после anchor±gap; для endpoint — хвост от anchor+gap; неортогональный сегмент целиком), `_segments_collinear_overlap`, `_route_creates_same_net_overlap`; в AttachPinToNet: guard — пин строго внутри сегмента целевой цепи и не касается чужих сегментов → junction в `pin_pos`, новых сегментов нет; `foreign_obstacles` строятся на хвосты; после `route.ok` — валидация на коллинеарное наложение с existing same-net (при перекрытии — `continue` к следующему anchor, иначе ROUTE_FAILED). Постобработка (обрезка/слияние дублей) не делалась.
- Тесты: `test_transactions_tx01.py` +3: `test_attach_pin_to_interior_anchor_approaches_perpendicular_without_overlap` (R10.1 → T-junction (142000,180000), горизонтальный сегмент, 0 перекрытий), `test_attach_pin_to_endpoint_anchor_does_not_ride_old_wire` (R11.1 → endpoint (142000,150000), без нового junction, без осей вдоль старого провода), `test_attach_pin_on_interior_of_net_segment_adds_junction_only` (R12.1 → junction в (142000,165000), сегменты не изменились, ERC чисто). `test_tl494_mcp_benchmark.py`: xfail с `test_tl494_geometry_no_same_net_overlap` снят (0 наложений), в основном тесте строгий `same_net_overlap_count == 0`; ожидания блокера обновлены по факту — net 6/15 `CONTROL_REFERENCE` (`AttachPinToNet cannot route R1.1 to CONTROL_REFERENCE: ROUTE_NO_PATH`), 5 записей (a_INPUT_PLUS, SWITCH, TRANSFER, OUT_BEFORE_FUSE, b_NEGATIVE_OUTPUT), 20/62 PinRef, generation 7, 55 сегментов, 2 junction. Это не артефакт фикса: после изменившихся маршрутов коридор R1.1 реально закрыт (old-policy маршрут тоже даёт ROUTE_NO_PATH).
- Проверка основного чата: `pytest tests/agent_project/test_transactions_tx01.py tests/agent_project/test_tl494_mcp_benchmark.py tests/test_two_pin_orthogonal.py tests/test_two_pin_route_hardening.py tests/agent_project/test_mcp_tool_matrix_extra.py tests/agent_project/test_mcp_qa_e2e.py tests/agent_project/test_mcp_saved_stdio.py` — 295 passed + 1 xfailed за 28,63 с; ruff (service.py + 2 теста) — All checks passed. Коммит `dc414f2d` запушен (`e62e5092..dc414f2d`).
- Следствие: сценарий TL494 снова на 5/15 (20/62 PinRef) — нужно восстановить упорядочивание/план с учётом изменившейся геометрии (маршруты стали перпендикулярными без дублей); прежние 13/54/11 были получены на дублирующихся маршрутах.

## MCP-TL494-01: пересборка сценария после MCP-ROUTE-02 — 14 записей / 47 PinRef / 9 полных цепей; блокер TRANSFER (2026-12-26, коммит `2bdd2c7e`)

- Субагент-экспериментатор (temp `sub-plan10`): новый порядок цепей `FEEDBACK → RC_CORRECTION → ERROR_INPUT → SOFT_START → OSCILLATOR_CT → OSCILLATOR_RT → CONTROL_REFERENCE → COMMON → ADJUSTED_DIVIDER → GATE_DRIVE → SWITCH → OUT_BEFORE_FUSE → b_NEGATIVE_OUTPUT → a_INPUT_PLUS → TRANSFER`; overrides по факту (ERROR_INPUT: ConnectPins R2.2–C4.1 + Attach DA1.2, R4.1; SOFT_START: ConnectPins C3.2–R6.1 + Attach R1.2, DA1.4; CONTROL_REFERENCE: ConnectPins DA1.14–DA1.15 + Attach R1.1, R2.1, C3.1; COMMON: X1.2–X2.2, VT1.3, VD1.2, DA1.7 + отложенные `LATE_COMMON_COMMANDS` (DA1.16, DA1.13, R7.2, R8.2) после b_NEGATIVE_OUTPUT; ADJUSTED_DIVIDER: ConnectPins R5.3–R5.1 (R4.2 pending); OUT_BEFORE_FUSE: L2.2/FU1.1 (C5.2, C6.2 pending); b_NEGATIVE_OUTPUT: FU1.2/X2.1 (R5.2 pending); a_INPUT_PLUS: ConnectPins L1.1–DA1.12 + Attach DA1.11 (X1.1, DA1.8 pending)). Итог: **14 записей цепей / 47 PinRef / 9 полных цепей / generation 20**; наложений и пересечений 0 на каждом коммите; блокер 15/15 `TRANSFER`: `ROUTE_FAILED: ConnectPins cannot be routed between C1.2 and C2.2: ROUTE_NO_PATH`; все 6 пар TRANSFER и недостающие Attach (COMMON C6.1/DA1.1/C5.1/C7.2/R6.2, ADJ R4.2, OUT C5.2/C6.2, b_NEG R5.2, a_INPUT X1.1/DA1.8) дают ROUTE_NO_PATH. Время: ProjectService ~5,35 с; pytest test_tl494_mcp_benchmark.py — 1 passed + 1 xfailed за 17,54 с (проверка основного чата); ruff clean. Коммит `2bdd2c7e` запушен (`dc414f2d..2bdd2c7e`).
- Диагностика блокера CONTROL_REFERENCE R1.1 в состоянии gen 7 (субагент, temp `sub-ctrl`, отчёт `report-control-reference.md`): R1.1 (80,74) замкнут проводниками SWITCH+TRANSFER (область 31 661 клетка, x 16–374 мм, y 13–129 мм); снятие SWITCH или TRANSFER по отдельности открывает путь; gap 1000 и хвосты same-net ни при чём (old-policy и большие margins → тоже ROUTE_NO_PATH). Вердикт: реальный блокер геометрии, не баг фикса; обход — CONTROL_REFERENCE до TRANSFER (применено в новом порядке). Фикс MCP-ROUTE-02 удлинил трассу TRANSFER: 17 сегментов / 890 000 мкм против 11 / 642 000 до фикса (+248 мм, +38,6 %) — правую стену создал Attach VD1.1, левую — Attach L2.1; остальные первые 5 цепей почти не изменились (a_INPUT_PLUS без изменений, SWITCH +2 мм, OUT +2 мм, b_NEG +8 мм).
- Также: ослабленная проверка `same_net_overlap_count == 0` теперь строгая в основном тесте (наложений нет на всех 14 записях); `PENDING_MEMBERS` (11 pending-членов) и `LITERAL_NET_MEMBERS` обновлены под новый порядок; ручной BOM после правки субагента не требовался (проверено: файл начинается с `"""`).

## MCP-TL494-01: план перестроен — 14 записей / 48 PinRef / 10 полных цепей / gen 36 (2026-12-26, коммит `9040c5a2`)

- Субагент-экспериментатор (temp `sub-plan11`): новый план — `OUT_BEFORE_FUSE (L2.2–FU1.1)` и `b_NEGATIVE_OUTPUT (FU1.2–X2.1 + Attach R5.2 — цепь полная)` первыми, затем вертикальные цепи `FEEDBACK → RC_CORRECTION → ERROR_INPUT → SOFT_START → OSCILLATOR_CT → OSCILLATOR_RT → CONTROL_REFERENCE → COMMON` (4 команды), `ADJUSTED_DIVIDER (R5.3–R5.1)`, `GATE_DRIVE`, `SWITCH` (шаги раздроблены по одной команде; `LATE_COMMON_COMMANDS` — DA1.16, DA1.13, R7.2, R8.2 — после `ConnectPins` шага SWITCH, до его Attach C1.1/C2.1), `a_INPUT_PLUS (L1.1–DA1.12 + DA1.11)`, `TRANSFER` — блокер. Итог: **14 записей / 48 PinRef / 10 полных цепей / generation 36**, наложений и пересечений 0; блокер 15/15 `TRANSFER`: `ConnectPins cannot be routed between C1.2 and C2.2: ROUTE_NO_PATH`. Проверка основного чата: pytest `test_tl494_mcp_benchmark.py` — 1 passed + 1 xfailed за 21,72 с; ruff clean; коммит `9040c5a2` запушен (`2bdd2c7e..9040c5a2`). `PENDING_MEMBERS` — 10 pending-членов (R5.2 больше не pending), `LITERAL_NET_MEMBERS` в порядке нового NET_ORDER.
- Пробы sub-plan11: 15 порядков с переносом TRANSFER (ранний TRANSFER ломает SWITCH/GATE_DRIVE/COMMON → 13–14 записей / 37–47 PinRef / 7–9 полных; поздний — стабильный ROUTE_NO_PATH); дробные транзакции по одной команде (35 шагов) — база 14/47/9, gen 35; 61 перенос цепей с pending-пинами (`ADJUSTED_DIVIDER` полный до CONTROL_REFERENCE — 14/41/10; `b_NEGATIVE_OUTPUT` полный ранний — 13–14/42–44/10; `a_INPUT_PLUS` полный ранний — 13/45/9); 40 альтернативных пар ConnectPins — без улучшения; `C7.2 → COMMON` ломает коридор SWITCH/GATE_DRIVE (13/42/7; жадный retry — 15/47/8); комбинации `bNEG full + поздние COMMON` дают стабильно 14/48/10 — взято.
- В `test_tl494_mcp_benchmark.py` (+56/−45): NET_ORDER (OUT_BEFORE_FUSE, b_NEGATIVE_OUTPUT первыми), override b_NEGATIVE_OUTPUT с `Attach R5.2`, LATE_COMMON_COMMANDS после SWITCH ConnectPins, PENDING_MEMBERS (10), LITERAL_NET_MEMBERS, шаги раздроблены по командам, ожидания блокера (14/48, gen 36; ветка полного прохождения — generation 37), докстринг обновлён; BOM отсутствует.
