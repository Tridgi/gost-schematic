"""Regression checks for the native installer artwork, independent of Windows."""
import importlib.util
from pathlib import Path

from PIL import Image

SPEC = importlib.util.spec_from_file_location("r74_art", Path(__file__).with_name("prepare_art.py"))
assert SPEC is not None and SPEC.loader is not None
ART = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ART)


def test_horizontal_fade_is_monotone_and_seamless() -> None:
    mask = ART.fade_mask((250, 314))
    values = [mask.getpixel((x, 0)) for x in range(mask.width)]
    assert values[0] == 0
    assert values[-1] == 255
    assert values == sorted(values)
    assert 0 < values[40] < 255


def test_all_four_native_scenes_have_paper_seam_and_distinct_art() -> None:
    with Image.open(ART.SOURCES / "shipyard.webp") as source:
        shipyard = source.convert("RGB")
    rendered = []
    for name in ART.EXPECTED:
        with Image.open(ART.SOURCES / f"{name}.webp") as source:
            image = ART.compose(source.convert("RGB"), shipyard, (250, 314))
        assert image.mode == "RGB"
        assert image.size == (250, 314)
        assert all(image.getpixel((0, y)) == ART.PAPER for y in range(image.height))
        assert image.getextrema() != tuple((v, v) for v in ART.PAPER)
        rendered.append(image.tobytes())
    assert len(set(rendered)) == 4


def test_native_template_preserves_real_progress_and_directory_controls() -> None:
    text = Path(__file__).with_name("manga.nsi").read_text(encoding="utf-8")
    assert "!insertmacro MUI_PAGE_DIRECTORY" in text
    assert "!insertmacro MUI_PAGE_INSTFILES" in text
    assert "!insertmacro R74ScaleMiddle $mui.InstFilesPage.ProgressBar 0" in text
    assert "!insertmacro R74ScaleMiddle $mui.DirectoryPage.Directory 2" in text
    directory = text.split("; 5. Choose install directory page", 1)[1]
    directory = directory.split("!insertmacro MUI_PAGE_DIRECTORY", 1)[0]
    assert "!define MUI_PAGE_CUSTOMFUNCTION_LEAVE R74MiddleRelease" in directory


def test_native_template_keeps_art_visible_on_completed_progress_page() -> None:
    text = Path(__file__).with_name("manga.nsi").read_text(encoding="utf-8")
    progress = text.split("; 7. Installation page", 1)[1].split("; 8. Finish page", 1)[0]
    assert "!define MUI_PAGE_CUSTOMFUNCTION_SHOW R74InstallShow" in progress
    assert "MUI_PAGE_CUSTOMFUNCTION_LEAVE" not in progress
    for function in ("R74FinishShow", ".onGUIEnd"):
        cleanup = text.split(f"Function {function}\n", 1)[1].split("FunctionEnd", 1)[0]
        assert "Call R74MiddleRelease" in cleanup
