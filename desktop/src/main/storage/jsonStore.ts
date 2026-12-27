import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ZodType } from 'zod';
import type { StorageRecoveryNotice } from '@shared/types';

export interface JsonStoreOptions<T> {
  filePath: string;
  storeName: string;
  schema: ZodType<T>;
  createDefault: () => T;
  onRecovery?: (notice: StorageRecoveryNotice, reason: string) => void;
}

/**
 * Serialized, atomic, Zod-validated local JSON store with automatic quarantine
 * and recovery when the backing file is invalid or corrupted.
 */
export class VersionedJsonStore<T> {
  private readonly filePath: string;
  private readonly storeName: string;
  private readonly schema: ZodType<T>;
  private readonly createDefault: () => T;
  private readonly onRecovery?: (notice: StorageRecoveryNotice, reason: string) => void;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(options: JsonStoreOptions<T>) {
    this.filePath = path.resolve(options.filePath);
    this.storeName = options.storeName;
    this.schema = options.schema;
    this.createDefault = options.createDefault;
    this.onRecovery = options.onRecovery;
  }

  async read(): Promise<T> {
    await this.writeQueue.catch(() => undefined);
    try {
      const raw = await fs.readFile(this.filePath, 'utf-8');
      const parsedJson: unknown = JSON.parse(raw);
      const validated = this.schema.safeParse(parsedJson);
      if (validated.success) {
        return validated.data;
      }
      return await this.quarantineAndRecover(`Validación de esquema fallida: ${validated.error.issues[0]?.message ?? 'esquema incompatible'}`);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        const fallback = this.createDefault();
        await this.writeAtomic(fallback);
        return fallback;
      }
      return await this.quarantineAndRecover(err instanceof Error ? err.message : 'JSON ilegible');
    }
  }

  async write(data: T): Promise<T> {
    const validated = this.schema.parse(data);
    return this.enqueue(async () => {
      await this.writeAtomic(validated);
      return validated;
    });
  }

  async update(updater: (current: T) => T | Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      const current = await this.readUnsafe();
      const next = await updater(current);
      const validated = this.schema.parse(next);
      await this.writeAtomic(validated);
      return validated;
    });
  }

  private enqueue<R>(fn: () => Promise<R>): Promise<R> {
    const result = this.writeQueue.then(fn, fn);
    this.writeQueue = result.catch(() => undefined);
    return result;
  }

  private async readUnsafe(): Promise<T> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf-8');
      const parsedJson: unknown = JSON.parse(raw);
      const validated = this.schema.safeParse(parsedJson);
      if (validated.success) {
        return validated.data;
      }
      return await this.quarantineAndRecover(`Validación fallida: ${validated.error.issues[0]?.message ?? 'esquema incompatible'}`);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        return this.createDefault();
      }
      return await this.quarantineAndRecover(err instanceof Error ? err.message : 'JSON ilegible');
    }
  }

  private async quarantineAndRecover(reason: string): Promise<T> {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.dirname(this.filePath);
    const ext = path.extname(this.filePath);
    const base = path.basename(this.filePath, ext);
    const backupPath = path.join(dir, `${base}.corrupted-${timestamp}${ext}`);
    try {
      await fs.rename(this.filePath, backupPath);
    } catch {
      // If quarantine rename fails, still avoid blocking recovery
    }
    const fallback = this.createDefault();
    await this.writeAtomic(fallback);
    this.onRecovery?.(
      {
        store: this.storeName,
        backupPath,
        timestamp: new Date().toISOString(),
      },
      reason,
    );
    return fallback;
  }

  private async writeAtomic(data: T): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const tempName = `.${path.basename(this.filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const tempPath = path.join(dir, tempName);
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    const handle = await fs.open(tempPath, 'w', 0o600);
    try {
      await handle.writeFile(serialized, 'utf-8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tempPath, this.filePath);
  }
}
