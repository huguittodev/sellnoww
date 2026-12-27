import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BrowserAutomationService } from '../main/automation/browserService';
import { FixtureBrowserProvider } from '../main/automation/fixtureBrowserProvider';
import { FixtureMarketplaceServer } from '../main/automation/fixtureServer';
import { BatchExecutionService } from '../main/services/batchExecutionService';
import { ListingService } from '../main/services/listingService';
import { LocalLogger } from '../main/services/logger';
import { PhotoService } from '../main/services/photoService';
import { RepublicationEngine } from '../main/services/republicationEngine';
import { buildStoragePaths, ensureStorageDirs } from '../main/storage/paths';

function isPidAlive(pid: number | null): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('Playwright Browser Automation Engine against Controlled Fixture (127.0.0.1)', () => {
  let rootDir: string;
  let fixture: FixtureMarketplaceServer;
  let baseUrl: string;
  let activeBrowsers: BrowserAutomationService[] = [];

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-auto-test-'));
    fixture = new FixtureMarketplaceServer();
    baseUrl = await fixture.start();
    activeBrowsers = [];
  });

  afterEach(async () => {
    for (const b of activeBrowsers) {
      await b.shutdown();
    }
    await fixture.stop();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  const makeStack = async () => {
    const paths = buildStoragePaths(rootDir);
    await ensureStorageDirs(paths);
    const logger = new LocalLogger(paths.logFile);
    const photoService = new PhotoService(paths.photosDir);
    const listingService = new ListingService(paths.listingsFile, photoService, logger);
    const engine = new RepublicationEngine({
      filePath: paths.republicationsFile,
      listingService,
      photoService,
      logger,
    });
    const browser = new BrowserAutomationService({ allowedOrigin: baseUrl, headless: true });
    activeBrowsers.push(browser);
    const provider = new FixtureBrowserProvider({ baseUrl, browser, photoService });
    const batch = new BatchExecutionService();
    return { paths, photoService, listingService, engine, browser, provider, batch };
  };

  it('1 & 18. launches and cleanly shuts down Chromium with zero lingering browser PID', async () => {
    const { browser } = await makeStack();
    const metrics = await browser.launch();
    expect(metrics.startupMs).toBeGreaterThanOrEqual(0);
    expect(browser.isRunning()).toBe(true);
    const pid = metrics.browserPid;

    await browser.shutdown();
    expect(browser.isRunning()).toBe(false);
    // Allow OS brief moment to reap exited child PID
    await new Promise((r) => setTimeout(r, 150));
    expect(isPidAlive(pid)).toBe(false);
  });

  it('2–4. discovers all 5 synthetic listings, retrieves full data and downloads verified photos', async () => {
    const { browser, provider, listingService } = await makeStack();
    await browser.launch();

    const conn = await provider.getConnectionStatus();
    expect(conn.ok && conn.data.connected && conn.data.authorized).toBe(true);

    const discovered = await provider.retrieveListings();
    expect(discovered.ok).toBe(true);
    if (!discovered.ok) return;
    expect(discovered.data).toHaveLength(5);

    const detail = await provider.retrieveDetailedListing(discovered.data[0].marketplaceListingId);
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    try {
      expect(detail.data.title).toBe('Auriculares inalámbricos Studio Pro');
      expect(detail.data.priceMinor).toBe(18500);
      expect(detail.data.attributes.marca).toBe('AudioLab');
      expect(detail.data.tempPhotoPaths).toHaveLength(2);

      const created = await listingService.create({
        marketplaceListingId: detail.data.marketplaceListingId,
        originalUrl: '',
        title: detail.data.title,
        description: detail.data.description,
        priceMinor: detail.data.priceMinor,
        category: detail.data.category,
        condition: detail.data.condition,
        attributes: detail.data.attributes,
      });
      const added = await listingService.addPhotosFromPaths(created.id, detail.data.tempPhotoPaths);
      expect(added.addedCount).toBe(2);
    } finally {
      await fs.rm(detail.data.tempDir, { recursive: true, force: true });
    }
  });

  it('5–8. handles form validation, real multi-photo upload, verification, and both delete sequences', async () => {
    const { browser, provider, listingService, engine } = await makeStack();
    await browser.launch();

    // Form validation rejection (HTTP 400 on fixture)
    const badRes = await provider.publishListing(
      {
        listingId: 'lst_bad',
        marketplaceListingId: '',
        originalUrl: '',
        title: '',
        description: '',
        priceMinor: 0,
        currency: 'EUR',
        category: '',
        condition: 'nuevo',
        attributes: {},
        photos: [],
        capturedAt: new Date().toISOString(),
      },
      'bad-form-key',
    );
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) expect(badRes.code).toBe('VALIDATION_FAILED');

    // Sequence A: publish_then_delete (default)
    const d1 = await provider.retrieveDetailedListing('fx_item_01');
    if (!d1.ok) throw new Error(d1.message);
    const l1 = await listingService.create({
      marketplaceListingId: d1.data.marketplaceListingId,
      originalUrl: '',
      title: d1.data.title,
      description: d1.data.description,
      priceMinor: d1.data.priceMinor,
      category: d1.data.category,
      condition: d1.data.condition,
      attributes: d1.data.attributes,
    });
    await listingService.addPhotosFromPaths(l1.id, d1.data.tempPhotoPaths);
    await fs.rm(d1.data.tempDir, { recursive: true, force: true });

    const rSeqA = await engine.executeForListing(l1.id, provider, {
      idempotencyKey: 'seq-a-1',
      sequence: 'publish_then_delete',
    });
    expect(rSeqA.ok).toBe(true);
    expect(rSeqA.run.state).toBe('completed');
    expect(fixture.getDeletedIds()).toContain('fx_item_01');

    // Sequence B: delete_then_publish (exclusively verified inside controlled fixture)
    const d2 = await provider.retrieveDetailedListing('fx_item_02');
    if (!d2.ok) throw new Error(d2.message);
    const l2 = await listingService.create({
      marketplaceListingId: d2.data.marketplaceListingId,
      originalUrl: '',
      title: d2.data.title,
      description: d2.data.description,
      priceMinor: d2.data.priceMinor,
      category: d2.data.category,
      condition: d2.data.condition,
      attributes: d2.data.attributes,
    });
    await listingService.addPhotosFromPaths(l2.id, d2.data.tempPhotoPaths);
    await fs.rm(d2.data.tempDir, { recursive: true, force: true });

    const rSeqB = await engine.executeForListing(l2.id, provider, {
      idempotencyKey: 'seq-b-2',
      sequence: 'delete_then_publish',
    });
    expect(rSeqB.ok).toBe(true);
    expect(rSeqB.run.state).toBe('completed');
    expect(fixture.getDeletedIds()).toContain('fx_item_02');
  });

  it('9. executes complete 5-listing sequential batch through real Chromium and measures performance', async () => {
    const { browser, provider, listingService, engine, batch } = await makeStack();
    const progressEvents: number[] = [];

    const summary = await batch.runControlledBatch({
      provider,
      browser,
      listingService,
      engine,
      onProgress: (s) => progressEvents.push(s.completedListings),
    });

    console.log(
      `BATCH_PERF startupMs=${summary.browserStartupMs} totalDurationMs=${summary.totalDurationMs} peakRssMiB=${(summary.peakRssBytes / 1048576).toFixed(2)} completed=${summary.completedListings}/${summary.totalListings}`,
    );

    expect(summary.status).toBe('completed');
    expect(summary.totalListings).toBe(5);
    expect(summary.completedListings).toBe(5);
    expect(summary.failedListings).toBe(0);
    expect(summary.manualReviewRequired).toBe(0);
    expect(summary.remainingListings).toBe(0);
    expect(progressEvents.length).toBeGreaterThan(5);
    expect(fixture.getDeletedIds()).toHaveLength(5);
    expect(fixture.getActiveListings()).toHaveLength(5);
    expect(browser.isRunning()).toBe(false);
    // Every newly published listing retains both photos and verified SHA-256
    for (const active of fixture.getActiveListings()) {
      expect(active.id).toMatch(/^fx_pub_/);
      expect(active.photos).toHaveLength(2);
    }
  });

  it('10 & 11. prevents duplicate execution and rejects concurrent batch executions', async () => {
    const { browser, provider, listingService, engine, batch } = await makeStack();
    await browser.launch();

    // Duplicate prevention
    const d = await provider.retrieveDetailedListing('fx_item_03');
    if (!d.ok) throw new Error(d.message);
    const l = await listingService.create({
      marketplaceListingId: d.data.marketplaceListingId,
      originalUrl: '',
      title: d.data.title,
      description: d.data.description,
      priceMinor: d.data.priceMinor,
      category: d.data.category,
      condition: d.data.condition,
      attributes: d.data.attributes,
    });
    await listingService.addPhotosFromPaths(l.id, d.data.tempPhotoPaths);
    await fs.rm(d.data.tempDir, { recursive: true, force: true });

    const first = await engine.executeForListing(l.id, provider, { idempotencyKey: 'fx-dup-3' });
    const dup = await engine.executeForListing(l.id, provider, { idempotencyKey: 'fx-dup-3' });
    expect(first.ok).toBe(true);
    expect(dup.ok).toBe(false);
    expect(dup.code).toBe('DUPLICATE_EXECUTION');

    // Concurrent batch rejection
    fixture.setFaults({ publishDelayMs: 120 });
    const p1 = batch.runControlledBatch({ provider, browser, listingService, engine });
    await expect(
      batch.runControlledBatch({ provider, browser, listingService, engine }),
    ).rejects.toThrow(/CONCURRENT_BATCH_EXECUTION/);
    const finished = await p1;
    expect(finished.status).toBe('completed');
  });

  it('12 & 13. handles real publication failure (HTTP 500) and ambiguous response (HTTP 504)', async () => {
    const { browser, provider, listingService, engine } = await makeStack();
    await browser.launch();

    const d = await provider.retrieveDetailedListing('fx_item_04');
    if (!d.ok) throw new Error(d.message);
    const l = await listingService.create({
      marketplaceListingId: d.data.marketplaceListingId,
      originalUrl: '',
      title: d.data.title,
      description: d.data.description,
      priceMinor: d.data.priceMinor,
      category: d.data.category,
      condition: d.data.condition,
      attributes: d.data.attributes,
    });
    await listingService.addPhotosFromPaths(l.id, d.data.tempPhotoPaths);
    await fs.rm(d.data.tempDir, { recursive: true, force: true });

    fixture.setFaults({ failPublish: true });
    const failRes = await engine.executeForListing(l.id, provider, { idempotencyKey: 'fx-fail-4' });
    expect(failRes.ok).toBe(false);
    expect(failRes.code).toBe('PUBLISH_FAILED');
    expect(fixture.getDeletedIds()).not.toContain('fx_item_04');

    fixture.setFaults({ ambiguousPublish: true });
    const ambRes = await engine.executeForListing(l.id, provider, { idempotencyKey: 'fx-amb-4' });
    expect(ambRes.ok).toBe(false);
    expect(ambRes.code).toBe('AMBIGUOUS_PUBLISH_RESULT');
    expect(ambRes.run.state).toBe('manual_review_required');
    expect(fixture.getDeletedIds()).not.toContain('fx_item_04');
  });

  it('14. rejects missing or corrupted managed photos before launching any publish', async () => {
    const { browser, provider, listingService, photoService, engine } = await makeStack();
    await browser.launch();

    const d = await provider.retrieveDetailedListing('fx_item_05');
    if (!d.ok) throw new Error(d.message);
    const l = await listingService.create({
      marketplaceListingId: d.data.marketplaceListingId,
      originalUrl: '',
      title: d.data.title,
      description: d.data.description,
      priceMinor: d.data.priceMinor,
      category: d.data.category,
      condition: d.data.condition,
      attributes: d.data.attributes,
    });
    const added = await listingService.addPhotosFromPaths(l.id, d.data.tempPhotoPaths);
    await fs.rm(d.data.tempDir, { recursive: true, force: true });

    await fs.writeFile(
      path.join(photoService.getPhotosDir(), added.listing.photos[0].relativePath),
      Buffer.from('corrupt'),
    );
    const pubBefore = fixture.publishRequests;
    const res = await engine.executeForListing(l.id, provider, { idempotencyKey: 'fx-corrupt-5' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('PHOTO_INTEGRITY_ERROR');
    expect(fixture.publishRequests).toBe(pubBefore);
  });

  it('15. cancels batch safely mid-way and shuts down browser cleanly', async () => {
    const { browser, provider, listingService, engine, batch } = await makeStack();
    const summary = await batch.runControlledBatch({
      provider,
      browser,
      listingService,
      engine,
      onBeforeItem: (index) => {
        if (index === 2) batch.cancel();
      },
    });
    expect(summary.status).toBe('cancelled');
    expect(summary.completedListings).toBeLessThan(5);
    expect(browser.isRunning()).toBe(false);
  });

  it('16 & 17. survives browser crash interruption and recovers persisted state after restart', async () => {
    const { browser, provider, listingService, engine } = await makeStack();
    await browser.launch();

    const d = await provider.retrieveDetailedListing('fx_item_01');
    if (!d.ok) throw new Error(d.message);
    const l = await listingService.create({
      marketplaceListingId: d.data.marketplaceListingId,
      originalUrl: '',
      title: d.data.title,
      description: d.data.description,
      priceMinor: d.data.priceMinor,
      category: d.data.category,
      condition: d.data.condition,
      attributes: d.data.attributes,
    });
    await listingService.addPhotosFromPaths(l.id, d.data.tempPhotoPaths);
    await fs.rm(d.data.tempDir, { recursive: true, force: true });

    // Trigger a REAL mid-publish browser crash strictly while the publish POST is in flight
    fixture.setFaults({ publishDelayMs: 1500 });
    const beforePublish = fixture.publishRequests;
    const execPromise = engine.executeForListing(l.id, provider, { idempotencyKey: 'fx-crash-1' });
    while (fixture.publishRequests === beforePublish) {
      await new Promise((r) => setTimeout(r, 20));
    }
    await browser.simulateCrash();
    const crashed = await execPromise;
    expect(crashed.ok).toBe(false);
    expect(['AMBIGUOUS_PUBLISH_RESULT', 'PUBLISH_FAILED', 'VERIFICATION_FAILED']).toContain(
      crashed.code,
    );
    expect(browser.isRunning()).toBe(false);

    // Simulate persisted mid-processing run recovered after app restart
    const now = new Date().toISOString();
    await engine.getStore().update((cur) => ({
      ...cur,
      runs: [
        {
          id: 'rep_fx_interrupted',
          providerId: provider.id,
          mode: 'simulated',
          isSimulated: true,
          listingId: l.id,
          listingTitle: l.title,
          idempotencyKey: 'fx-restart-1',
          state: 'processing',
          stateHistory: [{ state: 'processing', timestamp: now }],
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
        ...cur.runs,
      ],
      updatedAt: now,
    }));

    const restarted = await makeStack();
    const recoveredCount = await restarted.engine.recoverInterruptedRuns();
    expect(recoveredCount).toBe(1);
    const runs = await restarted.engine.listRuns();
    expect(runs.find((r) => r.id === 'rep_fx_interrupted')?.state).toBe('manual_review_required');
  });
});
