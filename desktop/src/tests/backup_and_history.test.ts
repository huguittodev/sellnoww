import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackupService } from '../main/services/backupService';
import { HistoryService } from '../main/services/historyService';
import { ListingService } from '../main/services/listingService';
import { LocalLogger } from '../main/services/logger';
import { PhotoService } from '../main/services/photoService';
import { SettingsService } from '../main/services/settingsService';
import { buildStoragePaths, ensureStorageDirs } from '../main/storage/paths';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

describe('BackupService and HistoryService', () => {
  let rootA: string;
  let rootB: string;
  let tempFiles: string;

  beforeEach(async () => {
    rootA = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-bk-a-'));
    rootB = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-bk-b-'));
    tempFiles = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-bk-files-'));
  });

  afterEach(async () => {
    await fs.rm(rootA, { recursive: true, force: true });
    await fs.rm(rootB, { recursive: true, force: true });
    await fs.rm(tempFiles, { recursive: true, force: true });
  });

  const buildStack = async (root: string) => {
    const paths = buildStoragePaths(root);
    await ensureStorageDirs(paths);
    const logger = new LocalLogger(paths.logFile);
    const photoService = new PhotoService(paths.photosDir);
    const settingsService = new SettingsService(paths.settingsFile, logger);
    const listingService = new ListingService(paths.listingsFile, photoService, logger);
    const historyService = new HistoryService(paths.historyFile, logger);
    const backupService = new BackupService({
      appVersion: '0.1.0',
      settingsService,
      listingService,
      historyService,
      photoService,
      logger,
    });
    return { paths, photoService, settingsService, listingService, historyService, backupService };
  };

  it('exports and restores full state including photos, settings, and history', async () => {
    const a = await buildStack(rootA);
    await a.settingsService.update({ reminderTime: '10:30', remindersEnabled: true });

    const listing = await a.listingService.create({
      title: 'Monitor 4K',
      description: '27 pulgadas IPS',
      priceMinor: 22000,
      category: 'Informática',
      condition: 'como_nuevo',
    });

    const srcPhoto = path.join(tempFiles, 'monitor.png');
    await fs.writeFile(srcPhoto, TINY_PNG);
    const added = await a.listingService.addPhotosFromPaths(listing.id, [srcPhoto]);
    expect(added.addedCount).toBe(1);

    await a.historyService.record({
      type: 'assisted_preparation_completed',
      listingId: listing.id,
      listingTitle: listing.title,
      summary: `Preparación asistida completada para "${listing.title}".`,
    });

    const backupFile = path.join(tempFiles, 'backup.json');
    const exported = await a.backupService.exportToFile(backupFile);
    expect(exported).toEqual({ listingCount: 1, photoCount: 1 });

    // Restore into clean environment B
    const b = await buildStack(rootB);
    const imported = await b.backupService.importFromFile(backupFile);
    expect(imported.listingCount).toBe(1);
    expect(imported.photoCount).toBe(1);

    const restoredSettings = await b.settingsService.get();
    expect(restoredSettings.reminderTime).toBe('10:30');

    const restoredListings = await b.listingService.list();
    expect(restoredListings).toHaveLength(1);
    expect(restoredListings[0].title).toBe('Monitor 4K');
    const restoredPhotoBuf = await b.photoService.readManagedPhoto(
      restoredListings[0].photos[0].relativePath,
    );
    expect(restoredPhotoBuf.equals(TINY_PNG)).toBe(true);

    const history = await b.historyService.list();
    expect(history.some((h) => h.type === 'assisted_preparation_completed')).toBe(true);
    expect(history.some((h) => h.type === 'backup_imported')).toBe(true);
  });

  it('rejects tampered backup checksums without corrupting existing data', async () => {
    const a = await buildStack(rootA);
    const listing = await a.listingService.create({
      title: 'Silla ergonómica',
      priceMinor: 9900,
      category: 'Hogar y jardín',
      condition: 'buen_estado',
    });
    const srcPhoto = path.join(tempFiles, 'silla.png');
    await fs.writeFile(srcPhoto, TINY_PNG);
    await a.listingService.addPhotosFromPaths(listing.id, [srcPhoto]);

    const backupFile = path.join(tempFiles, 'tampered.json');
    await a.backupService.exportToFile(backupFile);
    const parsed = JSON.parse(await fs.readFile(backupFile, 'utf-8'));
    parsed.photos[0].sha256 = '0'.repeat(64);
    await fs.writeFile(backupFile, JSON.stringify(parsed), 'utf-8');

    const b = await buildStack(rootB);
    await b.listingService.create({
      title: 'Original intacto',
      priceMinor: 1000,
      category: 'Otros',
      condition: 'nuevo',
    });

    await expect(b.backupService.importFromFile(backupFile)).rejects.toThrow(/SHA-256/);
    const stillIntact = await b.listingService.list();
    expect(stillIntact[0].title).toBe('Original intacto');
  });
});
