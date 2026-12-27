import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkPlaywrightRuntime,
  resolveBrowserLaunchOptions,
} from '../main/automation/browserService';
import { WallapopBlockedProvider } from '../main/marketplace/wallapopBlockedProvider';
import { BatchExecutionService } from '../main/services/batchExecutionService';
import { HistoryService } from '../main/services/historyService';
import { ListingService } from '../main/services/listingService';
import { LocalLogger } from '../main/services/logger';
import { PhotoService } from '../main/services/photoService';
import { WorkflowService, isControlledTestModeEnabled } from '../main/services/workflowService';
import { buildStoragePaths, ensureStorageDirs } from '../main/storage/paths';

const tempDirs: string[] = [];

// Minimal valid 1x1 PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function makeTempEnv(opts: { isPackaged?: boolean; env?: NodeJS.ProcessEnv } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-wf-unit-'));
  tempDirs.push(dir);
  const paths = buildStoragePaths(dir);
  await ensureStorageDirs(paths);
  const logger = new LocalLogger(paths.logFile);
  const photoService = new PhotoService(paths.photosDir);
  const listingService = new ListingService(paths.listingsFile, photoService, logger);
  const historyService = new HistoryService(paths.historyFile, logger);
  const openedUrls: string[] = [];

  const service = new WorkflowService({
    isPackaged: opts.isPackaged ?? true,
    paths,
    wallapopProvider: new WallapopBlockedProvider(),
    batchExecutionService: new BatchExecutionService(),
    listingService,
    photoService,
    historyService,
    logger,
    openExternalUrl: async (url) => {
      openedUrls.push(url);
    },
    env: opts.env ?? {},
  });

  await service.initialize();
  return { dir, paths, logger, photoService, listingService, historyService, service, openedUrls };
}

afterEach(async () => {
  delete process.env.SELLNOWW_BROWSER_PATH;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('WorkflowService dev/prod isolation', () => {
  it('always disables controlled test mode when app is packaged', () => {
    expect(
      isControlledTestModeEnabled({
        isPackaged: true,
        env: { SELLNOWW_ENABLE_CONTROLLED_TEST: '1' },
      }),
    ).toBe(false);
    expect(
      isControlledTestModeEnabled({
        isPackaged: false,
        env: { SELLNOWW_ENABLE_CONTROLLED_TEST: '0' },
      }),
    ).toBe(false);
    expect(
      isControlledTestModeEnabled({
        isPackaged: false,
        env: { SELLNOWW_ENABLE_CONTROLLED_TEST: '1' },
      }),
    ).toBe(true);
  });

  it('keeps real automated provider fail-closed and uses honest browser-assisted connection', async () => {
    const { service, openedUrls } = await makeTempEnv({
      isPackaged: true,
      env: {
        SELLNOWW_ENABLE_CONTROLLED_TEST: '1',
        SELLNOWW_TEST_FIXTURE_URL: 'http://127.0.0.1:9999',
      },
    });

    expect(service.isTestMode()).toBe(false);
    const providerStatus = await service.checkRealProviderStatus();
    expect(providerStatus.ok).toBe(true);
    if (providerStatus.ok) {
      expect(providerStatus.data.authorized).toBe(false);
      expect(providerStatus.data.connected).toBe(false);
    }

    // Cannot start batch before user opens browser and confirms readiness
    await expect(service.startBatch()).rejects.toThrow(/UNAUTHORIZED/);

    const afterOpen = await service.connect();
    expect(openedUrls).toEqual(['https://es.wallapop.com/']);
    expect(afterOpen.state).toBe('browser_opened');
    expect(afterOpen.connection.verificationKind).toBe('awaiting_user_confirmation');
    expect(afterOpen.connection.connected).toBe(false);
    expect(afterOpen.connection.authorized).toBe(false);

    const afterConfirm = await service.confirmBrowserReady();
    expect(afterConfirm.state).toBe('ready');
    expect(afterConfirm.connection.verificationKind).toBe('user_confirmed');
    expect(afterConfirm.connection.authorized).toBe(false);
    // No selected listings yet -> cannot execute
    expect(afterConfirm.canExecute).toBe(false);

    const afterDisconnect = await service.disconnect();
    expect(afterDisconnect.state).toBe('disconnected');
    expect(afterDisconnect.connection.verificationKind).toBe('none');
  });

  it('validates SHA-256 photos, runs sequential 2-step assisted batch, and records honest history', async () => {
    const { dir, photoService, listingService, historyService, service } = await makeTempEnv({
      isPackaged: true,
    });

    const imgFile = path.join(dir, 'sample.png');
    await fs.writeFile(imgFile, TINY_PNG);

    const good = await listingService.create({
      title: 'Teclado mecánico',
      description: 'ISO español',
      priceMinor: 5000,
      category: 'Informática',
      condition: 'como_nuevo',
      selected: true,
    });
    await listingService.addPhotosFromPaths(good.id, [imgFile]);

    const corrupted = await listingService.create({
      title: 'Ratón dañado',
      description: 'Foto corrupta',
      priceMinor: 1500,
      category: 'Informática',
      condition: 'buen_estado',
      selected: true,
    });
    const corRes = await listingService.addPhotosFromPaths(corrupted.id, [imgFile]);
    // Corrupt the managed copy on disk
    const managedPath = path.join(photoService.getPhotosDir(), corRes.listing.photos[0].relativePath);
    await fs.writeFile(managedPath, Buffer.from('corrupted-bytes'));

    await service.connect();
    const ready = await service.confirmBrowserReady();
    expect(ready.canExecute).toBe(true);
    expect(ready.selectedListingsCount).toBe(2);

    const started = await service.startBatch();
    expect(started.state).toBe('assisted_executing');
    expect(started.assistedBatch?.failedCount).toBe(1); // corrupted rejected immediately!
    expect(started.assistedBatch?.pendingCount).toBe(1);
    expect(started.assistedBatch?.currentItem?.snapshot.title).toBe('Teclado mecánico');
    expect(started.assistedBatch?.currentItem?.step).toBe('publish');

    const step2 = await service.advanceAssistedStep(started.assistedBatch!.currentItem!.itemId);
    expect(step2.assistedBatch?.currentItem?.step).toBe('remove_original');

    const finished = await service.resolveAssistedItem({
      itemId: step2.assistedBatch!.currentItem!.itemId,
      outcome: 'completed',
    });
    expect(finished.state).toBe('completed_with_errors');
    expect(finished.result?.mode).toBe('assisted');
    expect(finished.result?.completedListings).toBe(1);
    expect(finished.result?.failedListings).toBe(1);
    expect(finished.result?.issues[0].listingTitle).toBe('Ratón dañado');
    expect(finished.result?.issues[0].reason).toContain('SHA-256');

    const history = await historyService.list();
    expect(history[0].summary).toContain('sin verificación automática');
  });

  it('persists active assisted batch across restart and supports resume and cancel', async () => {
    const { paths, logger, photoService, listingService, historyService, service } =
      await makeTempEnv({ isPackaged: true });

    await listingService.create({
      title: 'Anuncio Uno',
      description: 'Desc 1',
      priceMinor: 2000,
      category: 'Hogar',
      condition: 'nuevo',
      selected: true,
    });
    await listingService.create({
      title: 'Anuncio Dos',
      description: 'Desc 2',
      priceMinor: 3000,
      category: 'Hogar',
      condition: 'buen_estado',
      selected: true,
    });

    await service.connect();
    await service.confirmBrowserReady();
    const started = await service.startBatch();
    await service.resolveAssistedItem({
      itemId: started.assistedBatch!.currentItem!.itemId,
      outcome: 'completed',
    });

    // Simulate restart by creating a new WorkflowService on the same storage paths
    const restarted = new WorkflowService({
      isPackaged: true,
      paths,
      wallapopProvider: new WallapopBlockedProvider(),
      batchExecutionService: new BatchExecutionService(),
      listingService,
      photoService,
      historyService,
      logger,
      openExternalUrl: async () => undefined,
    });
    const initSnap = await restarted.initialize();
    expect(initSnap.interruptedAssistedBatch?.completedCount).toBe(1);
    expect(initSnap.interruptedAssistedBatch?.remainingCount).toBe(1);

    const resumed = await restarted.resumeAssistedBatch();
    expect(resumed.state).toBe('assisted_executing');
    expect(resumed.assistedBatch?.pendingCount).toBe(1);

    const cancelled = await restarted.cancelBatch();
    expect(cancelled.state).toBe('cancelled');
    expect(cancelled.result?.completedListings).toBe(1);
    expect(cancelled.result?.cancelledOrUnprocessed).toBe(1);
  });

  it('surfaces interrupted recovery count on startup', async () => {
    const { paths, listingService, photoService, historyService, logger } = await makeTempEnv({
      isPackaged: false,
    });
    const service = new WorkflowService({
      isPackaged: false,
      paths,
      wallapopProvider: new WallapopBlockedProvider(),
      batchExecutionService: new BatchExecutionService(),
      listingService,
      photoService,
      historyService,
      logger,
      interruptedRecoveryCount: 2,
      env: {},
    });

    const snap = service.getSnapshot();
    expect(snap.interruptedRecoveryCount).toBe(2);
    expect(snap.recoveryNoticeText).toContain('2');
  });
});

describe('Browser runtime detection & missing browser handling', () => {
  it('throws BROWSER_NOT_FOUND when SELLNOWW_BROWSER_PATH points to a missing binary', () => {
    process.env.SELLNOWW_BROWSER_PATH = '/nonexistent/sellnoww-missing-browser';
    expect(() => resolveBrowserLaunchOptions()).toThrow(/BROWSER_NOT_FOUND/);
    expect(checkPlaywrightRuntime()).toEqual({
      available: false,
      strategy: 'missing_browser',
    });
  });

  it('reports Playwright runtime available when no invalid override is set', () => {
    delete process.env.SELLNOWW_BROWSER_PATH;
    const status = checkPlaywrightRuntime();
    expect(status.available).toBe(true);
    expect(status.strategy.length).toBeGreaterThan(0);
  });
});
