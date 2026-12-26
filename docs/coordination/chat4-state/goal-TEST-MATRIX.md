# TEST-MATRIX — базовый прогон

- Репозиторий: `C:\Users\TBkil\Documents\gost-schematic-goal`
- Базовый SHA: `57da96b406fc33ed18fc71121b477dab566fdf1d` (`improve/editor-usability`)
- HEAD после локального коммита цикла 1: `9faed15bd2645caf32178e204578ad806a0ca971`
- Дата: 2026-12-22
- Все прогоны ниже — **локальные** (Windows), если не указано иное. CI-прогонов не было.
- Окружение: Windows, PowerShell 5.1; Python 3.12.14 (`.venv`); Node `v24.19.0`; npm `11.17.0`; git `2.55.0.windows.5`; ruff `0.17.8`; Playwright headless Chromium Shell `141.0.7390.37` (build `v1194`).

| # | Область | Команда | Окружение / условия | Exit | Результат | Статус | Лог |
|---|---------|---------|---------------------|------|-----------|--------|-----|
| 1 | Python venv | создание `.venv` Python 3.12.14 | базовый SHA | 0 | venv готов | PASS | `logs\01-python-venv.log` |
| 2 | Python deps | `.venv\Scripts\python.exe -m pip install -e ".[dev,mcp]"` | корень worktree | 0 | установлено | PASS | `logs\02-python-pip-install.log` |
| 3 | Model deps | `.venv\Scripts\python.exe -m pip install -r ui/editor/src/model/requirements-dev.txt` | корень worktree | 0 | установлено, `jsonschema 4.26.0` импортируется | PASS | `logs\05-model-pip-install.log` |
| 4 | Editor deps | `npm ci` | `ui/editor` | 0 | зависимости установлены | PASS | `logs\03-editor-npm-ci.log` |
| 5 | Agent deps | `npm ci` | `ui/editor/agent`, Node v24.19.0 | 0 | зависимости установлены | PASS | `logs\04-agent-npm-ci.log` |
| 6 | Ruff | `.venv\Scripts\python.exe -m ruff check .` | после исправлений | 0 | `All checks passed!` | PASS | `logs\14-ruff-post-fix.log` |
| 7 | Pytest (первый) | `.venv\Scripts\python.exe -m pytest -q` | до исправлений; temp-каталог недоступен | 1 | 250 ошибок temp-каталога + 3 SHA-падения; причина: `core.autocrlf=true`/CRLF | FAIL (ожидаемо, устранено) | `logs\07-pytest.log` |
| 8 | Pytest (LF, до правок) | `.venv\Scripts\python.exe -m pytest -q --basetemp .\logs\pytest-basetemp` | до исправлений | 1 | `2 failed, 2354 passed, 14 skipped`; оба падения — Windows-особенности | FAIL (воспроизведён дефект) | `logs\12-pytest-lf.log` |
| 9 | Целевые тесты | `pytest -q tests/qa_e1_integration_test.py::test_source_hash_manifest_and_genuine_modules tests/test_catalog_cycle7_semiconductors.py::test_single_combined_gallery_exactly_matches_15_real_physical_roles --basetemp .\logs\pytest-basetemp-target` | после правок | 0 | `2 passed in 0.22s` | PASS | `logs\13-pytest-targeted.log` |
| 10 | Pytest (полный, после правок) | `.venv\Scripts\python.exe -m pytest -q --basetemp .\logs\pytest-basetemp` | после правок | 0 | `2356 passed, 14 skipped, 1 warning in 47.68s` (warning — негейтящий benchmark `test_bounded_pr39_search_runtime_and_repeat_determinism`) | PASS | `logs\15-pytest-full-after-fix.log` |
| 11 | Editor typecheck | `npm run typecheck` | `ui/editor` | 0 | без ошибок | PASS | `logs\08-editor-typecheck.log` |
| 12 | Editor unit tests | `npm test` | `ui/editor`, `VIRTUAL_ENV=.venv`, `.venv\Scripts` в `PATH` | 0 | 61 passed / 61 | PASS | `logs\09-editor-test.log` |
| 13 | Editor build | `npm run build` | `ui/editor`, тот же PATH | 0 | prebuild выдал хеши `tl494-source-e695-v2`/`toy-v2`; `vite build` 2.50s | PASS | `logs\10-editor-build.log` |
| 14 | Editor e2e (1-я попытка) | `npm run test:e2e` | `ui/editor`, до установки браузера | 1 | 45 тестов не стартовали: нет `chromium_headless_shell-1194\chrome-win\headless_shell.exe` | FAIL (окружение) | `logs\16-editor-e2e.log` |
| 15 | Playwright browser | `npx playwright install chromium` | `ui/editor`, локально | 0 | Chromium Headless Shell 141.0.7390.37 + Winldd 1007 | PASS | `logs\17-playwright-install.log` |
| 16 | Editor e2e (повтор) | `npm run test:e2e` | `ui/editor`, локальный headless Chromium | 0 | `44 passed, 1 skipped (1.2m)`; skipped: `welcome.spec.mjs:87` real MCP project opens | PASS | `logs\18-editor-e2e-after-chromium.log` |
| 17 | Agent tests | `npm test` | `ui/editor/agent`, Node v24.19.0 | 0 | 6 passed / 6 | PASS | `logs\11-agent-test.log` |

## Не запускалось / вне матрицы

- CI (GitHub Actions): NOT RUN, ничего не публиковалось.
- MCP через реальный клиент (Codex и др.), ImageContent, конфликт ревизий, изоляция stdio, TL494CN: NOT RUN.
- Нативный Windows: сборка NSIS, установка, «Готово»/«Запустить», DPI 100/125/150%, правка R1 в установленном приложении, обратное чтение, SVG/PNG 300 dpi: NOT RUN.
- Независимая контрольная проверка с чистого состояния: NOT RUN.

## Воспроизведение базового прогона

```powershell
# из C:\Users\TBkil\Documents\gost-schematic-goal
$env:PYTHONUTF8='1'
.\.venv\Scripts\python.exe -m pip install -e ".[dev,mcp]"
.\.venv\Scripts\python.exe -m pip install -r ui/editor/src/model/requirements-dev.txt
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m pytest -q --basetemp .\logs\pytest-basetemp
$env:VIRTUAL_ENV=(Get-Location).Path + '\.venv'; $env:PATH="$env:VIRTUAL_ENV\Scripts;$env:PATH"
Push-Location ui\editor
npm ci; npm run typecheck; npm test; npm run test:e2e; npm run build
Pop-Location
Push-Location ui\editor\agent
npm ci; npm test
Pop-Location
```

## Цикл 1 (MCP-цепочка), SHA `ad94219a` (родитель `9faed15b`, база `57da96b4`)

| Проверка | Команда | Окружение | Exit | Результат | Лог | Тип |
|---|---|---|---|---|---|---|
| Ruff (целевые файлы) | `.venv\Scripts\python.exe -m ruff check tests\agent_api\test_mcp_v2_file_stdio.py tests\agent_api\test_mcp_v2_chain_stdio.py src\gost_schematic\mcp_server\v2_projects.py` | Python 3.12.14 `.venv` | 0 | All checks passed! | `logs\36-ruff-v2-tests.txt` | локально |
| Pytest MCP v2 (file + chain) | `.venv\Scripts\python.exe -m pytest -q tests\agent_api\test_mcp_v2_file_stdio.py tests\agent_api\test_mcp_v2_chain_stdio.py --basetemp .\logs\pytest-37-v2` | Python 3.12.14 `.venv`, Node v24.19.0, resvg_py 0.5.0 | 0 | `8 passed in 7.74s` (7 file + 1 chain) | `logs\37-pytest-v2.log` | локально |
| Ruff весь проект (с `logs\`) | `.venv\Scripts\python.exe -m ruff check .` | Python 3.12.14 | 1 | `Found 21 errors` — все в черновых `logs\*.py`, не в коде | `logs\38-ruff-full.txt` | локально |
| Ruff весь проект без `logs\` | `.venv\Scripts\python.exe -m ruff check --exclude logs .` | Python 3.12.14 | 0 | All checks passed! | `logs\40-ruff-full-nologs.txt` | локально |
| Полный pytest | `.venv\Scripts\python.exe -m pytest -q --basetemp .\logs\pytest-39-full` | Python 3.12.14 `.venv`, `VIRTUAL_ENV`/`.venv\Scripts` в `PATH` | 0 | `2364 passed, 14 skipped, 1 warning in 55.16s` | `logs\39-pytest-full.log` | локально |
| Node MCP агент | `npm test` (в `ui\editor\agent`) | Node v24.19.0, npm 11.17.0, `VIRTUAL_ENV` в `PATH` | 0 | `tests 9 / pass 9 / fail 0` (stdio + chain) | `logs\41-agent-npm-test.log` | локально |
| Сквозной: Node MCP → UTF-8 `.gscad.json` → Python MCP `ImageContent` | в составе pytest выше, `test_mcp_v2_chain_stdio.py` | stdio-процессы Node + Python | 0 | PASS: PNG 2100×1485, sha совпал, цепь `N1` = `R1.2`+`C1.1`, подписи R1/C1/N1 видны, `SOURCE_SHA_CONFLICT` на неверном sha | `logs\37-pytest-v2.log` | локально |
| Реальный Codex CLI к Node MCP | `codex exec --ignore-user-config --ephemeral …` | Codex 0.179.0-alpha.5.1 | — | BLOCKED: `403 Forbidden` / `workspace routing discovery failed`, MCP не вызывался | `logs\22-codex-node-mcp.jsonl`/`.stderr` | внешний блокер |
| TL494CN через MCP (пины и состав цепей) | — | — | — | NOT RUN (следующий шаг) | — | — |
| Нативный Windows (NSIS, установка, «Готово»/DPI, правка R1, обратное чтение, SVG/PNG 300 dpi) | — | — | — | NOT RUN (шаг 5) | — | — |
| Независимая контрольная проверка | — | — | — | NOT RUN (шаг 6) | — | — |

Изменено в цикле: новый read-only Python MCP инструмент `schematic_render_project_file` (`v2_projects.py`, регистрация в `server.py`), исправление `_svg_evidence` (только `<text data-net>`), 7 тестов `test_mcp_v2_file_stdio.py`, сквозной `test_mcp_v2_chain_stdio.py`, `chain.test.mjs` подключён к `npm test`. Коммит `ad94219a`, 6 файлов, `+1111 −1`. Не коммитились: `STATE.md`, `TEST-MATRIX.md`, `logs/`, `ui/editor/e2e/playwright-report/`.

## Цикл 2 (TL494CN через MCP), SHA `6352642a` (родитель `ad94219a`, база `57da96b4`)

| Проверка | Команда | Окружение | Exit | Результат | Лог | Тип |
|---|---|---|---|---|---|---|
| Codex CLI (попытка №3) | `codex exec --ignore-user-config --ephemeral …` с TOML-конфигом MCP | Codex 0.179.0-alpha.5.1 | 1 | BLOCKED: `403 Forbidden` + `workspace routing discovery failed`, MCP не вызывался | `logs\42-codex-retry.jsonl`/`.stderr` | внешний блокер |
| TL494CN через Python MCP stdio (копия фикстуры) | `logs\44-tl494-mcp.py` → `schematic_render_project_file {max_px:2100, include_svg:True, expected_sha256:<ProjectV2 digest>}` | Python 3.12.14 `.venv`, MCP stdio, resvg_py 0.5.0, фикстура `logs\tl494-root\…` | 0 | PASS: 23 компонента, 15 нет, 62 членства, DA1 16 выводов; PNG 2100×1485 `ba05f960…`, SVG sha `5cd4b45a…`, `png_sha256`/`svg_sha256` совпали; `FONT_RENDER_UNVERIFIED`; исходник и копия не изменены | `logs\44-tl494-mcp.txt`, `logs\tl494-mcp\{tl494.png,tl494.svg,tl494-meta.json}` | локально |
| Метаданные и визуальный просмотр TL494 PNG | `logs\45-tl494-meta.py` + просмотр `tl494.png` | PIL, тот же рендер | 0 | PASS: `project_sha256 37aeee6e…`, `approval DRAFT`, `normative_status "DRAFT / NOT ESKD APPROVED"`, 23 `data-instance-id`, `data-reference="DA1"`, `>b</text>`; визуально: рамка, пустые контуры, «b»; проводов/подписей нет — фикстура `unrouted` | `logs\45-tl494-meta.py` | локально |
| Ruff (целевые файлы цикла 2) | `.venv\Scripts\ruff.exe check tests\agent_api\test_mcp_v2_tl494_stdio.py tests\agent_api\test_mcp_v2_file_stdio.py tests\agent_api\test_mcp_v2_chain_stdio.py` | Python 3.12.14 `.venv` | 0 | All checks passed! | `logs\46-ruff-tl494.txt` | локально |
| Pytest TL494-регрессия | `.venv\Scripts\python.exe -m pytest -q tests\agent_api\test_mcp_v2_tl494_stdio.py --basetemp .\logs\pytest-47` | Python 3.12.14 `.venv` | 0 | `1 passed in 1.07s` | `logs\47-pytest-tl494.log` | локально |
| Pytest MCP v2 (tl494 + file + chain) | `.venv\Scripts\python.exe -m pytest -q tests\agent_api\test_mcp_v2_tl494_stdio.py tests\agent_api\test_mcp_v2_file_stdio.py tests\agent_api\test_mcp_v2_chain_stdio.py --basetemp .\logs\pytest-48` | Python 3.12.14 `.venv`, Node v24.19.0 | 0 | `9 passed in 8.41s` | `logs\48-pytest-v2-all.log` | локально |

Изменено в цикле: добавлен регрессионный тест `tests/agent_api/test_mcp_v2_tl494_stdio.py` (209 строк, 1 тест); код продукта не менялся. Коммит `6352642a`, 1 файл, `+209`. Не коммитились: `STATE.md`, `TEST-MATRIX.md`, `logs/`, `ui/editor/e2e/playwright-report/`. Файлы `tests/agent_api/{test_c3_provenance.py,test_mcp_skills_stdio.py,test_mcp_stdio.py,test_vision.py}` со статусом ` M` — CRLF/stat-шум, `git diff --stat` пуст.
## Шаг 5 — нативный Windows на SHA `6352642a` (без новых коммитов кода)

Окружение: Windows x64, профиль `Turbo`, DPI 96 (100%), установка в `%TEMP%\gigatool\gscad-install-6352642a\NSIS Установка CAD с пробелами`, сборка — `ui\desktop\src-tauri\target\release\bundle\nsis\…_x64-setup.exe` (331 756 888 байт, SHA256 `7B00B011…`), установленный EXE — `E428744A…`, версия `0.1.0`. Все прогоны локальные, вручную (CI и браузер не использовались).

| Проверка | Команда / способ | Окружение | Exit / итог | Результат | Лог / артефакт | Тип |
|---|---|---|---|---|---|---|
| Sidecar (PyInstaller) | `ui\desktop\build-sidecar.ps1` → `smoke-packed-sidecar.py` | `.venv` Python 3.12.14 | 0 | PASS: `engine-bridge.exe` 29 691 520 байт SHA256 `679BD446…`; `PACKAGED_SVG_PASS bytes=17788 source_nets=15`, `PACKAGED_PNG300_PASS bytes=63116`, `PACKAGED_CLEAN_PATH_AND_RUNTIME_PASS` | `logs\50-…`, `logs\51-…` | локально |
| Rust-тесты | `cargo test` (worktree) | rustc 1.98.1 x86_64-pc-windows-msvc | 0 | 15/15 PASS | `logs\52-cargo-test.log` | локально |
| Сборка Tauri/NSIS x64 | `npx --yes @tauri-apps/cli@2 build --bundles nsis --ci --verbose` (cwd `ui\desktop\src-tauri`) | Node 24.19.0, VS BuildTools, `%LOCALAPPDATA%\tauri\NSIS`; `.venv\Scripts` в `PATH` | 0 | Setup 331 756 888 байт SHA256 `7B00B011…`; 2 NSIS warning `6040 LangString "choowHowToInstall"`; сгенерированы `installer.nsi` (670 строк), `Russian.nsh`, `English.nsh`, `dpi.nsh` … | `logs\53-tauri-nsis-build.log`, `…\release\nsis\x64\` | локально |
| Тихая установка | `setup.exe /S /D=…\gscad-install-6352642a\NSIS Установка CAD с пробелами` | Windows x64, пользователь `Turbo` | 0 | PASS: `gost-cad-desktop.exe` 12 329 984 SHA256 `E428744A…`, `engine-bridge.exe` 29 691 520, `uninstall.exe` 99 240; запись HKCU Uninstall | — | локально |
| Запуск/закрытие установленного EXE | `logs\55-launch-close-test.ps1` | тот же | 0 | PASS: `exited_within_30s=True exitcode=0`, сирот 0 | `logs\55-….log` | локально |
| MCP-экспорт из GUI | `node logs\56-agent-export.mjs` (CDP) | установленное приложение, `…\gscad-gui\mcp-export.gscad.json` | 0 | PASS: `revision=7`, 10 218 байт SHA256 `DB3609A0…`, R1 `[90000,90000]`, C1 `[250000,90000]`, net `N1` = R1.2+C1.1 `verified`, провод `manual-1` v0 `[98000,90000]` anchor R1.2, v1 `[242000,90000]` anchor C1.1 | `logs\56-agent-export.log` | локально |
| Импорт MCP-экспорта в установленное приложение | CDP `logs\63-cdp-import.mjs`; UIA на свежем экземпляре | установленное приложение (WebView2) | 0 | PASS | `logs\63-cdp-import.log` | локально |
| Скрин «до», зум 100%, панорама | `computer_use` screenshot | окно 900×630 | — | R1 bbox `(349,262,390,300)` при 100% | `logs\68-gui-before.png`, `logs\71-zoom100.png`, `logs\72-pan-r1-visible.png` | локально |
| Правка R1 (drag +1 ячейка = +1000 µm) | `computer_use` drag foreground `(372,284)→(376,284)` | установленное приложение | — | PASS: баннер `REROUTE_REVIEW_REQUIRED`, R1 bbox `(353,262,394,300)`, выводы и провод +4 px (1000 µm) | `logs\73-after-move-r1.png`, `logs\75-measure-wire.py` | локально |
| Undo / Redo | кнопки «Отменить» / «Повторить» (foreground) | — | — | PASS: bbox после undo `(349,262,390,300)`, после redo `(353,262,394,300)` | `logs\76-after-undo.png`, `logs\77-after-redo.png` | локально |
| Сохранение в GUI | Ctrl+S / диалог → «Проверка цепи.gscad.json» | — | — | PASS: файл 10 259 байт SHA256 `4FA4F005…`, статус «Сохранено» | `logs\78-save-dialog.png`, `logs\79-after-save.png`, `…\gscad-gui\Проверка цепи.gscad.json` | локально |
| Сравнение графа до/после | `logs\79-compare-graph.py <before> <after>` | Python 3.12 `.venv` | 0 | PASS: R1 `[90000,90000]→[91000,90000]`; C1 SAME; `manual-1:v0` `[98000,90000]→[99000,90000]` anchor pin R1.2; v1 SAME; `needs_routing_review` null→true; `N1` members SAME (R1.2+C1.1); `route_status verified→partial`; texts/provenance SAME | `logs\79-compare-graph.log` | локально |
| Повторное открытие сохранённого файла | «Открыть файл» в GUI → `…\gscad-gui\Проверка цепи.gscad.json` | установленное приложение | — | PASS: схема открыта, undo/redo неактивны | `logs\81-reopened.png` | локально |
| Повторное чтение через Python MCP stdio | `logs\82-reread-mcp.py` → `schematic_render_project_file` (`GSE_MCP_V2_ENABLED=1`, `GSE_MCP_V2_ROOT=%TEMP%\gigatool\gscad-gui`) | Python 3.12 `.venv`, MCP stdio, resvg_py 0.5.0, PIL | 0 | PASS: `file unchanged True`, `project_sha256 6fd38075…`, PNG `(2100,1485)` `png_sha256 5e207187…` `png_sha_matches True`, `svg_sha256 9e63efbf…` (3 783 байт, LF — после исправления `write_bytes`), `approval DRAFT`, 2 компонента, 1 net, `members ["R1.2","C1.1"]`, `route_status partial`, `membership_or_status_diffs {}`, `sheet_texts ["R1","C1","N1"]`; неверный `expected_sha256` → `SOURCE_SHA_CONFLICT` | `logs\82-reread-mcp.log`, `logs\82-mcp-reread\{chain.png,chain.svg,chain-meta.json}` | локально |
| Экспорт PNG 300 DPI из GUI | «Экспорт» → PNG 300 DPI → `…\Проверка цепи-300dpi.png` | установленное приложение | 0 (`logs\88-inspect-png.log`) | PASS: 62 392 байт SHA256 `108f61d5…`, RGB 4961×3508, dpi 299.9994, `content_bbox (980,1015,3048,1418)`; R1, провод, C1, подписи R1/N1/C1 видны; рамки и номиналов нет (рамка — по коду превью `include_frame=False`, `NOT_ESKD_CERTIFIED`; номиналы — нативный путь не вызывает `layoutLabels`) | `logs\88-inspect-png.log`, `logs\88-png300\*.png` | локально |
| Экспорт SVG из GUI | «Экспорт» → SVG → `…\Проверка цепи.svg` | установленное приложение | 0 (`logs\94-inspect-svg.log`) | PASS: 3 639 байт SHA256 `345D450D…`, A3 `viewBox="0 0 420 297"`, `data-export-profile="clean"`, `data-approval-status="DRAFT"`, слои без `frame`, тексты R1/C1/N1, номиналов нет | `logs\94-inspect-svg.log` | локально |
| Сравнение GUI-SVG ↔ MCP `chain.svg` | `logs\95-compare-svg.py <gui.svg> <mcp.svg>` | Python 3.12 `.venv` | 0 | `same_source_project_sha256/same_export_profile/same_approval/same_texts = true`, `gui_has_frame false`, `mcp_has_frame true` — единственное отличие слой `frame` (MCP дефолт `include_frame=True`) | `logs\95-compare-svg.log` | локально |
| Мастер установки: «Готово» закрывает мастер | интерактивный установщик (pid 21368), foreground-клик `(364,365)` окна 3407936; UIA Invoke кнопки «Готово» — no-op | Windows x64, 100% DPI | — | PASS: `installer_pid_21368_exited=True`, `installer_proc_alive_after=0`; UIA Invoke: `effect: unverifiable` (не сработал) | `logs\102-finish-click-check.log`, `logs\103-installer-after-finish-invoke.png`, `logs\104-finish-foreground-result.log` | локально |
| Мастер установки: «Запустить» открывает установленный EXE | тот же мастер, галочка ярлыка снята, «Запустить» оставлена | — | — | PASS: `app_pid=17172 …\gost-cad-desktop.exe`, `hwnd=2229546`, заголовок `[GOST Schematic CAD — Редактор электрических схем (предварительная версия)]`, `responding=True`; ярлык не изменился (mtime `2026-12-23T01:15:26`) | `logs\105-launched-from-finish.png`, `logs\104-…log` | локально |
| Штатное закрытие открытого из мастера | `CloseMainWindow()` | — | 0 | PASS: `exited_within_30s=True`, `leftover_processes=0`, `installer_alive=0` | `logs\106-close-after-finish-launch.log` | локально |
| Мастер: обрезка текста, 100% DPI | визуальный осмотр скринов | — | FAIL | Заголовок в 3 строки срезан на приветствии и финише, описание обрезано справа (стр. 1–5); вероятная причина — MUI2-шаблон Tauri (`Welcome.nsh` метка `120u 10u 195u`, высота заголовка 38/28; `Finish.nsh`), опечатка `choowHowToInstall` (NSIS warning 6040) | `logs\96`, `logs\97`, `logs\98`, `logs\99`, `logs\100`, `logs\101` PNG | локально |
| DPI 125% / 150% | — | система 96 dpi, системный DPI не менялся | — | NOT RUN (небезопасно менять DPI пользователя без подтверждения) | — | — |
| Сравнение с `r75/dot-installer-fit` (`e6b2a53e`) | `git show --stat` / `git diff --stat origin/r75/dot-installer-fit …`, `git show 76543940` | git 2.55.0 | 0 | Не слито: 454 файла `+42870 −4733`, `merge-base 7ea3304a…`; r75 — отдельная линия (Ambient, удалены Python-MCP и Node-агент, добавлены `signed_updates.rs`, `installer/manga.nsi`, `component_labels.py`); образец правки обрезки — `76543940` | — | локально |
| Реальный Codex CLI | `codex exec --ignore-user-config --ephemeral …` | Codex 0.179.0-alpha.5.1 | 1 | BLOCKED: `403 Forbidden` + `workspace routing discovery failed`, MCP не вызывался; второй клиент (Claude Code/DeepSeek) недоступен | `logs\42-codex-retry.jsonl`/`.stderr` | внешний блокер |
| Независимая контрольная проверка | — | — | — | NOT RUN (шаг 6) | — | — |

Итог шага 5: PASS — сборка, установка, мастер («Готово»/«Запустить»), правка R1, undo/redo, сохранение, повторное открытие, обратное чтение MCP, SVG и PNG 300 dpi; FAIL — обрезка текста мастера на 100%; NOT RUN — DPI 125/150%, независимая проверка (шаг 6); BLOCKED — реальный Codex CLI (403). Коммитов кода в этом шаге не было (HEAD `6352642a`). Не коммитились: `STATE.md`, `TEST-MATRIX.md`, `logs/`.

## Шаг 5 — цикл 3: обрезка текста мастера NSIS (коммит `d0de86ca`, сборка с хуком `A2EA71E0…`)

Окружение то же: Windows x64, пользователь `Turbo`, DPI 96 (100%), установка в `%TEMP%\gigatool\gscad-install-6352642a\NSIS Установка CAD с пробелами` (переустановлена поверх `E428744A…` сборкой с хуком). Все прогоны локальные, вручную; CI и браузер не использовались.

| Проверка | Команда / способ | Окружение | Exit / итог | Результат | Лог / артефакт | Тип |
|---|---|---|---|---|---|---|
| Регрессионный тест хука | `.venv\Scripts\python.exe -m pytest tests/test_installer_hooks.py -q -p no:cacheprovider` | Python 3.12.14 `.venv` | 0 | PASS: `5 passed in 0.03s` (config `installerHooks`, файл хука, BOM, длина строк, отсутствие `${LANG_` в коде) | `logs\107-installer-hooks-pytest.log` | локально |
| Ruff целевого теста | `.venv\Scripts\ruff.exe check tests/test_installer_hooks.py` | ruff 0.17.8 | 0 | All checks passed! | `logs\107-…`, вывод сессии | локально |
| Пересборка Tauri/NSIS x64 с хуком | `npx --yes @tauri-apps/cli@2 build --bundles nsis --ci --verbose` (cwd `ui\desktop\src-tauri`, `.venv\Scripts` в `PATH`) | Node 24.19.0, VS BuildTools, NSIS 3.13 | `tauri_build_exit=0` | PASS: setup 331 764 645 байт SHA256 `A2EA71E0AE272A55E29A91DBD0DE46FF99914202D65ECE7CAA8373E7EE477F1E`; `installer.nsi` L40 `!include …\installer\installer-hooks.nsh`; 6 pages, 2015 instructions; предупреждений про `gscad*` нет; остались 2 warning `6040: LangString "choowHowToInstall"` (в `Russian.nsh`/`English.nsh` L8 корректный `chooseHowToInstall`) | `logs\108-tauri-nsis-build-hook.log`, `…\target\release\nsis\x64\installer.nsi` | локально |
| Мастер, стр. 1–3 (100% DPI) | интерактивный установщик pid 14636, окно 2359350 (`computer_use`) | Windows x64, 100% DPI | — | PASS: приветствие — заголовок «Установка GOST Schematic CAD» в одну строку, текст в две, обрезки нет; «Уже установлено»; «Выбор папки установки» — текст не обрезан, поле пути, «Обзор…», «Назад»/«Далее >»/«Отмена» видны | `logs\109-installer-welcome-hook.png`, `logs\110-installer-page2-hook.png`, `logs\111-installer-page3-hook.png` | локально |
| Мастер, стр. 4 → финиш | UIA Invoke «Далее >» (`s0000004e:0`) | — | — | PASS: финиш «Установка завершена. Нажмите «Готово».», без обрезки; чекбоксы «Запустить …» [1203] и «Добавить ярлык на рабочий стол» [1204], «Готово» видны | `logs\112-installer-finish-hook.png`, `logs\113-installer-finish-page-hook.png` | локально |
| Мастер: снятие галочки ярлыка (UIA) | UIA Invoke `s0000004f:2` | — | — | Не подтверждено: `no_change`, `effect: unverifiable`; ярлык на рабочем столе не изменился (mtime `2026-12-23T01:15:26`) | `logs\114-installer-finish-run-only-hook.png` | локально |
| Мастер: «Готово» закрывает мастер | foreground-клик `{pid:14636, window_id:2359350, x:364, y:365}` | — | — | PASS: tool вернул `foreground_unavailable`, но окно 2359350 исчезло; `installer_pid_14636_exited=True` | `logs\115-finish-hook-result.log` | локально |
| Мастер: «Запустить» открывает установленный EXE | продолжение того же запуска | — | — | PASS: `app_proc_count=1`, `pid=22400`, `…\gscad-install-6352642a\…\gost-cad-desktop.exe`, SHA256 `D1D0721352F2B0745E05B53F59A1E896DA74A92B42AB36714D78BBC0CCD9EC92`, окно 2424886, заголовок «GOST Schematic CAD — Редактор электрических схем (предварительная версия)», стартовый экран | `logs\115-finish-hook-result.log`, `logs\116-app-launched-from-finish-hook.png` | локально |
| Штатное закрытие приложения | `CloseMainWindow()` pid 22400 | — | 0 | PASS: `close_main_window_sent=True`, `exited_within_20s=True`, `leftover_processes=0` | `logs\117-close-after-finish-hook.log` | локально |
| Артефакты переустановленной сборки | PowerShell: размер/mtime/SHA256, VersionInfo, ярлыки, HKCU | — | 0 | `gost-cad-desktop.exe` 12 329 984 байт mtime `02:34:28` SHA256 `D1D07213…`; `engine-bridge.exe` 29 691 520 SHA256 `679BD446…`; `uninstall.exe` 99 240 SHA256 `DAECC0AD…`; версия `0.1.0`; desktop lnk 1 914 байт mtime `2026-12-23T01:15:26`; HKCU InstallLocation = temp-каталог | `logs\115b-reinstalled-artifacts.log` | локально |
| Сверка SHA release EXE ↔ установленный EXE | PowerShell | — | — | PASS (расхождение объяснено): длины равны 12 329 984 байт; `logs\126-compare-exe.log` — `diff_bytes=3`, `diff_blocks=1`, секция `.rdata` `[9093024..9093026]`, release `UNK` (`554e4b`) → извлечённый/установленный `NSS` (`4e5353`), строки `__TAURI_BUNDLE_TYPE_VAR_UNK` → `__TAURI_BUNDLE_TYPE_VAR_NSS`; `tauri-utils-2.10.4\src\platform.rs:370-397` — «modified by binary patching during build», `…_NSS` → `BundleType::Nsis`. Установленный EXE == извлечённый из setup == `D1D07213…`; release `EE585F85…`. Код продукта идентичен, дефекта нет | `logs\126-compare-exe.py`, `logs\126-compare-exe.log` | локально |
| Повтор сценария редактирования/обратного чтения на сборке с хуком | — | — | — | PASS: выполнен на сборке с хуком `d0de86ca`/EXE `D1D07213…` (pid 14216) — см. раздел «Шаг 6 (продолжение)» ниже; на сборке `7B00B011…`/EXE `E428744A…` — `logs\68`–`95` | `logs\122`–`125` | локально |
| DPI 125% / 150% | — | система 96 dpi | — | NOT RUN | — | — |
| Реальный Codex CLI | — | Codex 0.179.0-alpha.5.1 | 1 | BLOCKED: `403 Forbidden`, `workspace routing discovery failed` | `logs\42-codex-retry.jsonl`/`.stderr` | внешний блокер |
| Независимая контрольная проверка | — | — | — | NOT RUN (шаг 6) | — | — |

Итог цикла 3: PASS — обрезка подписей приветствия/финиша на 100% DPI устранена, кнопки видны/кликабельны, «Готово» закрывает мастер, «Запустить» открывает установленный EXE, 5 регрессионных тестов зелёные; коммит `d0de86ca` (3 файла, `+110 −1`). Не закрыто: DPI 125/150% (NOT RUN), расхождение SHA release/установленный EXE, 2 NSIS warning `choowHowToInstall`, повтор полного GUI-сценария на сборке с хуком, вопрос номиналов, шаг 6, внешний блокер Codex (403).
## Шаг 6 — вопрос номиналов «1к»/«100н» (закрыт как ограничение)

| Проверка | Ожидаемое | Фактическое | Статус | Доказательство |
|---|---|---|---|---|
| Номиналы на холсте | видны R1, «1к», «100н» | `layoutLabels` рисует refdes+value; e2e labels.spec.mjs | PASS (редактор) | `ui/editor/src/export/labels.ts:45`, `labels.spec.mjs:37` |
| Номиналы в нативном/MCP экспорте | (вопрос) | экспортируются только `sheets[].texts/labels`; `value` не выводится | ОГРАНИЧЕНИЕ (by-design текущего экспорта) | `ui/bridge/export/project_v2.py:181–197`, `logs\88`, `logs\95` |
| Эталон TL494 | номиналы не требуются | `value=''` у всех 23, `texts=[]` | PASS | `ui/fixtures/tl494-source-e695-v2.gscad.json` |
## Шаг 6 — независимая контрольная проверка на SHA `d0de86ca` (локально, не CI)

| Проверка | Ожидаемое | Фактическое | Статус | Доказательство |
|---|---|---|---|---|
| `ruff check --exclude logs .` | exit 0 | exit 0 | PASS | `logs\120-independent-ruff.log` |
| pytest без cairo в PATH | — | exit 1: 6 failed (cairo-2), 71 passed, 32 subtests | ОКРУЖЕНИЕ (не дефект) | `logs\120` первая попытка |
| pytest целевых наборов с `C:\msys64\mingw64\bin` | exit 0 | exit 0, `76 passed, 33 subtests passed in 12.55s` | PASS | `logs\120-independent-pytest.log` |
| Независимая сверка графа before→after (без импорта продукта) | R1 `[9e4,9e4]→[9.1e4,9e4]`, цепь N1 и выводы R1.2/C1.1 без изменений | совпало; `route_status verified→partial`, `needs_routing_review true`, v0 `[9.8e4]→[9.9e4]` якорь pin R1.2; before digest `63506ae3…`, after `6fd38075…` | PASS | `logs\121-independent-verify.py` / `.log` (`INDEPENDENT_GRAPH_OK`) |
| Свежий MCP-процесс: рендер файла с `expected_sha256` | PNG декодируется, digest/sha совпадают, состав цепи совпадает, неверный digest отклонён | `INDEPENDENT_MCP_REREAD_OK`: PNG 2100×1485, `project_sha_match True`, `svg_sha_match True`, `members_equal True`, `SOURCE_SHA_CONFLICT` на неверный digest, файл не изменён | PASS | `logs\121-independent-mcp-reread.py` / `.log`, `logs\121-mcp-reread\` |
| Полный GUI-сценарий на сборке с хуком `d0de86ca` | импорт, drag R1, undo/redo, сохранение, повторное открытие, MCP-перечитывание, SVG, PNG 300 dpi, штатное закрытие | PASS — см. раздел «Шаг 6 (продолжение) — полный GUI-сценарий на сборке с хуком `d0de86ca`» | PASS | `logs\122`–`125` |
| DPI 125% / 150% | — | система 96 dpi | NOT RUN | — |
| Реальный Codex CLI | — | `403 Forbidden` | BLOCKED (внешний) | `logs\42` |

Итог шага 6: PASS — независимый повтор ruff (0), pytest (76 passed, 33 subtests), сверка графа и свежее MCP-перечитывание на точном SHA `d0de86ca`; потерь данных/цепей нет. Расхождение SHA release/installed EXE объяснено: `logs\126-compare-exe.log` — 3 байта `.rdata` `[9093024..9093026]` `UNK`→`NSS` (`__TAURI_BUNDLE_TYPE_VAR_UNK`→`__TAURI_BUNDLE_TYPE_VAR_NSS`), `tauri-utils-2.10.4\src\platform.rs:370-397` (`…_NSS` → `BundleType::Nsis`), код продукта идентичен. Остаются: DPI 125/150% (NOT RUN), внешний блокер Codex (403), второй клиент и issue #235 недоступны.

## Шаг 6 (продолжение) — полный GUI-сценарий на сборке с хуком `d0de86ca` (локально, установленный EXE `D1D07213…`, pid 14216)

| Проверка | Ожидаемое | Фактическое | Статус | Доказательство |
|---|---|---|---|---|
| Запуск установленного EXE и импорт `mcp-export.gscad.json` | окно, схема загружена | EXE `D1D07213…`, 29%, `alert=null`, `LOGS=[]` | PASS | `logs\122-*` |
| Масштаб 100% + панорама | символы и провод в кадре | R1 `(160,205)`, C1 `(800,197)`, net `y=213 x224→800` | PASS | `logs\123-measure-after-pan.log` |
| Drag R1 на одну ячейку | R1 +1000 µm, конец провода за R1.2, цепь цела | R1 `(160,205)→(164,205)`, net `(576×0)→(572×0)` right 800, C1 без изм., alert `REROUTE_REVIEW_REQUIRED` | PASS | `logs\123-measure-after-move-r1.*`, `logs\123-gui-after-move-r1.png` |
| Undo | возврат | R1 `(160,205)`, net `(576×0)`, `alert=null` | PASS | `logs\123-measure-after-undo.*` |
| Redo | повтор сдвига | R1 `(164,205)`, net `(572×0)`, `alert=null` | PASS | `logs\123-measure-after-redo.*` |
| Сохранить «Проверка цепи.gscad.json» | файл записан | 10 259 байт SHA256 `4FA4F005…`, mtime `03:10:27` | PASS | `logs\124-measure-after-save.*` |
| Закрыть и открыть снова | граф на месте | заголовок «Проверка цепи», «Сохранено», R1 `(164,205)`, net `(572×0)`, отмена/повтор неактивны | PASS | `logs\124-measure-after-reopen.*`, `logs\124-gui-after-reopen.png` |
| Независимая сверка графа | R1 +1000 µm, N1 `['C1.1','R1.2']` без потерь | digest `63506ae3…`→`6fd38075…`, v0 `→[99000,90000]` якорь R1.2, `INDEPENDENT_GRAPH_OK` | PASS | `logs\124-independent-verify.log` |
| Свежий Python MCP-процесс | PNG декодируется, состав цепи совпадает, неверный digest отклонён | PNG 2100×1485, `project_sha_match True`, `svg_sha_match True`, `members_equal True`, `SOURCE_SHA_CONFLICT`, `INDEPENDENT_MCP_REREAD_OK` | PASS | `logs\124-independent-mcp-reread.log`, `logs\124-mcp-reread\` |
| Экспорт SVG из GUI | слои/тексты/узлы корректны, рамки нет | 3 639 байт SHA256 `345D450D…`, `clean`, `DRAFT`, `source 6fd38075…`, без `frame`; от MCP `chain.svg` отличие только `frame` | PASS | `logs\124-inspect-svg.log`, `logs\124-compare-svg.log` |
| Экспорт PNG 300 DPI из GUI | A3 300 dpi, текст и узлы, без рамки | 62 392 байт SHA256 `108F61D5…`, RGB 4961×3508, dpi 299.9994, поля 0, `content_bbox (980,1015,3048,1418)`, кроп: R1, провод, C1, подписи R1/N1/C1 | PASS | `logs\125-inspect-png-hook.log`, `logs\125-png300-inspect-hook\png300-content-crop.png` |
| DOM после экспорта PNG | схема не изменилась | `alert=null`, `modalOpen=false`, R1 `(164,205)`, net `(572×0)`, 100%, `LOGS=[]` | PASS | `logs\125-measure-after-export-png.log`, `logs\125-gui-after-export-png.png` |
| Закрытие приложения и release | процессы завершены | `APP_EXITED pid=14216`, `WEBVIEW_CHILDREN_GONE`, `NO_GOST_CAD_PROCESSES`, `release` | PASS | вывод bash |

Итог повтора: PASS — полный сценарий шага 3 на установленной сборке с хуком `d0de86ca` пройден; потерь данных/цепей нет; новых коммитов не требовалось.

## Шаг 6 (продолжение) — сверка SHA release EXE ↔ установленный EXE (объяснено)

| Проверка | Ожидание | Факт | Статус | Логи/скрины |
|---|---|---|---|---|
| Побайтовое сравнение PE `target\release\gost-cad-desktop.exe` ↔ `%TEMP%\gigatool\gscad-extract-hook\gost-cad-desktop.exe` ↔ установленный `…\gscad-install-6352642a\…\gost-cad-desktop.exe` | одинаковый код продукта | все три 12 329 984 байт; извлечённый == установленный == SHA256 `D1D07213…`; release == SHA256 `EE585F85…`; `diff_bytes=3`, `diff_blocks=1`, `.rdata` `[9093024..9093026]`, `UNK` (`554e4b`) → `NSS` (`4e5353`), `__TAURI_BUNDLE_TYPE_VAR_UNK` → `__TAURI_BUNDLE_TYPE_VAR_NSS`; `tauri-utils-2.10.4\src\platform.rs:369-397` — «modified by binary patching during build», `…_NSS` → `BundleType::Nsis` | PASS (объяснено, не дефект) | `logs\126-compare-exe.py`, `logs\126-compare-exe.log` |

Итог: PASS — установщик Tauri NSIS патчит 3-байтовый маркер типа бандла в своей копии EXE; `target\release` остаётся непропатченным. Код продукта идентичен, потерь данных/цепей нет. Исходники `tauri-bundler` в локальном cargo-registry отсутствуют — конкретная функция патча не цитировалась.