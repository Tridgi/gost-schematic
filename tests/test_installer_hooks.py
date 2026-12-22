"""Регрессия обрезки текста мастера установщика (logs/96..100).

Штатные строки MUI2 для страниц Welcome и Finish не помещаются в панель
шириной 195u при 100% DPI. Tauri подключает ``bundle.windows.nsis.installerHooks``
до объявления страниц, и хук переопределяет заголовки и тексты. Здесь
проверяются контракт конфигурации и свойства самого файла хука.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC_TAURI = ROOT / "ui" / "desktop" / "src-tauri"
CONFIG = SRC_TAURI / "tauri.conf.json"
HOOK_REL = "installer/installer-hooks.nsh"
LANG_IDS = (1049, 1033)
REQUIRED_DEFINES = (
    "MUI_WELCOMEPAGE_TITLE",
    "MUI_WELCOMEPAGE_TEXT",
    "MUI_FINISHPAGE_TITLE",
    "MUI_FINISHPAGE_TEXT",
)
LANGSTRING_RE = re.compile(r'^LangString\s+(\w+)\s+(\d+)\s+"(.*)"\s*$', re.MULTILINE)


def _load() -> tuple[dict, bytes, str, dict[tuple[str, int], str]]:
    config = json.loads(CONFIG.read_text(encoding="utf-8"))
    raw = (SRC_TAURI / HOOK_REL).read_bytes()
    text = raw.decode("utf-8-sig")
    strings = {
        (name, int(lang)): value
        for name, lang, value in LANGSTRING_RE.findall(text)
    }
    return config, raw, text, strings


def test_nsis_hook_is_configured() -> None:
    config, _, _, _ = _load()
    nsis = config["bundle"]["windows"]["nsis"]
    assert nsis["installerHooks"] == HOOK_REL
    assert (SRC_TAURI / HOOK_REL).is_file()


def test_hook_has_utf8_bom_for_makensis() -> None:
    # makensis /V2 без BOM падает "Bad text encoding" на кириллице.
    _, raw, _, _ = _load()
    assert raw.startswith(b"\xef\xbb\xbf")


def test_hook_overrides_all_four_captions_in_both_languages() -> None:
    _, _, text, strings = _load()
    for define in REQUIRED_DEFINES:
        assert f'!define {define} "$(' in text, f"{define} не переопределён"
    for name in ("gscadWelcomeTitle", "gscadWelcomeText", "gscadFinishTitle", "gscadFinishText"):
        for lang in LANG_IDS:
            assert strings.get((name, lang)), f"нет строки {name} для языка {lang}"


def test_hook_does_not_use_language_macros_undefined_at_include_time() -> None:
    # ${LANG_RUSSIAN} определён только после !insertmacro MUI_LANGUAGE,
    # а хук включается раньше; makensis молча подставляет 1033.
    _, _, text, _ = _load()
    code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith(";"))
    assert "${LANG_" not in code


def test_captions_fit_the_mui_panels() -> None:
    _, _, _text, strings = _load()
    # Панель MUI2 — 195u (~292 px при 100% DPI), 9pt текст вмещает ~50 знаков.
    for lang in LANG_IDS:
        title = strings[("gscadWelcomeTitle", lang)]
        finish_title = strings[("gscadFinishTitle", lang)]
        assert len(title) <= 40, title
        assert len(finish_title) <= 40, finish_title
        for name in ("gscadWelcomeText", "gscadFinishText"):
            value = strings[(name, lang)]
            lines = [line for line in value.split("$\\r$\\n") if line]
            assert 1 <= len(lines) <= 3, (name, lang, lines)
            assert all(len(line) <= 50 for line in lines), (name, lang, lines)
