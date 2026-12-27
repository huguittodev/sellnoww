import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SCHEMA_VERSION,
  backupArchiveSchema,
  type BackupArchive,
} from '@shared/schemas';
import type { HistoryService } from './historyService';
import type { ListingService } from './listingService';
import type { LocalLogger } from './logger';
import type { PhotoService } from './photoService';
import type { SettingsService } from './settingsService';

export class BackupService {
  private readonly appVersion: string;
  private readonly settingsService: SettingsService;
  private readonly listingService: ListingService;
  private readonly historyService: HistoryService;
  private readonly photoService: PhotoService;
  private readonly logger: LocalLogger;

  constructor(deps: {
    appVersion: string;
    settingsService: SettingsService;
    listingService: ListingService;
    historyService: HistoryService;
    photoService: PhotoService;
    logger: LocalLogger;
  }) {
    this.appVersion = deps.appVersion;
    this.settingsService = deps.settingsService;
    this.listingService = deps.listingService;
    this.historyService = deps.historyService;
    this.photoService = deps.photoService;
    this.logger = deps.logger;
  }

  async exportToFile(targetPath: string): Promise<{ listingCount: number; photoCount: number }> {
    const [settings, listings, history] = await Promise.all([
      this.settingsService.getStore().read(),
      this.listingService.getStore().read(),
      this.historyService.getStore().read(),
    ]);

    const photoBlobs: BackupArchive['photos'] = [];
    for (const listing of listings.items) {
      for (const photo of listing.photos) {
        const buffer = await this.photoService.readManagedPhoto(photo.relativePath);
        photoBlobs.push({
          relativePath: photo.relativePath,
          mimeType: photo.mimeType,
          sha256: photo.sha256,
          base64: buffer.toString('base64'),
        });
      }
    }

    const archive: BackupArchive = {
      schemaVersion: SCHEMA_VERSION,
      app: 'sellnoww-desktop',
      appVersion: this.appVersion,
      exportedAt: new Date().toISOString(),
      settings,
      listings,
      history,
      photos: photoBlobs,
    };

    const validated = backupArchiveSchema.parse(archive);
    await fs.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
    const tempPath = `${targetPath}.${process.pid}.tmp`;
    await fs.writeFile(tempPath, `${JSON.stringify(validated, null, 2)}\n`, {
      encoding: 'utf-8',
      mode: 0o600,
    });
    await fs.rename(tempPath, targetPath);

    await this.historyService.record({
      type: 'backup_exported',
      summary: `Copia local exportada (${listings.items.length} anuncios, ${photoBlobs.length} fotos).`,
    });
    this.logger.info('backup', `Exportado a ${path.basename(targetPath)}`);
    return { listingCount: listings.items.length, photoCount: photoBlobs.length };
  }

  async importFromFile(
    sourcePath: string,
  ): Promise<{ listingCount: number; photoCount: number; historyCount: number }> {
    const raw = await fs.readFile(sourcePath, 'utf-8');
    const parsedJson: unknown = JSON.parse(raw);
    const archive = backupArchiveSchema.parse(parsedJson);

    const decodedPhotos = archive.photos.map((blob) => ({
      relativePath: blob.relativePath,
      sha256: blob.sha256,
      buffer: Buffer.from(blob.base64, 'base64'),
    }));

    // Verify all referenced listing photos are present inside the archive
    const availablePaths = new Set(decodedPhotos.map((p) => p.relativePath));
    for (const listing of archive.listings.items) {
      for (const photo of listing.photos) {
        if (!availablePaths.has(photo.relativePath)) {
          throw new Error(`La copia de seguridad no contiene la imagen ${photo.originalName}.`);
        }
      }
    }

    await this.photoService.replaceAllPhotos(decodedPhotos);
    await this.settingsService.getStore().write(archive.settings);
    await this.listingService.getStore().write(archive.listings);
    await this.historyService.getStore().write(archive.history);

    await this.historyService.record({
      type: 'backup_imported',
      summary: `Copia local restaurada (${archive.listings.items.length} anuncios, ${decodedPhotos.length} fotos).`,
    });
    this.logger.info('backup', `Importado desde ${path.basename(sourcePath)}`);

    return {
      listingCount: archive.listings.items.length,
      photoCount: decodedPhotos.length,
      historyCount: archive.history.entries.length,
    };
  }
}
