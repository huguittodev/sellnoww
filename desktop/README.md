# Sellnoww Desktop

Lightweight local desktop application for managing Wallapop listings, preserving original photographs, and preparing assisted manual republications without cloud infrastructure or marketplace credentials.

> **Important:** Sellnoww Desktop provides **assisted republication preparation**, **not** automatic Wallapop republication. It does not connect to free Wallapop accounts, does not collect passwords, cookies, or session tokens, and never publishes or deletes listings on Wallapop automatically.

## Supported Operating Systems

- **Windows 10 / 11 (x64)** — primary target (native acceptance validated by founder on v0.1.1).
- **Linux (x64)** — supported for development, automated E2E tests (`xvfb-run`), and smoke testing.

## Development

Prerequisites: Node.js 22+ and `pnpm` 12+ (uses `.npmrc` with `node-linker=hoisted` for Electron Forge compatibility).

```bash
cd desktop
pnpm install
node node_modules/electron/install.js   # only if the Electron binary was not fetched automatically
pnpm dev                                # start the app in development mode
```

## Validation & Build

```bash
pnpm typecheck    # TypeScript strict check (tsc --noEmit)
pnpm lint         # ESLint check
pnpm test         # Unit tests (Vitest, isolated temp directories)
pnpm test:e2e     # Real Electron E2E tests (Playwright; on headless Linux use: xvfb-run -a pnpm test:e2e)
pnpm build        # Production Vite builds (renderer, main, preload)
```

## Windows Packaging

```bash
# Unpackaged Windows x64 directory (out/Sellnoww-win32-x64/sellnoww.exe)
pnpm exec electron-forge package --platform=win32 --arch=x64

# Portable Windows x64 ZIP (out/make/zip/win32/x64/Sellnoww-win32-x64-0.1.1.zip)
pnpm exec electron-forge make --platform=win32 --arch=x64 --targets=@electron-forge/maker-zip

# Windows x64 Squirrel installer (Sellnoww-0.1.1-Setup.exe — run on native Windows PowerShell)
pnpm make:win
```

> **Note on code signing:** Packages are currently **unsigned** (no code-signing certificate configured). Windows SmartScreen may display an unrecognized-app warning when running on a new PC. Generated build outputs (`out/`, `.vite/`, `node_modules/`) are excluded from Git.

## Local Application Data

All data stays strictly on the user's machine under Electron's `userData` directory:

- **Windows:** `%APPDATA%\Sellnoww\`
- **Linux:** `~/.config/Sellnoww/`

Structure:

```text
Sellnoww/
  data/       # settings.json, listings.json, history.json (schemaVersion: 1, atomic writes)
  photos/     # managed local copies of imported listing photos (SHA-256 verified)
  backups/    # default export folder for local backups
  logs/       # local sanitized operational log (sellnoww.log)
```

## Backup & Restore

- **Export:** Open **Ajustes → Exportar copia de seguridad** to save a self-contained JSON archive containing settings, listings, history, and base64-encoded photographs with SHA-256 checksums.
- **Restore:** Open **Ajustes → Importar copia de seguridad**, confirm the prompt, and select a previously exported archive. Every photo checksum and schema field is verified before replacing existing local data.

## Current Limitations

- **No automatic Wallapop integration:** Official API automation for free Wallapop accounts remains unavailable; listings must be reviewed, deleted, and published manually in the browser.
- **In-app reminders only:** Daily reminders fire only while Sellnoww Desktop is open (no Windows Task Scheduler or background service).
- **Unsigned Windows binaries:** Squirrel `.exe` installer generation requires native Windows (`pnpm make:win`) and is unsigned.
- **Temporary branded icon:** Uses a procedural `s.` icon for v0.1.1.
