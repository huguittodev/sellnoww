import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, describe, expect, it } from 'vitest';
import { FixtureMarketplaceServer } from '../main/automation/fixtureServer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DESKTOP_ROOT = path.resolve(__dirname, '../..');
const MAIN_ENTRY = path.join(DESKTOP_ROOT, '.vite/build/main.js');

const tempDirs: string[] = [];
const activeApps: ElectronApplication[] = [];
const activeFixtures: FixtureMarketplaceServer[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function launchSellnoww(extraEnv: Record<string, string | undefined> = {}) {
  const userDataDir = await makeTempDir('sellnoww-e2e-');
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') {
      env[k] = v;
    }
  }
  env.SELLNOWW_USER_DATA_DIR = userDataDir;
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }

  const electronApp = await electron.launch({
    args: ['--no-sandbox', MAIN_ENTRY],
    cwd: DESKTOP_ROOT,
    env,
  });
  activeApps.push(electronApp);

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const page = await electronApp.firstWindow();
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  await page.waitForSelector('[data-testid="app-version"]');
  return { electronApp, page, userDataDir, pageErrors, consoleErrors };
}

async function closeApp(app: ElectronApplication) {
  await app.close().catch(() => undefined);
  const idx = activeApps.indexOf(app);
  if (idx >= 0) activeApps.splice(idx, 1);
}

async function expectNoRendererErrors(pageErrors: string[], consoleErrors: string[]) {
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
}

async function startFixture(): Promise<{ fixture: FixtureMarketplaceServer; url: string }> {
  const fixture = new FixtureMarketplaceServer();
  activeFixtures.push(fixture);
  const url = await fixture.start();
  return { fixture, url };
}

afterAll(async () => {
  while (activeApps.length > 0) {
    const app = activeApps.pop();
    if (app) await app.close().catch(() => undefined);
  }
  while (activeFixtures.length > 0) {
    const fx = activeFixtures.pop();
    if (fx) await fx.stop().catch(() => undefined);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Sellnoww Desktop Phase 1.6 — Minimal One-Click E2E', () => {
  it('1. Production-mode startup, minimal UI, honest integration_unavailable, and IPC isolation', async () => {
    const { electronApp, page, pageErrors, consoleErrors } = await launchSellnoww({
      SELLNOWW_ENABLE_CONTROLLED_TEST: undefined,
      SELLNOWW_TEST_FIXTURE_URL: undefined,
    });

    try {
      // Minimal header & headings
      expect(await page.textContent('[data-testid="app-version"]')).toBe('v0.1.1');
      expect(await page.textContent('h1')).toContain('Republica tus anuncios');
      expect(await page.textContent('body')).toContain('Todos tus anuncios en un solo clic.');

      // Compact window dimensions & no sidebar / CRUD / dev controls
      const bodyText = (await page.textContent('body')) ?? '';
      expect(bodyText).not.toContain('Simulado');
      expect(bodyText).not.toContain('Ajustes');
      expect(bodyText).not.toContain('Historial');
      expect(await page.locator('nav').count()).toBe(0);

      // Disconnected initial state; republish button disabled
      expect(await page.getAttribute('[data-testid="connection-status-card"]', 'data-workflow-state')).toBe(
        'disconnected',
      );
      expect(await page.isDisabled('[data-testid="republish-btn"]')).toBe(true);

      // Preload exposes ONLY minimal safe API surface
      const exposedKeys = await page.evaluate(() => Object.keys(window.sellnoww).sort());
      expect(exposedKeys).toEqual(['shell', 'system', 'workflow']);

      const health = await page.evaluate(() => window.sellnoww.system.health());
      expect(health.ok).toBe(true);
      expect(health.storageReady).toBe(true);
      expect(health.playwrightReady).toBe(true);
      expect(health.appVersion).toBe('0.1.1');

      // Direct main-process check: production rejects batch start with UNAUTHORIZED
      const rejectedStart = await electronApp.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        try {
          await win.webContents.executeJavaScript(`window.sellnoww.workflow.startBatch()`);
          return 'unexpected_success';
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      });
      expect(rejectedStart).toContain('UNAUTHORIZED');

      // Clicking "Iniciar sesión en Wallapop" transitions honestly to integration_unavailable
      await page.click('[data-testid="connect-btn"]');
      await page.waitForSelector('[data-workflow-state="integration_unavailable"]');
      expect(await page.textContent('[data-testid="connection-status-label"]')).toContain(
        'Integración no disponible',
      );
      expect(await page.isDisabled('[data-testid="republish-btn"]')).toBe(true);

      // Minimum supported window size (460x540) has no horizontal overflow
      await electronApp.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setSize(460, 540);
      });
      await page.waitForTimeout(150);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow).toBe(false);

      await expectNoRendererErrors(pageErrors, consoleErrors);
    } finally {
      await closeApp(electronApp);
    }
  });

  it('2. Full 5-listing real Chromium batch execution through simplified UI', async () => {
    const { fixture, url } = await startFixture();
    const { electronApp, page, pageErrors, consoleErrors } = await launchSellnoww({
      SELLNOWW_ENABLE_CONTROLLED_TEST: '1',
      SELLNOWW_TEST_FIXTURE_URL: url,
    });

    try {
      await page.click('[data-testid="connect-btn"]');
      await page.waitForSelector('[data-workflow-state="ready"]');
      expect(await page.textContent('[data-testid="connection-status-detail"]')).toContain(
        '5 anuncios disponibles',
      );
      expect(await page.isDisabled('[data-testid="republish-btn"]')).toBe(false);

      await page.click('[data-testid="republish-btn"]');
      await page.waitForSelector('[data-testid="result-view"]', { timeout: 30_000 });

      expect(await page.getAttribute('[data-testid="result-view"]', 'data-outcome')).toBe(
        'completed',
      );
      expect(await page.textContent('[data-testid="metric-completed"]')).toBe('5');
      expect(await page.textContent('[data-testid="metric-failed"]')).toBe('0');
      expect(await page.textContent('[data-testid="metric-manual-review"]')).toBe('0');
      expect(await page.textContent('[data-testid="metric-unprocessed"]')).toBe('0');
      expect(fixture.getActiveListings().length).toBe(5);
      expect(fixture.getDeletedIds().length).toBe(5);

      await page.click('[data-testid="reset-btn"]');
      await page.waitForSelector('[data-workflow-state="ready"]');
      await expectNoRendererErrors(pageErrors, consoleErrors);
    } finally {
      await closeApp(electronApp);
    }
  });

  it('3. Manual review summary when fixture returns ambiguous publish response', async () => {
    const { fixture, url } = await startFixture();
    fixture.setFaults({ ambiguousPublish: true });
    const { electronApp, page, pageErrors, consoleErrors } = await launchSellnoww({
      SELLNOWW_ENABLE_CONTROLLED_TEST: '1',
      SELLNOWW_TEST_FIXTURE_URL: url,
    });

    try {
      await page.click('[data-testid="connect-btn"]');
      await page.waitForSelector('[data-workflow-state="ready"]');
      await page.click('[data-testid="republish-btn"]');
      await page.waitForSelector('[data-testid="result-view"]', { timeout: 30_000 });

      expect(await page.getAttribute('[data-testid="result-view"]', 'data-outcome')).toBe(
        'manual_review_required',
      );
      expect(Number(await page.textContent('[data-testid="metric-manual-review"]'))).toBe(5);
      expect(await page.textContent('[data-testid="metric-completed"]')).toBe('0');
      // Original listings must remain intact on ambiguous publish!
      expect(fixture.getDeletedIds().length).toBe(0);
      await expectNoRendererErrors(pageErrors, consoleErrors);
    } finally {
      await closeApp(electronApp);
    }
  });

  it('4. Safe cancellation mid-execution and concurrent/connection-change locks', async () => {
    const { url } = await startFixture();
    const { electronApp, page, pageErrors, consoleErrors } = await launchSellnoww({
      SELLNOWW_ENABLE_CONTROLLED_TEST: '1',
      SELLNOWW_TEST_FIXTURE_URL: url,
      SELLNOWW_TEST_ITEM_DELAY_MS: '500',
    });

    try {
      await page.click('[data-testid="connect-btn"]');
      await page.waitForSelector('[data-workflow-state="ready"]');

      await page.click('[data-testid="republish-btn"]');
      await page.waitForSelector('[data-testid="execution-view"]');

      // Concurrent execution & connection changes are rejected while executing
      const concurrentErr = await page.evaluate(async () => {
        try {
          await window.sellnoww.workflow.startBatch();
          return 'ok';
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      });
      expect(concurrentErr).toContain('CONCURRENT_BATCH_EXECUTION');

      const connBlockedErr = await page.evaluate(async () => {
        try {
          await window.sellnoww.workflow.connect();
          return 'ok';
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      });
      expect(connBlockedErr).toContain('CONNECTION_CHANGE_BLOCKED_WHILE_EXECUTING');

      await page.click('[data-testid="cancel-btn"]');
      await page.waitForSelector('[data-testid="result-view"]', { timeout: 20_000 });
      expect(await page.getAttribute('[data-testid="result-view"]', 'data-outcome')).toBe(
        'cancelled',
      );
      expect(await page.textContent('[data-testid="result-title"]')).toContain('cancelada');
      await expectNoRendererErrors(pageErrors, consoleErrors);
    } finally {
      await closeApp(electronApp);
    }
  });

  it('5. Startup recovery surfaces interrupted run notice after relaunch', async () => {
    const { url } = await startFixture();
    const userDataDir = await makeTempDir('sellnoww-e2e-recover-');
    const dataDir = path.join(userDataDir, 'data');
    await fs.mkdir(dataDir, { recursive: true });
    const now = new Date().toISOString();
    await fs.writeFile(
      path.join(dataDir, 'republications.json'),
      JSON.stringify({
        schemaVersion: 1,
        runs: [
          {
            id: 'run_interrupted_1',
            providerId: 'browser-fixture-local',
            mode: 'simulated',
            isSimulated: true,
            listingId: 'lst_seed_1',
            listingTitle: 'Anuncio interrumpido',
            idempotencyKey: 'key_seed_1',
            state: 'processing',
            stateHistory: [{ state: 'processing', timestamp: now, detail: 'seed' }],
            snapshot: null,
            newMarketplaceListingId: null,
            errorCode: null,
            errorMessage: null,
            manualReviewResolvedAt: null,
            manualReviewNote: null,
            startedAt: now,
            verifiedAt: null,
            finishedAt: null,
            updatedAt: now,
          },
        ],
        updatedAt: now,
      }),
    );

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v;
    }
    env.SELLNOWW_USER_DATA_DIR = userDataDir;
    env.SELLNOWW_ENABLE_CONTROLLED_TEST = '1';
    env.SELLNOWW_TEST_FIXTURE_URL = url;

    const electronApp = await electron.launch({
      args: ['--no-sandbox', MAIN_ENTRY],
      cwd: DESKTOP_ROOT,
      env,
    });
    activeApps.push(electronApp);

    try {
      const page: Page = await electronApp.firstWindow();
      await page.waitForSelector('[data-testid="recovery-notice"]');
      expect(await page.textContent('[data-testid="recovery-notice"]')).toContain('1 ejecución');

      const raw = await fs.readFile(path.join(dataDir, 'republications.json'), 'utf-8');
      const parsed = JSON.parse(raw) as { runs: Array<{ state: string }> };
      expect(parsed.runs[0].state).toBe('manual_review_required');
    } finally {
      await closeApp(electronApp);
    }
  });

  it('6. Missing browser error is surfaced cleanly without crashing', async () => {
    const { url } = await startFixture();
    const { electronApp, page, pageErrors, consoleErrors } = await launchSellnoww({
      SELLNOWW_ENABLE_CONTROLLED_TEST: '1',
      SELLNOWW_TEST_FIXTURE_URL: url,
      SELLNOWW_BROWSER_PATH: '/nonexistent/sellnoww-missing-browser',
    });

    try {
      await page.click('[data-testid="connect-btn"]');
      await page.waitForSelector('[data-testid="workflow-error"]');
      const errText = (await page.textContent('[data-testid="workflow-error"]')) ?? '';
      expect(errText).toContain('No se encontró el navegador');
      expect(await page.getAttribute('[data-testid="connection-status-card"]', 'data-workflow-state')).toBe(
        'disconnected',
      );
      await expectNoRendererErrors(pageErrors, consoleErrors);
    } finally {
      await closeApp(electronApp);
    }
  });
});
