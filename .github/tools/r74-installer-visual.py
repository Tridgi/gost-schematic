"""Interactive NSIS evidence gate, restricted to disposable GitHub Windows runners."""

import ctypes
import hashlib
import json
import logging
import os
import subprocess
import sys
import time
from ctypes import wintypes
from pathlib import Path
from uuid import uuid4

import win32gui
from PIL import ImageChops
from pywinauto import Desktop

BM_CLICK = 0x00F5
BM_GETCHECK = 0x00F0
STM_GETIMAGE = 0x0173
IMAGE_BITMAP = 0
ART_ID = 17401
DIR_ID = 1019
BROWSE_ID = 1001
PROGRESS_ID = 1004
LOG_ID = 1016
SHOW_LOG_ID = 1027
NEXT_ID = 1
BACK_ID = 3


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def wait_for(predicate, seconds=30, label="condition"):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.10)
    raise RuntimeError(f"R74 timeout: {label}")


def visible_controls(window):
    return [control for control in window.descendants() if control.is_visible()]


def control_by_id(window, identity):
    matches = [
        control for control in visible_controls(window) if control.control_id() == identity
    ]
    return matches[0] if len(matches) == 1 else None


def find_window(pid):
    windows = Desktop(backend="win32").windows(process=pid, class_name="#32770")
    matches = [
        window for window in windows
        if window.is_visible() and control_by_id(window, NEXT_ID)
    ]
    return matches[0] if len(matches) == 1 else None


def click(window, identity):
    control = wait_for(
        lambda: control_by_id(window, identity), label=f"button {identity}"
    )
    require(control.is_enabled(), f"R74 button {identity} disabled")
    win32gui.PostMessage(control.handle, BM_CLICK, 0, 0)


def links(window):
    names = [control.window_text() for control in visible_controls(window)]
    return any("GitHub" in name for name in names) and any("Boosty" in name for name in names)


def artwork(window, middle=False):
    candidates = []
    for control in visible_controls(window):
        if control.class_name() != "Static":
            continue
        if middle and control.control_id() != ART_ID:
            continue
        if control.style() & 0x1F != 0x0E:
            continue
        rect = control.rectangle()
        if rect.width() < 60 or rect.height() < 80:
            continue
        if win32gui.SendMessage(control.handle, STM_GETIMAGE, IMAGE_BITMAP, 0):
            candidates.append(control)
    return max(candidates, key=lambda item: item.rectangle().height(), default=None)


def inside_left(control, art):
    return control.rectangle().right <= art.rectangle().left + 3


def capture(window, page_id, output, evidence, *, middle=False, left_ids=()):
    art = wait_for(lambda: artwork(window, middle), label=f"{page_id} artwork")
    rect = window.rectangle()
    ar = art.rectangle()
    get_dpi = ctypes.WinDLL("user32", use_last_error=True).GetDpiForWindow
    get_dpi.argtypes = [wintypes.HWND]
    get_dpi.restype = wintypes.UINT
    dpi = get_dpi(window.handle)
    require(dpi > 0, f"R74 {page_id} Windows DPI could not be measured")
    evidence[page_id + "_geometry"] = {
        "window": [rect.left, rect.top, rect.right, rect.bottom],
        "dpi": dpi,
        "scale_percent": round(100 * dpi / 96),
        "art": [ar.left, ar.top, ar.right, ar.bottom],
    }
    require(ar.left > rect.left + rect.width() * 0.45, f"R74 {page_id} art not on right")
    require(ar.right <= rect.right and rect.top <= ar.top < ar.bottom <= rect.bottom,
            f"R74 {page_id} art outside: rect={evidence[page_id + '_geometry']}")
    for identity in left_ids:
        control = control_by_id(window, identity)
        require(control is not None, f"R74 {page_id} missing native control {identity}")
        require(inside_left(control, art), f"R74 {page_id} control {identity} overlaps art")
        require(control.rectangle().width() > 25, f"R74 {page_id} narrow control {identity}")
    if not middle:
        for control in visible_controls(window):
            link_text = control.window_text()
            if link_text.startswith(("GitHub —", "Boosty —")):
                require(inside_left(control, art), f"R74 {page_id} {link_text} overlaps art")
    window.set_focus()
    time.sleep(0.15)
    shot = window.capture_as_image().convert("RGB")
    require(shot.width > 250 and shot.height > 180, "R74 screenshot too small")
    crop = shot.crop((ar.left - rect.left, ar.top - rect.top,
                      ar.right - rect.left, ar.bottom - rect.top))
    require(any(high - low > 30 for low, high in crop.getextrema()), "R74 blank art")
    screenshot_path = output / f"{page_id}.png"
    shot.save(screenshot_path, format="PNG")
    evidence[page_id] = {
        "window_size": [shot.width, shot.height],
        "art_rect": [ar.left - rect.left, ar.top - rect.top, ar.width(), ar.height()],
        "sha256": hashlib.sha256(screenshot_path.read_bytes()).hexdigest(),
    }
    print(f"R74 captured {page_id}: {evidence[page_id]}", flush=True)
    return shot


def set_path(window, path):
    edit = wait_for(lambda: control_by_id(window, DIR_ID), label="directory edit")
    edit.set_edit_text(str(path))
    require(edit.window_text() == str(path), "R74 directory text mismatch")
    def valid_path():
        button = control_by_id(window, NEXT_ID)
        return button is not None and button.is_enabled()

    wait_for(valid_path, label="valid path")


def run():
    require(sys.platform == "win32", "R74 Windows only")
    require(os.environ.get("GITHUB_ACTIONS") == "true", "R74 CI only")
    temp = Path(os.environ["RUNNER_TEMP"]).resolve()
    setup = Path(sys.argv[1]).resolve()
    output = Path(sys.argv[2]).resolve()
    require(output.is_relative_to(temp), "R74 evidence outside runner temp")
    require(setup.is_relative_to(temp), "R74 setup outside runner temp")
    require(setup.is_file(), "R74 setup missing")
    output.mkdir(parents=True, exist_ok=True)
    install_dir = temp / ("gscad-r74-visual-" + uuid4().hex)
    exe = install_dir / "gost-cad-desktop.exe"
    uninstaller = install_dir / "uninstall.exe"
    evidence = {
        "source_sha": os.environ["GSCAD_R9_BINARY_SOURCE_SHA"],
        "installer_sha256": hashlib.sha256(setup.read_bytes()).hexdigest(),
        "status": "FAILED",
        "visual_review": "PENDING_HUMAN_REVIEW",
    }
    proc = subprocess.Popen([str(setup), "/NS"])
    window = None
    try:
        window = wait_for(lambda: find_window(proc.pid), 90, "welcome window")
        wait_for(lambda: links(window), label="welcome links")
        first = capture(window, "01-welcome", output, evidence)
        click(window, NEXT_ID)
        wait_for(lambda: control_by_id(window, DIR_ID), label="directory page")
        set_path(window, install_dir)
        capture(window, "02-settings", output, evidence, middle=True,
                left_ids=(DIR_ID, BROWSE_ID))
        click(window, BACK_ID)
        wait_for(lambda: links(window), label="back to welcome")
        require(control_by_id(window, DIR_ID) is None, "R74 back did not leave directory")
        click(window, NEXT_ID)
        edit = wait_for(lambda: control_by_id(window, DIR_ID), label="directory return")
        require(edit.window_text() == str(install_dir), "R74 back lost destination")
        click(window, NEXT_ID)
        wait_for(lambda: control_by_id(window, PROGRESS_ID), 120, "actual progress page")
        capture(window, "03-install", output, evidence, middle=True,
                left_ids=(PROGRESS_ID,))
        # Do not fake the installer progress or auto-advance while extraction is running.
        wait_for(lambda: proc.poll() is not None or (
            exe.is_file() and uninstaller.is_file()
            and control_by_id(window, NEXT_ID)
            and control_by_id(window, NEXT_ID).is_enabled()
        ), 600, "real installation completion")
        require(proc.poll() is None, "R74 setup exited before finish page")
        require(exe.is_file() and uninstaller.is_file(), "R74 files not installed")
        # NSIS has finished extraction but still displays the real progress page.
        # Its artwork must persist until the user advances to the finish page.
        capture(window, "03-completed", output, evidence, middle=True,
                left_ids=(PROGRESS_ID, SHOW_LOG_ID))
        click(window, NEXT_ID)
        wait_for(lambda: links(window), 60, "finish page links")
        require(control_by_id(window, PROGRESS_ID) is None, "R74 progress still active")
        last = capture(window, "04-finish", output, evidence)
        require(first.size == last.size, "R74 window changed size")
        require(ImageChops.difference(first, last).getbbox() is not None, "R74 identical pages")
        # No app launch, shortcut creation, or reboot on the disposable runner.
        for control in visible_controls(window):
            if control.class_name() != "Button":
                continue
            style = control.style() & 0xF
            if style in (4, 9):
                raise RuntimeError("R74 unexpected reboot/radio choice on finish page")
            if style in (2, 3, 5, 6) and win32gui.SendMessage(
                control.handle, BM_GETCHECK, 0, 0
            ):
                control.click()
                require(not win32gui.SendMessage(control.handle, BM_GETCHECK, 0, 0),
                        "R74 finish option not cleared")
        click(window, NEXT_ID)
        require(proc.wait(timeout=90) == 0, "R74 installer exit code")
        require(exe.is_file(), "R74 missing installed exe")
        result = subprocess.run([str(uninstaller), "/S"], timeout=180, check=False)
        require(result.returncode == 0 and not exe.exists(), "R74 uninstall failed")
        evidence["status"] = "PASS_INTERACTIVE_FLOW"
        print("R74_INTERACTIVE_FLOW_PASS", flush=True)
    except Exception as error:
        evidence["error"] = str(error)
        if window is not None and proc.poll() is None:
            try:
                window.capture_as_image().save(output / "failure.png")
            except Exception as capture_error:
                # Preserve the primary test failure and record secondary diagnostics.
                evidence["failure_capture_error"] = str(capture_error)
                logging.getLogger(__name__).exception("R74 could not capture the failure screenshot")
        raise
    finally:
        try:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=30)
            if uninstaller.is_file():
                subprocess.run([str(uninstaller), "/S"], timeout=180, check=False)
        finally:
            (output / "evidence.json").write_text(
                json.dumps(evidence, indent=2, ensure_ascii=False), encoding="utf-8"
            )


if __name__ == "__main__":
    run()
