import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SimulatedMarketplaceProvider } from '../main/marketplace/simulatedProvider';
import { WallapopBlockedProvider } from '../main/marketplace/wallapopBlockedProvider';
import { ListingService } from '../main/services/listingService';
import { LocalLogger } from '../main/services/logger';
import { PhotoService } from '../main/services/photoService';
import { RepublicationEngine } from '../main/services/republicationEngine';
import { buildStoragePaths, ensureStorageDirs } from '../main/storage/paths';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

const SECOND_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d494844520000000200000002080600000072b60d240000001549444154789c63d8f92be23f083308080afc07610059d4087551882ec60000000049454e44ae426082',
  'hex',
);

describe('RepublicationEngine & Marketplace providers', () => {
  let rootDir: string;
  let filesDir: string;

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-rep-test-'));
    filesDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-rep-files-'));
  });

  afterEach(async () => {
    await fs.rm(rootDir, { recursive: true, force: true });
    await fs.rm(filesDir, { recursive: true, force: true });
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
    return { paths, photoService, listingService, engine };
  };

  const createValidListingWithPhotos = async (
    listingService: ListingService,
    overrides: Partial<{ description: string; priceMinor: number; marketplaceListingId: string }> = {},
  ) => {
    const listing = await listingService.create({
      title: 'Cámara mirrorless Sony',
      description: overrides.description ?? 'Incluye objetivo 16-50mm, batería y caja original.',
      priceMinor: overrides.priceMinor ?? 45000,
      category: 'Tecnología y electrónica',
      condition: 'como_nuevo',
      originalUrl: 'https://es.wallapop.com/item/camara-sony-demo',
      marketplaceListingId: overrides.marketplaceListingId ?? 'wp_orig_123',
      attributes: { marca: 'Sony' },
      selected: true,
    });

    const p1 = path.join(filesDir, 'f1.png');
    const p2 = path.join(filesDir, 'f2.png');
    await fs.writeFile(p1, TINY_PNG);
    await fs.writeFile(p2, SECOND_PNG);
    const added = await listingService.addPhotosFromPaths(listing.id, [p1, p2]);
    return added.listing;
  };

  it('1. executes full simulated republication, preserves snapshot, and verifies before deleting original', async () => {
    const { listingService, engine } = await makeStack();
    const listing = await createValidListingWithPhotos(listingService);
    const provider = new SimulatedMarketplaceProvider();
    provider.seedListing('wp_orig_123', {
      listingId: listing.id,
      marketplaceListingId: 'wp_orig_123',
      originalUrl: listing.originalUrl,
      title: listing.title,
      description: listing.description,
      priceMinor: listing.priceMinor,
      currency: 'EUR',
      category: listing.category,
      condition: listing.condition,
      attributes: listing.attributes,
      photos: listing.photos,
      capturedAt: new Date().toISOString(),
    });

    const res = await engine.executeForListing(listing.id, provider);
    expect(res.ok).toBe(true);
    expect(res.run.state).toBe('completed');
    expect(res.run.isSimulated).toBe(true);
    expect(res.run.mode).toBe('simulated');
    expect(res.run.newMarketplaceListingId).toMatch(/^sim_/);
    expect(res.run.verifiedAt).toBeTruthy();
    expect(res.run.stateHistory.map((h) => h.state)).toEqual([
      'pending',
      'validating',
      'snapshot_ready',
      'processing',
      'verifying',
      'completed',
    ]);

    // Snapshot preserves complete listing data and ordered photos
    expect(res.run.snapshot?.title).toBe(listing.title);
    expect(res.run.snapshot?.priceMinor).toBe(45000);
    expect(res.run.snapshot?.marketplaceListingId).toBe('wp_orig_123');
    expect(res.run.snapshot?.originalUrl).toBe('https://es.wallapop.com/item/camara-sony-demo');
    expect(res.run.snapshot?.photos.map((p) => p.order)).toEqual([0, 1]);
    expect(res.run.snapshot?.photos.map((p) => p.sha256)).toEqual(listing.photos.map((p) => p.sha256));

    // Original remote simulated listing was deleted only after verify succeeded
    expect(provider.publishCallCount).toBe(1);
    expect(provider.verifyCallCount).toBe(1);
    expect(provider.deleteCallCount).toBe(1);
    expect(provider.getDeletedIds()).toEqual(['wp_orig_123']);

    // Local customer listing was NOT overwritten
    const afterLocal = await listingService.getById(listing.id);
    expect(afterLocal?.marketplaceListingId).toBe('wp_orig_123');
    expect(afterLocal?.title).toBe('Cámara mirrorless Sony');
  });

  it('2. fails safely on missing listing description or zero price before any publish', async () => {
    const { listingService, engine } = await makeStack();
    const noDesc = await createValidListingWithPhotos(listingService, { description: '' });
    const zeroPrice = await createValidListingWithPhotos(listingService, { priceMinor: 0 });
    const provider = new SimulatedMarketplaceProvider();

    const r1 = await engine.executeForListing(noDesc.id, provider, { idempotencyKey: 'k1' });
    const r2 = await engine.executeForListing(zeroPrice.id, provider, { idempotencyKey: 'k2' });

    expect(r1.ok).toBe(false);
    expect(r1.code).toBe('VALIDATION_FAILED');
    expect(r2.ok).toBe(false);
    expect(r2.code).toBe('VALIDATION_FAILED');
    expect(provider.publishCallCount).toBe(0);
    expect(provider.deleteCallCount).toBe(0);
  });

  it('3. fails safely on missing or corrupted photograph without publishing or deleting', async () => {
    const { listingService, photoService, engine } = await makeStack();
    const missingListing = await createValidListingWithPhotos(listingService);
    const corruptedListing = await createValidListingWithPhotos(listingService);
    const provider = new SimulatedMarketplaceProvider();

    await fs.unlink(path.join(photoService.getPhotosDir(), missingListing.photos[0].relativePath));
    const rMissing = await engine.executeForListing(missingListing.id, provider, {
      idempotencyKey: 'missing-photo',
    });
    expect(rMissing.ok).toBe(false);
    expect(rMissing.code).toBe('PHOTO_INTEGRITY_ERROR');

    await fs.writeFile(
      path.join(photoService.getPhotosDir(), corruptedListing.photos[0].relativePath),
      Buffer.from('corrupted-bytes'),
    );
    const rCorrupt = await engine.executeForListing(corruptedListing.id, provider, {
      idempotencyKey: 'corrupt-photo',
    });
    expect(rCorrupt.ok).toBe(false);
    expect(rCorrupt.code).toBe('PHOTO_INTEGRITY_ERROR');
    expect(provider.publishCallCount).toBe(0);
    expect(provider.deleteCallCount).toBe(0);
  });

  it('4. blocks execution when provider lacks required capabilities', async () => {
    const { listingService, engine } = await makeStack();
    const listing = await createValidListingWithPhotos(listingService);
    const provider = new SimulatedMarketplaceProvider({
      unsupportedCapabilities: ['verifyPublication'],
    });

    const res = await engine.executeForListing(listing.id, provider);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('UNSUPPORTED_CAPABILITY');
    expect(res.run.state).toBe('failed');
    expect(provider.publishCallCount).toBe(0);
    expect(provider.deleteCallCount).toBe(0);
  });

  it('5. prevents duplicate execution using idempotency keys', async () => {
    const { listingService, engine } = await makeStack();
    const listing = await createValidListingWithPhotos(listingService);
    const provider = new SimulatedMarketplaceProvider();

    const first = await engine.executeForListing(listing.id, provider, { idempotencyKey: 'dup-1' });
    expect(first.ok).toBe(true);

    const second = await engine.executeForListing(listing.id, provider, { idempotencyKey: 'dup-1' });
    expect(second.ok).toBe(false);
    expect(second.code).toBe('DUPLICATE_EXECUTION');
    expect(provider.publishCallCount).toBe(1);
  });

  it('6. prevents concurrent execution for the same listing', async () => {
    const { listingService, engine } = await makeStack();
    const listing = await createValidListingWithPhotos(listingService);
    const provider = new SimulatedMarketplaceProvider({ publishDelayMs: 120 });

    const [r1, r2] = await Promise.all([
      engine.executeForListing(listing.id, provider, { idempotencyKey: 'conc-1' }),
      engine.executeForListing(listing.id, provider, { idempotencyKey: 'conc-2' }),
    ]);

    const codes = [r1.ok ? 'OK' : r1.code, r2.ok ? 'OK' : r2.code].sort();
    expect(codes).toEqual(['CONCURRENT_EXECUTION', 'OK']);
    expect(provider.publishCallCount).toBe(1);
  });

  it('7. records failed publication cleanly without deleting original listing', async () => {
    const { listingService, engine } = await makeStack();
    const listing = await createValidListingWithPhotos(listingService);
    const provider = new SimulatedMarketplaceProvider({ failPublish: true });

    const res = await engine.executeForListing(listing.id, provider);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('PUBLISH_FAILED');
    expect(res.run.state).toBe('failed');
    expect(provider.deleteCallCount).toBe(0);
  });

  it('8. stops for manual review on ambiguous publish response (never retries or deletes)', async () => {
    const { listingService, engine } = await makeStack();
    const listing = await createValidListingWithPhotos(listingService);
    const provider = new SimulatedMarketplaceProvider({ ambiguousPublish: true });

    const res = await engine.executeForListing(listing.id, provider, { idempotencyKey: 'amb-1' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('AMBIGUOUS_PUBLISH_RESULT');
    expect(res.run.state).toBe('manual_review_required');
    expect(provider.publishCallCount).toBe(1);
    expect(provider.deleteCallCount).toBe(0);

    // Must also block retry while unresolved manual review exists
    const retry = await engine.executeForListing(listing.id, provider, { idempotencyKey: 'amb-1' });
    expect(retry.ok).toBe(false);
    expect(retry.code).toBe('DUPLICATE_EXECUTION');

    // Resolving manual review records acknowledgement
    const resolved = await engine.resolveManualReview(res.run.id, 'Verificado manualmente');
    expect(resolved.manualReviewResolvedAt).toBeTruthy();
    expect(resolved.manualReviewNote).toBe('Verificado manualmente');
  });

  it('9. marks verification failure as manual_review_required and never deletes or marks completed', async () => {
    const { listingService, engine } = await makeStack();
    const listing = await createValidListingWithPhotos(listingService);
    const provider = new SimulatedMarketplaceProvider({ failVerify: true });

    const res = await engine.executeForListing(listing.id, provider);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('VERIFICATION_FAILED');
    expect(res.run.state).toBe('manual_review_required');
    expect(res.run.verifiedAt).toBeNull();
    expect(provider.deleteCallCount).toBe(0);
  });

  it('10. recovers interrupted executions across simulated application restart', async () => {
    const { engine } = await makeStack();
    const now = new Date().toISOString();
    await engine.getStore().write({
      schemaVersion: 1,
      updatedAt: now,
      runs: [
        {
          id: 'rep_interrupted_proc',
          providerId: 'simulated-local',
          mode: 'simulated',
          isSimulated: true,
          listingId: 'lst_1',
          listingTitle: 'In flight processing',
          idempotencyKey: 'k-proc',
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
        {
          id: 'rep_interrupted_val',
          providerId: 'simulated-local',
          mode: 'simulated',
          isSimulated: true,
          listingId: 'lst_2',
          listingTitle: 'In flight validating',
          idempotencyKey: 'k-val',
          state: 'validating',
          stateHistory: [{ state: 'validating', timestamp: now }],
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
    });

    // Simulate app restart with fresh engine instance
    const { engine: restarted } = await makeStack();
    const count = await restarted.recoverInterruptedRuns();
    expect(count).toBe(2);

    const runs = await restarted.listRuns();
    const proc = runs.find((r) => r.id === 'rep_interrupted_proc');
    const val = runs.find((r) => r.id === 'rep_interrupted_val');
    expect(proc?.state).toBe('manual_review_required');
    expect(proc?.errorCode).toBe('INTERRUPTED_EXECUTION');
    expect(val?.state).toBe('failed');
    expect(val?.errorCode).toBe('INTERRUPTED_EXECUTION');
  });

  it('11. rejects unauthorized real execution on WallapopBlockedProvider cleanly', async () => {
    const { listingService, engine } = await makeStack();
    const listing = await createValidListingWithPhotos(listingService);
    const blocked = new WallapopBlockedProvider();

    const status = await engine.getProviderStatus(blocked);
    expect(status.mode).toBe('real');
    expect(status.connected).toBe(false);
    expect(status.authorized).toBe(false);
    expect(status.capabilities.publishListing.supported).toBe(false);
    expect(status.capabilities.publishListing.authorized).toBe(false);

    const res = await engine.executeForListing(listing.id, blocked);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('UNAUTHORIZED');
    expect(res.run.state).toBe('awaiting_authorization');
    expect(res.run.isSimulated).toBe(false);
  });
});
