# R74 manga installer — visual candidate

The user approved the sage-grey monochrome manga direction and requested distinct poses: welcome, preparation, working on a tablet, and a smiling thumbs-up when done.

- Open `preview/index.html` to try the full four-stage interactive layout. All four 650×870 WebP illustrations are included, and the preview has real keyboard-operable controls and fixed links. Progress is simulated; it does not install software.
- `tauri.manga.conf.json` is a separate opt-in Windows packaging overlay. Existing default configuration remains unchanged. It retains current-user installation, offline WebView2, updater and file identity.
- `manga.nsi` derives from the exact Tauri CLI v2.12.6 stock template (upstream blob 75efe3da953fb6914a08359705d94d9ee8732542). Only visual callbacks, paper/ink colors and developer credits are modified.
- Native candidate uses the welcome/finish wizard image slot and the directory/progress header image slot. This is intentionally a first MUI-native implementation, not a pixel-identical clone of the full browser mockup.
- Four WebP assets are hash-checked and converted to RGB BMPs by `prepare_art.py`. Generated files are excluded from Git. From repo root: `python -m pip install Pillow==11.3.0` then `python ui/desktop/src-tauri/installer/prepare_art.py`. From src-tauri: `npx --yes @tauri-apps/cli@2.12.6 build --bundles nsis --config installer/tauri.manga.conf.json`.
- Support URLs open only on explicit click. Standard NSIS installation steps, error handling, progress, maintenance, launch and shortcuts remain authoritative. No production signing changes.

Acceptance pending: actual NSIS compilation, full R72 Windows gate, interactive screenshot review of all four pages (including DPI 100/125/150%), click/cancel/return/repair/upgrade/uninstall, silent update and unchanged project persistence. Do not mark artwork or installer visually approved merely because silent installation passes. User's next approval is for the full interactive native design, not just the first visual candidate.

## Ambient revision (user approved)

The approved browser prototype replaces the split view with a single paper canvas: right-side hero with a leftward mask, low-opacity shipyard art, slide/fade transition and reduced-motion support. The exact approved HTML and shipyard WebP are versioned. Native candidate renders a precomposited, seam-free paper fade using Pillow, places welcome/finish art on the right, and preserves real NSIS controls and progress. Settings/install still use the standard header slot; full-size intermediate art and animated native transitions are not implemented. Verify right-side layout at all supported DPI settings before accepting a Windows installer.

## Full-page native candidate

The directory and actual NSIS instfiles child dialogs now attempt a 60/40 reflow: the existing editable path, Browse, space labels, progress control and installation log remain live on the left; a full-height faded bitmap occupies the right. A failed bitmap allocation leaves standard control placement intact. Bitmap resources are detached and released on page leave. The old small header art is generated separately. Welcome/finish text widths are bounded to the left content area. Native motion animation is still pending. Explicit image-composition and native-control regression checks run before the Windows build. Actual screenshots, non-overlap, keyboard navigation and 100/125/150% DPI must still be inspected.
