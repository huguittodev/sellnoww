import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_PHOTO_BYTES,
  MAX_PHOTOS_PER_LISTING,
  type ListingPhoto,
} from '@shared/schemas';
import { resolveSafeManagedPath } from '../security';

const EXTENSION_TO_MIME: Record<string, ListingPhoto['mimeType']> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const MIME_TO_EXTENSION: Record<ListingPhoto['mimeType'], string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

/**
 * Validates actual file magic bytes so renamed non-image files are rejected.
 */
export function detectImageMimeFromMagicBytes(buf: Buffer): ListingPhoto['mimeType'] | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export class PhotoService {
  private readonly photosDir: string;

  constructor(photosDir: string) {
    this.photosDir = path.resolve(photosDir);
  }

  getPhotosDir(): string {
    return this.photosDir;
  }

  getListingPhotoDir(listingId: string): string {
    return resolveSafeManagedPath(this.photosDir, listingId);
  }

  async ensureListingPhotoDir(listingId: string): Promise<string> {
    const dir = this.getListingPhotoDir(listingId);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  async importPhotos(
    listingId: string,
    sourcePaths: string[],
    currentCount: number,
  ): Promise<{ photos: ListingPhoto[]; rejectedReasons: string[] }> {
    const added: ListingPhoto[] = [];
    const rejectedReasons: string[] = [];
    const availableSlots = Math.max(0, MAX_PHOTOS_PER_LISTING - currentCount);
    const targetDir = await this.ensureListingPhotoDir(listingId);

    for (const sourcePath of sourcePaths) {
      if (added.length >= availableSlots) {
        rejectedReasons.push(`Límite de ${MAX_PHOTOS_PER_LISTING} fotografías por anuncio alcanzado.`);
        break;
      }

      const originalName = path.basename(sourcePath).slice(0, 200) || 'imagen';
      const ext = path.extname(sourcePath).toLowerCase();
      const expectedMime = EXTENSION_TO_MIME[ext];
      if (!expectedMime) {
        rejectedReasons.push(`${originalName}: formato no compatible (usa JPG, PNG o WEBP).`);
        continue;
      }

      let stat;
      try {
        stat = await fs.stat(sourcePath);
      } catch {
        rejectedReasons.push(`${originalName}: no se pudo leer el archivo.`);
        continue;
      }

      if (!stat.isFile()) {
        rejectedReasons.push(`${originalName}: la selección no es un archivo válido.`);
        continue;
      }
      if (stat.size <= 0) {
        rejectedReasons.push(`${originalName}: el archivo está vacío.`);
        continue;
      }
      if (stat.size > MAX_PHOTO_BYTES) {
        rejectedReasons.push(`${originalName}: supera el tamaño máximo de 15 MB.`);
        continue;
      }

      const buffer = await fs.readFile(sourcePath);
      const detectedMime = detectImageMimeFromMagicBytes(buffer);
      if (!detectedMime || detectedMime !== expectedMime) {
        rejectedReasons.push(`${originalName}: el contenido del archivo no coincide con una imagen ${expectedMime}.`);
        continue;
      }

      const photoId = `ph_${crypto.randomUUID().replace(/-/g, '')}`;
      const safeExt = MIME_TO_EXTENSION[detectedMime];
      const fileName = `${photoId}${safeExt}`;
      const relativePath = path.posix.join(listingId, fileName);
      const destPath = resolveSafeManagedPath(this.photosDir, relativePath);
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

      await fs.mkdir(targetDir, { recursive: true, mode: 0o700 });
      await fs.writeFile(destPath, buffer, { mode: 0o600 });

      added.push({
        id: photoId,
        relativePath,
        originalName,
        mimeType: detectedMime,
        byteSize: buffer.byteLength,
        sha256,
        order: currentCount + added.length,
        addedAt: new Date().toISOString(),
      });
    }

    return { photos: added, rejectedReasons };
  }

  async deleteManagedPhoto(relativePath: string): Promise<void> {
    const target = resolveSafeManagedPath(this.photosDir, relativePath);
    try {
      await fs.unlink(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async deleteListingFolder(listingId: string): Promise<void> {
    const dir = this.getListingPhotoDir(listingId);
    try {
      await fs.rm(dir, { recursive: true, force: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async readManagedPhoto(relativePath: string): Promise<Buffer> {
    const target = resolveSafeManagedPath(this.photosDir, relativePath);
    return fs.readFile(target);
  }

  async restoreManagedPhoto(
    relativePath: string,
    buffer: Buffer,
    expectedSha256: string,
  ): Promise<void> {
    const actualSha = crypto.createHash('sha256').update(buffer).digest('hex');
    if (actualSha !== expectedSha256) {
      throw new Error(`Integridad de imagen inválida para ${relativePath}.`);
    }
    const target = resolveSafeManagedPath(this.photosDir, relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fs.writeFile(target, buffer, { mode: 0o600 });
  }

  async replaceAllPhotos(
    blobs: Array<{ relativePath: string; buffer: Buffer; sha256: string }>,
  ): Promise<void> {
    // Validate every path and checksum BEFORE replacing disk contents
    for (const blob of blobs) {
      resolveSafeManagedPath(this.photosDir, blob.relativePath);
      const actualSha = crypto.createHash('sha256').update(blob.buffer).digest('hex');
      if (actualSha !== blob.sha256) {
        throw new Error(`La fotografía ${blob.relativePath} no supera la verificación SHA-256.`);
      }
    }
    await fs.rm(this.photosDir, { recursive: true, force: true });
    await fs.mkdir(this.photosDir, { recursive: true, mode: 0o700 });
    for (const blob of blobs) {
      await this.restoreManagedPhoto(blob.relativePath, blob.buffer, blob.sha256);
    }
  }
}
