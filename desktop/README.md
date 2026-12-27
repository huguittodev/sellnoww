# Sellnoww Desktop

Minimal, single-screen local desktop utility for republishing Wallapop listings in one click, with persistent internal listing snapshots, managed photographs, interruption recovery, and a Playwright-based browser automation engine.

> **Important:** Authorized integration for **free Wallapop accounts** remains **BLOCKED**. In production builds, Sellnoww Desktop keeps real marketplace login and automatic execution disabled, displays an honest `"Integración no disponible"` status, and never collects passwords, cookies, or session tokens. Full browser-driven republication is currently verified only against an isolated loopback (`127.0.0.1`) controlled test fixture.

## Supported Operating Systems

- **Windows 10 / 11 (x64)** — primary target (previous v0.1.1 dashboard foundation validated 9/9 by founder; Phase 1.6 minimal one-click interface pending native Windows acceptance).
- **Linux (x64)** — supported for development, automated unit/E2E/browser tests (`xvfb-run`), and packaged runtime validation.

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

- `playwright-core` is bundled as a runtime dependency inside the packaged app via Electron Forge's `hooks.packageAfterCopy` hook (zero external runtime npm dependencies).
- On Windows, browser discovery prefers preinstalled Microsoft Edge (`msedge`) or Google Chrome (`chrome`) to avoid shipping a bundled browser binary.

```bash
# Package current platform (e.g. out/Sellnoww-linux-x64/)
pnpm package

# Portable Windows x64 ZIP (out/make/zip/win32/x64/Sellnoww-win32-x64-0.1.1.zip)
pnpm exec electron-forge make --platform=win32 --arch=x64 --targets=@electron-forge/maker-zip

# Windows x64 Squirrel installer (Sellnoww-0.1.1-Setup.exe — run on native Windows PowerShell)
pnpm make:win
```

> **Code signing:** Packages are currently unsigned. Windows SmartScreen may show a warning on a new PC. Build outputs (`out/`, `.vite/`, `node_modules/`) are excluded from Git.

## Local Application Data

Stored strictly on the user's machine under Electron's `userData` directory (`%APPDATA%\Sellnoww\` on Windows, `~/.config/Sellnoww/` on Linux):

- `data/` — atomic versioned JSON stores (`settings.json`, `listings.json`, `history.json`, `republications.json`).
- `photos/` — managed local copies of listing photographs (SHA-256 verified).
- `backups/` — default export folder for local backups.
- `logs/` — sanitized local operational log (`sellnoww.log`).

## Current Limitations

- **Real Wallapop integration BLOCKED:** Free-account authorized API/OAuth integration is unavailable; production builds fail closed.
- **Native Windows Phase 1.6 pending:** Automated validation ran on WSL Linux; native Windows execution of the Phase 1.6 build has not yet been tested by the founder.
- **Unsigned Windows binaries:** No code-signing certificate is configured.
