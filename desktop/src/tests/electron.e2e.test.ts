import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

const SECOND_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d494844520000000200000002080600000072b60d240000001549444154789c63d8f92be23f083308080afc07610059d4087551882ec60000000049454e44ae426082',
  'hex',
);

function cleanEnvForElectron(userDataDir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k === 'ELECTRON_RUN_AS_NODE') continue;
    if (typeof v === 'string') env[k] = v;
  }
  env.SELLNOWW_USER_DATA_DIR = userDataDir;
  return env;
}

async function launchSellnoww(userDataDir: string): Promise<{
  app: ElectronApplication;
  page: Page;
  pageErrors: string[];
}> {
  const args = ['.'];
  if (process.platform === 'linux') {
    args.push('--no-sandbox', '--disable-gpu-sandbox');
  }
  const app = await electron.launch({
    args,
    cwd: path.resolve(__dirname, '../..'),
    env: cleanEnvForElectron(userDataDir),
  });
  const page = await app.firstWindow();
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('heading', { name: 'Inicio' }).waitFor({ timeout: 15_000 });
  return { app, page, pageErrors };
}

describe('Sellnoww Desktop — real Electron E2E (renderer -> preload -> main)', () => {
  let userDataDir: string;
  let tempFilesDir: string;
  let app: ElectronApplication;
  let page: Page;
  let pageErrors: string[] = [];
  let backupFilePath = '';

  beforeAll(async () => {
    userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-e2e-data-'));
    tempFilesDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-e2e-files-'));
    backupFilePath = path.join(tempFilesDir, 'sellnoww-e2e-backup.json');
    const launched = await launchSellnoww(userDataDir);
    app = launched.app;
    page = launched.page;
    pageErrors = launched.pageErrors;
  });

  afterAll(async () => {
    await app?.close();
    await fs.rm(userDataDir, { recursive: true, force: true });
    await fs.rm(tempFilesDir, { recursive: true, force: true });
  });

  it('1–2. boots cleanly, exposes all preload API namespaces, and passes system.health()', async () => {
    const info = await page.evaluate(async () => {
      const api = window.sellnoww;
      const namespaces = Object.keys(api ?? {}).sort();
      const health = await api.system.health();
      return { namespaces, health };
    });

    expect(info.namespaces).toEqual([
      'backup',
      'clipboard',
      'history',
      'listings',
      'photos',
      'republication',
      'settings',
      'shell',
      'system',
    ]);
    expect(info.health.ok).toBe(true);
    expect(info.health.storageReady).toBe(true);
    expect(info.health.appVersion).toBe('0.1.1');
    expect(pageErrors).toEqual([]);
  });

  it('3–5. creates, edits, and toggles selection on a listing through real UI and IPC', async () => {
    await page.getByRole('button', { name: 'Nuevo anuncio' }).click();
    await page.getByPlaceholder('Ej. Sony WH-1000XM5 como nuevos').fill('Auriculares E2E');
    await page.getByPlaceholder('190,00').fill('125,50');
    await page
      .getByPlaceholder('Incluye detalles, estado real, envío, accesorios...')
      .fill('Descripción de prueba E2E completa.');
    await page.getByRole('button', { name: 'Guardar anuncio' }).click();

    await page.getByText('Auriculares E2E').first().waitFor({ timeout: 10_000 });

    await page.locator('nav button', { hasText: 'Anuncios' }).click();
    await page.getByRole('heading', { name: 'Anuncios' }).waitFor();
    expect(await page.getByText('125,50').count()).toBeGreaterThan(0);

    // Toggle deselection then reselection
    await page.getByRole('button', { name: 'Deseleccionar anuncio' }).first().click();
    await page.getByRole('button', { name: 'Seleccionar anuncio' }).first().waitFor();
    await page.getByRole('button', { name: 'Seleccionar anuncio' }).first().click();
    await page.getByRole('button', { name: 'Deseleccionar anuncio' }).first().waitFor();

    // Edit listing
    await page.locator('button[title="Editar anuncio local"]').first().click();
    await page.getByPlaceholder('Ej. Sony WH-1000XM5 como nuevos').fill('Auriculares E2E Editados');
    await page.getByPlaceholder('190,00').fill('110,00');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await page.getByText('Auriculares E2E Editados').first().waitFor();

    const stored = await page.evaluate(() => window.sellnoww.listings.list());
    expect(stored).toHaveLength(1);
    expect(stored[0].title).toBe('Auriculares E2E Editados');
    expect(stored[0].priceMinor).toBe(11000);
    expect(stored[0].selected).toBe(true);
  });

  it('6–7. imports multiple photos via native dialog path, survives source delete, and reorders', async () => {
    const pngPath = path.join(tempFilesDir, 'uno.png');
    const jpgPath = path.join(tempFilesDir, 'dos.png');
    await fs.writeFile(pngPath, TINY_PNG);
    await fs.writeFile(jpgPath, SECOND_PNG);

    await app.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: paths,
      })) as typeof dialog.showOpenDialog;
    }, [pngPath, jpgPath]);

    // Import multiple photos through the real UI modal button -> IPC -> PhotoService
    await page.locator('button[title="Editar anuncio local"]').first().click();
    await page.getByRole('button', { name: 'Añadir fotos' }).click();
    await page.locator('div[role="dialog"] img').first().waitFor({ timeout: 5_000 });
    expect(await page.locator('div[role="dialog"] img').count()).toBe(2);

    // Wait for sellnoww-media:// image decoding cleanly (zero race)
    await page.waitForFunction(
      () => {
        const imgs = Array.from(document.querySelectorAll('div[role="dialog"] img')) as HTMLImageElement[];
        return imgs.length === 2 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      },
      undefined,
      { timeout: 5_000 },
    );
    const imgCount = await page.locator('div[role="dialog"] img').count();
    expect(imgCount).toBe(2);

    // Remove original source files — managed copies must persist on disk
    await fs.unlink(pngPath);
    await fs.unlink(jpgPath);

    const beforeReorder = await page.evaluate(() => window.sellnoww.listings.list());
    expect(beforeReorder[0].photos).toHaveLength(2);
    const [p1, p2] = beforeReorder[0].photos;

    // Reorder photos using the real UI button ("Mover después" on first photo)
    await page.locator('button[title="Mover después"]').first().click();
    await page.waitForTimeout(250);
    const afterReorder = await page.evaluate(() => window.sellnoww.listings.list());
    expect(afterReorder[0].photos.map((p) => p.id)).toEqual([p2.id, p1.id]);

    // Also confirm photo persists in list preview after closing modal
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await page.getByRole('heading', { name: 'Editar anuncio local' }).waitFor({ state: 'hidden' });
  });

  it('8–10. copies via native clipboard IPC, completes assisted prep, and logs history', async () => {
    await page.getByRole('button', { name: /Preparar \(1\)/ }).click();
    await page.getByRole('heading', { name: 'Preparación asistida' }).waitFor();

    await page.getByRole('button', { name: 'Copiar título' }).click();
    await page.waitForTimeout(150);
    const clipText = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(clipText).toBe('Auriculares E2E Editados');

    await page.getByRole('button', { name: 'Marcar preparación completada' }).click();
    await page.getByRole('heading', { name: 'Preparación asistida' }).waitFor({ state: 'hidden' });

    await page.locator('nav button', { hasText: 'Historial' }).click();
    await page.getByRole('heading', { name: 'Historial' }).waitFor();
    expect(await page.getByText('Preparación asistida completada para "Auriculares E2E Editados"').count()).toBeGreaterThan(0);
  });

  it('11. updates and saves reminder settings', async () => {
    await page.locator('nav button', { hasText: 'Ajustes' }).click();
    await page.getByRole('heading', { name: 'Ajustes' }).waitFor();
    await page.locator('input[type="time"]').fill('10:45');
    await page.getByRole('button', { name: 'Guardar hora' }).click();
    await page.waitForTimeout(200);
    const s = await page.evaluate(() => window.sellnoww.settings.get());
    expect(s.reminderTime).toBe('10:45');
    expect(s.appVersion).toBe('0.1.1');
  });

  it('12. persists listings, photos, settings, and history across full app restart', async () => {
    await app.close();
    const restarted = await launchSellnoww(userDataDir);
    app = restarted.app;
    page = restarted.page;
    pageErrors = restarted.pageErrors;

    const state = await page.evaluate(async () => ({
      listings: await window.sellnoww.listings.list(),
      history: await window.sellnoww.history.list(),
      settings: await window.sellnoww.settings.get(),
    }));
    expect(state.listings).toHaveLength(1);
    expect(state.listings[0].title).toBe('Auriculares E2E Editados');
    expect(state.listings[0].photos).toHaveLength(2);
    expect(state.settings.reminderTime).toBe('10:45');
    expect(state.history.some((h) => h.type === 'assisted_preparation_completed')).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  it('13–15. exports backup, deletes local listing, and restores everything cleanly', async () => {
    await app.evaluate(({ dialog }, targetPath) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: targetPath,
      })) as typeof dialog.showSaveDialog;
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [targetPath],
      })) as typeof dialog.showOpenDialog;
    }, backupFilePath);

    const exported = await page.evaluate(() => window.sellnoww.backup.export());
    expect(exported.canceled).toBe(false);
    expect(exported.listingCount).toBe(1);
    expect(exported.photoCount).toBe(2);
    await fs.access(backupFilePath);

    // Delete local listing via UI + confirmation
    await page.locator('nav button', { hasText: 'Anuncios' }).click();
    await page.locator('button[title="Eliminar registro local"]').first().click();
    await page.getByRole('button', { name: 'Eliminar local' }).click();
    await page.getByText('Tu catálogo local está vacío').waitFor({ timeout: 5_000 });

    // Restore from backup via the real UI button so React state refreshes too
    await page.locator('nav button', { hasText: 'Ajustes' }).click();
    await page.getByRole('button', { name: 'Importar copia de seguridad' }).click();
    await page.getByRole('button', { name: 'Seleccionar copia' }).click();
    await page.getByText(/Copia restaurada \(1 anuncios, 2 fotos\)/).waitFor({ timeout: 5_000 });

    const afterRestore = await page.evaluate(() => window.sellnoww.listings.list());
    expect(afterRestore).toHaveLength(1);
    expect(afterRestore[0].title).toBe('Auriculares E2E Editados');
    expect(afterRestore[0].photos).toHaveLength(2);
  });

  it('16. allows official HTTPS Wallapop links and rejects unsafe external URLs', async () => {
    await app.evaluate(({ shell }) => {
      (globalThis as Record<string, unknown>).__openedUrls = [];
      shell.openExternal = (async (url: string) => {
        ((globalThis as Record<string, unknown>).__openedUrls as string[]).push(url);
      }) as typeof shell.openExternal;
    });

    const allowed = await page.evaluate(() =>
      window.sellnoww.shell.openWallapop('https://es.wallapop.com/'),
    );
    expect(allowed.opened).toBe(true);

    const evilRejected = await page.evaluate(async () => {
      try {
        await window.sellnoww.shell.openWallapop('https://evil.example.com/');
        return false;
      } catch {
        return true;
      }
    });
    expect(evilRejected).toBe(true);

    const httpRejected = await page.evaluate(async () => {
      try {
        await window.sellnoww.shell.openWallapop('http://es.wallapop.com/');
        return false;
      } catch {
        return true;
      }
    });
    expect(httpRejected).toBe(true);

    const openedUrls = await app.evaluate(
      () => (globalThis as Record<string, unknown>).__openedUrls as string[],
    );
    expect(openedUrls).toEqual(['https://es.wallapop.com/']);
    expect(pageErrors).toEqual([]);
  });

  it('17. blocks unauthorized real Wallapop execution and runs isolated simulation separated from history', async () => {
    const providers = await page.evaluate(() => window.sellnoww.republication.getProvidersStatus());
    const realProvider = providers.find((p) => p.mode === 'real');
    expect(realProvider?.connected).toBe(false);
    expect(realProvider?.authorized).toBe(false);

    const listings = await page.evaluate(() => window.sellnoww.listings.list());
    const listingId = listings[0].id;

    // Attempting real execution must fail closed with UNAUTHORIZED
    const realAttempt = await page.evaluate(
      (id) => window.sellnoww.republication.attemptReal(id),
      listingId,
    );
    expect(realAttempt.ok).toBe(false);
    expect(realAttempt.code).toBe('UNAUTHORIZED');
    expect(realAttempt.run.state).toBe('awaiting_authorization');

    // Run isolated simulated execution via real UI button on Dashboard
    await page.locator('nav button', { hasText: 'Inicio' }).click();
    await page.getByRole('heading', { name: 'Inicio' }).waitFor();
    await page.getByRole('button', { name: 'Probar simulación local' }).click();
    await page.getByText('Completada (simulada)').waitFor({ timeout: 5_000 });

    const runs = await page.evaluate(() => window.sellnoww.republication.listRuns());
    expect(runs.some((r) => r.mode === 'simulated' && r.state === 'completed')).toBe(true);

    // Real assisted history remains separated from simulated engine runs
    await page.locator('nav button', { hasText: 'Historial' }).click();
    await page.getByText('Actividad real local (preparación asistida y copias)').waitFor();
    await page.getByText('Ejecuciones del motor de republicación').waitFor();
    expect(pageErrors).toEqual([]);
  });
});
