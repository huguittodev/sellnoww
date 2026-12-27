import crypto from 'node:crypto';
import {
  SCHEMA_VERSION,
  historyStoreSchema,
  type HistoryEntry,
  type HistoryStore,
} from '@shared/schemas';
import type { StorageRecoveryNotice } from '@shared/types';
import { VersionedJsonStore } from '../storage/jsonStore';
import type { LocalLogger } from './logger';

const MAX_HISTORY_ENTRIES = 500;

export class HistoryService {
  private readonly store: VersionedJsonStore<HistoryStore>;
  private readonly logger: LocalLogger;

  constructor(
    filePath: string,
    logger: LocalLogger,
    onRecovery?: (notice: StorageRecoveryNotice, reason: string) => void,
  ) {
    this.logger = logger;
    this.store = new VersionedJsonStore<HistoryStore>({
      filePath,
      storeName: 'history',
      schema: historyStoreSchema,
      createDefault: () => ({
        schemaVersion: SCHEMA_VERSION,
        entries: [],
        updatedAt: new Date().toISOString(),
      }),
      onRecovery,
    });
  }

  getStore(): VersionedJsonStore<HistoryStore> {
    return this.store;
  }

  async list(): Promise<HistoryEntry[]> {
    const data = await this.store.read();
    return [...data.entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async record(input: {
    type: HistoryEntry['type'];
    listingId?: string | null;
    listingTitle?: string | null;
    summary: string;
  }): Promise<HistoryEntry> {
    const now = new Date().toISOString();
    const entry: HistoryEntry = {
      id: `hst_${crypto.randomUUID().replace(/-/g, '')}`,
      type: input.type,
      listingId: input.listingId ?? null,
      listingTitle: input.listingTitle ? input.listingTitle.slice(0, 120) : null,
      summary: input.summary.slice(0, 400),
      createdAt: now,
    };
    await this.store.update((current) => ({
      ...current,
      entries: [entry, ...current.entries].slice(0, MAX_HISTORY_ENTRIES),
      updatedAt: now,
    }));
    this.logger.info('history', `${entry.type}: ${entry.summary}`);
    return entry;
  }
}
