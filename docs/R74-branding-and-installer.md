# R74 — Tridgi branding and installer

User requirement: display `Разработано Tridgi` / `Developed by Tridgi` consistently across the product.

Canonical links:
- Author: https://github.com/Tridgi
- Project: https://github.com/Tridgi/gost-schematic
- Voluntary support: https://boosty.to/tridgi

## Implemented in this change
- About, Help menu, README, GitHub funding configuration, NSIS/Tauri publisher and homepage metadata.
- Native external-link allowlist expanded by one fixed Boosty URL; no arbitrary URLs or new network permissions.
- Existing MIT notice and contributor rights preserved. No branding watermarks on engineering drawings or user project files.

## Remaining installer work (not implemented)
- Branded welcome, progress and finish screens, developer credit, GitHub and Boosty links (explicit click only), installer and uninstaller icon and localized text, shortcuts and Windows Apps publisher metadata.
- Optional support link must not gate installation, updates, uninstallation or any editing feature; no automatic browser launch.
- Keep existing product identifier, upgrade path, current-user installation, offline WebView2, signature rules, project preservation and tested NSIS engine. No change to production signing keys.
- Add responsive visible credit in application status/start screen if space permits; preserve keyboard focus and compact viewport layout. Include credit and links in release notes, user documentation and project website when present.
- Acceptance: source CI, Rust fixed-link tests, browser both themes and exact-link test, actual Windows installer screenshots and clean install/upgrade/uninstall/reinstall, saved project reopen/export, full existing R72 regression gates. No release or merge until actual evidence and approval.

## 1 Dec — manga artwork and first native visual candidate
- Four exact, full-resolution 650×870 WebP assets and interactive browser prototype now committed under `ui/desktop/src-tauri/installer/preview/`.
- Browser preview tested welcome → settings → back → settings (retained folder) → simulated installation → success/thumbs-up → reset; no page errors, final image natural width 650. Preview does not install software.
- Added separate opt-in NSIS overlay using pinned upstream Tauri CLI v2.12.6 template, standard install engine, localized wizard, sage paper, developer footer, actual welcome/finish images and directory/progress header images. GitHub/Boosty links on explicit click. Native layout is not yet a pixel-identical full mockup. Upstream MIT license retained.
- Native CI branch trigger enabled with all existing R72 acceptance flags. Native build, screenshots, upgrade/uninstall and all four real interactive pages are not yet verified. No official release.

## Ambient revision
- User-approved Ambient HTML promoted into versioned preview, including the original shipyard asset, right-side composition, leftward fade and phase transitions.
- Native bitmap preparation composites a cold-paper fade and subdued shipyard; asserts seam pixels exactly match #D7E0DD. Native full-page welcome/finish controls relocated to the left, right-side art behind them. Directory/progress remain MUI header-only, native animation pending.
- Fixed previous Python CI I001 import sorting. No installer logic, signing, version, product identity or update safety changes. Native compile and layout acceptance pending.

## R74.3 full-page intermediate candidate
- Separate stacked branch to avoid cancelling R74.2 in-progress native verification. Real built-in directory and instfiles controls reflow left with 40% right-side art and GDI cleanup. Four full-size precomposed scenes, separate small header image, regression tests for seam/monotonic fade/distinct artwork and native page retention. All R72 acceptance gates retained. Not yet compiled or visually accepted on Windows; animation still preview-only.

## R74.4 — actual interactive installer evidence gate
- Separate stacked QA candidate preserves the two existing Windows jobs. The exact already-tested NSIS artifact is opened interactively on the Windows runner. The gate checks welcome links, native destination edit and Browse, back/return with path retention, actual progress control, real extracted EXE and uninstaller, finish links, success exit and silent cleanup. Captures four real window screenshots and geometry/hash evidence; checks right-side art and non-overlap on intermediate pages. Failure screenshot retained where possible.
- No launch, desktop shortcut or reboot on finish, no changes to signing or install engine. Existing R72 silent/native tests still run. Verified-installer artifact publication requires the interactive flow to pass too. Human visual review is explicitly pending even after an automated pass. DPI variants, animations, repair/upgrade/cancel still outstanding.
