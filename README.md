# Pestle v1 — Phone SQL Workbench

Offline SQLite workbench for Android with **SQLCipher AES-256 encryption**, **Dry Run + Undo**, **Time Machine encrypted snapshots**, **Explore data grid with color-coded filter chips**, **ZArchiver-style SAF file manager**, and **full Import/Export** (SQL, CSV, JSON, encrypted `.db`, and decrypted `.db`).

## What's Included (Phases 0–2)
- **Shelf**: Encrypted database jars with size, modified time, biometric badge, search, rename, password change (`PRAGMA rekey`), backup, export decrypted `.db`, delete, and import (encrypted `.db` or plaintext SQLite `.db` auto-encrypted via `sqlcipher_export`).
- **Workspace**: Multi-tab SQL editor, live syntax highlighting, line numbers, schema-aware autocomplete, SQL formatter, Undo/Redo, Smart Keys bar (symbols + live table/column chips), Dry Run preview banner (`Keep` / `Undo`), Time Machine encrypted snapshots, and draggable Results drawer with tap-to-inspect cells and export (CSV / JSON / SQL `INSERT` / Markdown).
- **Explore**: Data grid modeled after modern SQL GUIs — inline search, live row count, auto color-coded filter chips for categorical columns, custom filter builder, row checkboxes for bulk delete/export, slide-up Row Inspector/Editor (wired through Dry Run), Quick Table Creator, Column visibility manager, and Structure & Foreign Keys inspector.
- **Files**: PPSSPP-style SAF folder setup + ZArchiver-style browser for `.sql`, `.csv`, `.json`, and `.db` files (open `.sql` into editor tabs, save tabs back to `.sql`, import `.csv`/`.json`/`.sql` directly into the open DB, create folders, rename, delete).
- **Settings & Plugins**: Working back navigation (returns to your active DB), 5 themes (*Ink*, *Obsidian*, *Paper*, *Nord*, *Amber*), font size slider with live preview, per-jar fingerprint toggle (Android Keystore + `BiometricPrompt`), and Plugins screen stub ready for Phase 3.

## Build APK via GitHub Actions
1. Push the contents of `pestle/` to your GitHub repo.
2. Open the **Actions** tab and run **Build Pestle Debug APK** (or push to `main`).
3. Download `pestle-debug-apk` from the workflow artifacts and install on your phone.

## Browser Preview (No APK Required)
To preview the full UI/UX in any browser before building the APK:
```bash
npm run preview
# Open http://localhost:8080
```
Pestle automatically runs in an in-browser Demo Engine mode when `window.Capacitor.Plugins.Pestle` is not present.
