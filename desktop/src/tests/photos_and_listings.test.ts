import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ListingService } from '../main/services/listingService';
import { LocalLogger } from '../main/services/logger';
import { PhotoService } from '../main/services/photoService';
import { buildStoragePaths, ensureStorageDirs } from '../main/storage/paths';

// Minimal valid 1x1 PNG bytes
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

// Minimal JPEG header bytes
const TINY_JPEG = Buffer.from('ffd8ffe000104a46494600010101006000600000ffd9', 'hex');

describe('ListingService and PhotoService', () => {
  let rootDir: string;
  let sourceDir: string;

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-app-test-'));
    sourceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-src-test-'));
  });

  afterEach(async () => {
    await fs.rm(rootDir, { recursive: true, force: true });
    await fs.rm(sourceDir, { recursive: true, force: true });
  });

  const makeServices = async () => {
    const paths = buildStoragePaths(rootDir);
    await ensureStorageDirs(paths);
    const logger = new LocalLogger(paths.logFile);
    const photoService = new PhotoService(paths.photosDir);
    const listingService = new ListingService(paths.listingsFile, photoService, logger);
    return { paths, photoService, listingService };
  };

  it('supports create, edit, selection toggle, bulk select, persistence, and delete', async () => {
    const { listingService } = await makeServices();

    const created = await listingService.create({
      title: 'Auriculares Sony XM5',
      description: 'Incluye funda y cable.',
      priceMinor: 19500,
      category: 'Tecnología y electrónica',
      condition: 'como_nuevo',
      attributes: { marca: 'Sony' },
      selected: true,
    });
    expect(created.priceMinor).toBe(19500);
    expect(created.selected).toBe(true);

    const updated = await listingService.update({
      id: created.id,
      title: 'Auriculares Sony WH-1000XM5',
      priceMinor: 18500,
    });
    expect(updated.title).toBe('Auriculares Sony WH-1000XM5');
    expect(updated.priceMinor).toBe(18500);

    await listingService.toggleSelected(created.id, false);
    const second = await listingService.create({
      title: 'Teclado mecánico',
      priceMinor: 6000,
      category: 'Informática',
      condition: 'buen_estado',
      selected: false,
    });

    await listingService.setAllSelected(true);
    // Simulate app restart with fresh service instance
    const { listingService: restarted } = await makeServices();
    const all = await restarted.list();
    expect(all).toHaveLength(2);
    expect(all.every((l) => l.selected)).toBe(true);

    const del = await restarted.delete(second.id);
    expect(del.deleted).toBe(true);
    expect(await restarted.list()).toHaveLength(1);
  });

  it('copies photos safely, rejects spoofed files, survives source deletion, and reorders', async () => {
    const { listingService, photoService } = await makeServices();
    const listing = await listingService.create({
      title: 'Cámara digital',
      priceMinor: 25000,
      category: 'Tecnología y electrónica',
      condition: 'buen_estado',
    });

    const pngPath = path.join(sourceDir, 'foto1.png');
    const jpgPath = path.join(sourceDir, 'foto2.jpg');
    const spoofPath = path.join(sourceDir, 'fake.png');
    const badExtPath = path.join(sourceDir, 'script.exe');

    await fs.writeFile(pngPath, TINY_PNG);
    await fs.writeFile(jpgPath, TINY_JPEG);
    await fs.writeFile(spoofPath, Buffer.from('not really a png'));
    await fs.writeFile(badExtPath, Buffer.from('MZ'));

    const res = await listingService.addPhotosFromPaths(listing.id, [
      pngPath,
      jpgPath,
      spoofPath,
      badExtPath,
    ]);
    expect(res.addedCount).toBe(2);
    expect(res.rejectedReasons).toHaveLength(2);

    // Delete original source files — managed copies must remain intact
    await fs.unlink(pngPath);
    await fs.unlink(jpgPath);

    const [p1, p2] = res.listing.photos;
    const savedBuf1 = await photoService.readManagedPhoto(p1.relativePath);
    expect(savedBuf1.equals(TINY_PNG)).toBe(true);

    // Reorder photos
    const reordered = await listingService.reorderPhotos(listing.id, [p2.id, p1.id]);
    expect(reordered.photos.map((p) => p.id)).toEqual([p2.id, p1.id]);
    expect(reordered.photos.map((p) => p.order)).toEqual([0, 1]);

    // Remove one photo
    const afterRemove = await listingService.removePhoto(listing.id, p1.id);
    expect(afterRemove.photos).toHaveLength(1);
    expect(afterRemove.photos[0].id).toBe(p2.id);

    // Delete listing also deletes managed photo directory
    await listingService.delete(listing.id);
    await expect(fs.access(photoService.getListingPhotoDir(listing.id))).rejects.toThrow();
  });
});
