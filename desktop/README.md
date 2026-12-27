# Sellnoww Desktop

Minimal local desktop utility (`v0.1.2`) for **browser-assisted Wallapop listing republication** on a single free Wallapop account. Preserves complete local listing snapshots and SHA-256 verified photographs so sellers can republish step by step without cloud infrastructure, external databases, or marketplace credentials.

> **Important:** Automated republication against free Wallapop accounts remains **BLOCKED** (no authorized free-account API or written browser-automation permission exists). Production builds run in **assisted mode**: Sellnoww opens the official Wallapop website in your default browser, lets you authenticate directly, helps you copy fields and access preserved photos, tracks progress across restarts, and **never** collects passwords, extracts cookies, or deletes listings automatically. Results reflect **user confirmation**, not independent marketplace verification.

## Supported Operating Systems

- **Windows 10 / 11 (x64)** — primary target (previous `v0.1.1` dashboard passed 9/9 native Windows acceptance; `v0.1.2` preview package pending native Windows acceptance).
- **Linux (x64)** — supported for development, automated unit/E2E/browser tests (`xvfb-run`), and packaged smoke checks.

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
pnpm typecheck        # TypeScript strict check (tsc --noEmit)
pnpm lint             # ESLint check
pnpm test             # Unit tests (Vitest, isolated temp directories)
pnpm test:e2e         # Real Electron E2E tests (on headless Linux: env -u ELECTRON_RUN_AS_NODE xvfb-run -a pnpm test:e2e)
pnpm test:automation  # Real Chromium browser automation tests against loopback 127.0.0.1 fixture
pnpm build            # Production Vite builds (renderer, main, preload)
```

## Packaging

- `playwright-core` (`1.66.1`) is bundled inside `app.asar` via Electron Forge `hooks.packageAfterCopy` for future authorized browser workflows and controlled tests.
- On Windows, browser discovery prefers preinstalled Microsoft Edge (`msedge`) or Google Chrome (`chrome`).

```bash
# Package current platform (e.g. out/Sellnoww-linux-x64/)
pnpm package

# Portable Windows x64 ZIP (out/make/zip/win32/x64/Sellnoww-win32-x64-0.1.2.zip)
pnpm exec electron-forge make --platform=win32 --arch=x64 --targets=@electron-forge/maker-zip

# Windows x64 Squirrel installer (Sellnoww-0.1.2-Setup.exe — run on native Windows PowerShell)
pnpm make:win
```

> **Code signing:** Packages are currently unsigned. Windows SmartScreen may show a warning on a new PC. Build outputs (`out/`, `.vite/`, `node_modules/`) are excluded from Git.

## Local Application Data

Stored strictly on the user's machine under Electron's `userData` directory (`%APPDATA%\Sellnoww\` on Windows, `~/.config/Sellnoww/` on Linux):

- `data/` — atomic versioned JSON stores (`settings.json`, `listings.json`, `history.json`, `republications.json`, `assisted-batch.json`).
- `photos/` — managed local copies of listing photographs (SHA-256 verified).
- `backups/` — default export folder for local JSON backups.
- `logs/` — sanitized local operational log (`sellnoww.log`).
