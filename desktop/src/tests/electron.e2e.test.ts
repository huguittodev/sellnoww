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

async function launchSellnoww(
  extraEnv: Record<string, string | undefined> = {},
  existingUserDataDir?: string,
) {
  const userDataDir = existingUserDataDir ?? (await makeTempDir('sellnoww-e2e-'));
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

describe('Sellnoww Desktop Phase 1.7.1 — Assisted & Controlled E2E', () => {
  it('1. Browser-assisted mode startup, honest copy, connect/confirm/disconnect, prep sheet & 2-listing sequential workflow', async () => {
    const { electronApp, page, pageErrors, consoleErrors } = await launchSellnoww({
      SELLNOWW_ENABLE_CONTROLLED_TEST: undefined,
      SELLNOWW_TEST_FIXTURE_URL: undefined,
      SELLNOWW_TEST_SKIP_EXTERNAL_OPEN: '1',
    });

    try {
      expect(await page.textContent('[data-testid="app-version"]')).toBe('v0.1.2');
      expect(await page.textContent('h1')).toContain('Republica tus anuncios');
      expect(await page.textContent('body')).toContain(
        'Republicación asistida paso a paso desde tu navegador.',
      );
      expect(await page.locator('nav').count()).toBe(0);

      // Minimal safe preload API (zero raw Playwright/automation controls)
      const exposedKeys = await page.evaluate(() => Object.keys(window.sellnoww).sort());
      expect(exposedKeys).toEqual(['backup', 'clipboard', 'listings', 'shell', 'system', 'workflow']);

      const health = await page.evaluate(() => window.sellnoww.system.health());
      expect(health.ok).toBe(true);
      expect(health.storageReady).toBe(true);
      expect(health.playwrightReady).toBe(true);
      expect(health.appVersion).toBe('0.1.2');

      // Cannot start assisted batch before confirming browser readiness
      const unauthErr = await page.evaluate(async () => {
        try {
          await window.sellnoww.workflow.startBatch();
          return 'unexpected_ok';
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      });
      expect(unauthErr).toContain('UNAUTHORIZED');

      // Prepare 2 local listings via focused prep sheet
      await page.click('[data-testid="open-prep-btn"]');
      await page.waitForSelector('[data-testid="listing-prep-sheet"]');

      await page.click('[data-testid="prep-new-btn"]');
      await page.fill('[data-testid="prep-title-input"]', 'Lámpara Vintage');
      await page.fill('[data-testid="prep-description-input"]', 'Buen estado, bombilla LED');
      await page.fill('[data-testid="prep-price-input"]', '25,50');
      await page.fill('[data-testid="prep-category-input"]', 'Hogar');
      await page.click('[data-testid="prep-save-btn"]');
      await page.waitForSelector('[data-testid="listing-prep-sheet"]');

      await page.click('[data-testid="prep-new-btn"]');
      await page.fill('[data-testid="prep-title-input"]', 'Silla de Escritorio');
      await page.fill('[data-testid="prep-description-input"]', 'Ergonómica y regulable');
      await page.fill('[data-testid="prep-price-input"]', '45,00');
      await page.fill('[data-testid="prep-category-input"]', 'Muebles');
      await page.click('[data-testid="prep-save-btn"]');
      await page.waitForSelector('[data-testid="listing-prep-sheet"]');

      await page.click('[data-testid="prep-done-btn"]');
      await page.waitForSelector('[data-testid="prepared-counts"]');
      expect(await page.textContent('[data-testid="prepared-counts"]')).toContain('2 de 2');

      // Browser-assisted connection flow
      await page.click('[data-testid="connect-btn"]');
      await page.waitForSelector('[data-workflow-state="browser_opened"]');
      expect(await page.textContent('[data-testid="connection-status-label"]')).toContain(
        'Esperando confirmación',
      );
      expect(await page.isDisabled('[data-testid="republish-btn"]')).toBe(true);

      await page.click('[data-testid="confirm-browser-ready-btn"]');
      await page.waitForSelector('[data-workflow-state="ready"]');
      expect(await page.textContent('[data-testid="connection-status-label"]')).toContain(
        'confirmado por ti',
      );
      expect(await page.isVisible('[data-testid="disconnect-btn"]')).toBe(true);
      expect(await page.isDisabled('[data-testid="republish-btn"]')).toBe(false);

      // Run assisted sequential workflow
      await page.click('[data-testid="republish-btn"]');
      await page.waitForSelector('[data-testid="assisted-execution-view"]');

      // Test clipboard buttons
      await page.click('[data-testid="copy-title-btn"]');
      await page.click('[data-testid="copy-price-btn"]');
      await page.click('[data-testid="copy-description-btn"]');

      // Listing 1: 2-step completion (publish -> remove_original -> completed)
      await page.click('[data-testid="assisted-published-btn"]');
      await page.waitForSelector('[data-testid="assisted-complete-btn"]');
      await page.click('[data-testid="assisted-complete-btn"]');

      // Listing 2: mark as manual review
      await page.waitForSelector('[data-testid="assisted-review-btn"]');
      await page.click('[data-testid="assisted-review-btn"]');

      await page.waitForSelector('[data-testid="result-view"]');
      expect(await page.getAttribute('[data-testid="result-view"]', 'data-outcome')).toBe(
        'manual_review_required',
      );
      expect(await page.textContent('[data-testid="metric-completed"]')).toBe('1');
      expect(await page.textContent('[data-testid="metric-manual-review"]')).toBe('1');
      expect(await page.isVisible('[data-testid="result-issues-list"]')).toBe(true);

      // Reset & disconnect
      await page.click('[data-testid="reset-btn"]');
      await page.waitForSelector('[data-testid="disconnect-btn"]');
      await page.click('[data-testid="disconnect-btn"]');
      await page.waitForSelector('[data-workflow-state="disconnected"]');

      // Min window size (480x580) has no horizontal overflow
      await electronApp.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setSize(480, 580);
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

  it('2. Assisted batch persists across restart and can be resumed and cancelled', async () => {
    const first = await launchSellnoww({
      SELLNOWW_ENABLE_CONTROLLED_TEST: undefined,
      SELLNOWW_TEST_SKIP_EXTERNAL_OPEN: '1',
    });
    const sharedDir = first.userDataDir;

    try {
      await first.page.evaluate(async () => {
        await window.sellnoww.listings.create({
          title: 'Item Persist 1',
          description: 'D1',
          priceMinor: 1000,
          category: 'Cat',
          condition: 'nuevo',
          selected: true,
        });
        await window.sellnoww.listings.create({
          title: 'Item Persist 2',
          description: 'D2',
          priceMinor: 2000,
          category: 'Cat',
          condition: 'buen_estado',
          selected: true,
        });
      });
      await first.page.click('[data-testid="connect-btn"]');
      await first.page.waitForSelector('[data-workflow-state="browser_opened"]');
      await first.page.click('[data-testid="confirm-browser-ready-btn"]');
      await first.page.waitForSelector('[data-workflow-state="ready"]');
      await first.page.click('[data-testid="republish-btn"]');
      await first.page.waitForSelector('[data-testid="assisted-execution-view"]');
    } finally {
      await closeApp(first.electronApp);
    }

    const second = await launchSellnoww(
      {
        SELLNOWW_ENABLE_CONTROLLED_TEST: undefined,
        SELLNOWW_TEST_SKIP_EXTERNAL_OPEN: '1',
      },
      sharedDir,
    );
    try {
      await second.page.waitForSelector('[data-testid="interrupted-assisted-banner"]');
      await second.page.click('[data-testid="resume-assisted-btn"]');
      await second.page.waitForSelector('[data-testid="assisted-execution-view"]');
      await second.page.click('[data-testid="cancel-btn"]');
      await second.page.waitForSelector('[data-testid="result-view"]');
      expect(await second.page.getAttribute('[data-testid="result-view"]', 'data-outcome')).toBe(
        'cancelled',
      );
      expect(await second.page.textContent('[data-testid="metric-unprocessed"]')).toBe('2');
      await expectNoRendererErrors(second.pageErrors, second.consoleErrors);
    } finally {
      await closeApp(second.electronApp);
    }
  });

  it('3. Controlled test mode: full 5-listing real Chromium batch execution', async () => {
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

  it('4. Controlled test mode: manual review summary on ambiguous publish response', async () => {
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
      expect(fixture.getDeletedIds().length).toBe(0);
      await expectNoRendererErrors(pageErrors, consoleErrors);
    } finally {
      await closeApp(electronApp);
    }
  });

  it('5. Controlled test mode: safe cancellation mid-execution and concurrent/connection-change locks', async () => {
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
      await expectNoRendererErrors(pageErrors, consoleErrors);
    } finally {
      await closeApp(electronApp);
    }
  });

  it('6. Startup recovery surfaces interrupted engine run notice and missing browser error cleanly', async () => {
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

    const { electronApp, page } = await launchSellnoww(
      {
        SELLNOWW_ENABLE_CONTROLLED_TEST: '1',
        SELLNOWW_TEST_FIXTURE_URL: url,
        SELLNOWW_BROWSER_PATH: '/nonexistent/sellnoww-missing-browser',
      },
      userDataDir,
    );

    try {
      const p: Page = page;
      await p.waitForSelector('[data-testid="recovery-notice"]');
      expect(await p.textContent('[data-testid="recovery-notice"]')).toContain('1 ejecución');

      await p.click('[data-testid="connect-btn"]');
      await p.waitForSelector('[data-testid="workflow-error"]');
      expect(await p.textContent('[data-testid="workflow-error"]')).toContain(
        'No se encontró el navegador',
      );
    } finally {
      await closeApp(electronApp);
    }
  });
});
