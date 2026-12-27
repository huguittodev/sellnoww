import {
  SCHEMA_VERSION,
  settingsDataSchema,
  updateSettingsInputSchema,
  type SettingsData,
  type UpdateSettingsInput,
} from '@shared/schemas';
import type { StorageRecoveryNotice } from '@shared/types';
import { VersionedJsonStore } from '../storage/jsonStore';
import type { LocalLogger } from './logger';

export class SettingsService {
  private readonly store: VersionedJsonStore<SettingsData>;
  private readonly logger: LocalLogger;

  constructor(
    filePath: string,
    logger: LocalLogger,
    onRecovery?: (notice: StorageRecoveryNotice, reason: string) => void,
  ) {
    this.logger = logger;
    this.store = new VersionedJsonStore<SettingsData>({
      filePath,
      storeName: 'settings',
      schema: settingsDataSchema,
      createDefault: () => ({
        schemaVersion: SCHEMA_VERSION,
        reminderTime: '09:00',
        remindersEnabled: true,
        lastReminderDate: null,
        updatedAt: new Date().toISOString(),
      }),
      onRecovery,
    });
  }

  getStore(): VersionedJsonStore<SettingsData> {
    return this.store;
  }

  async get(): Promise<SettingsData> {
    return this.store.read();
  }

  async update(rawInput: UpdateSettingsInput): Promise<SettingsData> {
    const input = updateSettingsInputSchema.parse(rawInput);
    const now = new Date().toISOString();
    const next = await this.store.update((current) => ({
      ...current,
      ...(input.reminderTime !== undefined ? { reminderTime: input.reminderTime } : {}),
      ...(input.remindersEnabled !== undefined ? { remindersEnabled: input.remindersEnabled } : {}),
      ...(input.lastReminderDate !== undefined ? { lastReminderDate: input.lastReminderDate } : {}),
      updatedAt: now,
    }));
    this.logger.info('settings', 'Ajustes locales actualizados.');
    return next;
  }
}
