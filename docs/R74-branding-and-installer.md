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
