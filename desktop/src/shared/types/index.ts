import type {
  CreateListingInput,
  HistoryEntry,
  Listing,
  MarketplaceCapabilityKey,
  RepublicationRun,
  SettingsData,
  UpdateListingInput,
  UpdateSettingsInput,
} from '../schemas';

export type {
  CreateListingInput,
  HistoryEntry,
  Listing,
  ListingCondition,
  ListingPhoto,
  ListingSnapshot,
  MarketplaceCapabilityKey,
  RepublicationRun,
  RepublicationState,
  SettingsData,
  UpdateListingInput,
  UpdateSettingsInput,
} from '../schemas';

export interface AppSettingsInfo extends SettingsData {
  dataDir: string;
  photosDir: string;
  backupsDir: string;
  appVersion: string;
}

export interface BackupResult {
  canceled: boolean;
  filePath?: string;
  listingCount?: number;
  photoCount?: number;
}

export interface ImportBackupResult {
  canceled: boolean;
  filePath?: string;
  listingCount?: number;
  photoCount?: number;
  historyCount?: number;
}

export interface PhotoActionResult {
  listing: Listing;
  addedCount: number;
  rejectedReasons: string[];
}

export interface StorageRecoveryNotice {
  store: string;
  backupPath: string;
  timestamp: string;
}

export interface RuntimeHealthStatus {
  ok: boolean;
  appVersion: string;
  storageReady: boolean;
  dataDir: string;
  checkedAt: string;
}

export interface MarketplaceCapabilityStatus {
  supported: boolean;
  authorized: boolean;
  reason?: string;
}

export interface MarketplaceProviderStatus {
  providerId: string;
  displayName: string;
  mode: 'simulated' | 'real';
  isSimulated: boolean;
  connected: boolean;
  authorized: boolean;
  accountTierNote: string;
  capabilities: Record<MarketplaceCapabilityKey, MarketplaceCapabilityStatus>;
}

export interface RepublicationExecutionResponse {
  ok: boolean;
  run: RepublicationRun;
  code?: string;
  message: string;
}

export interface SellnowwApi {
  listings: {
    list: () => Promise<Listing[]>;
    create: (input: CreateListingInput) => Promise<Listing>;
    update: (input: UpdateListingInput) => Promise<Listing>;
    delete: (id: string) => Promise<{ deleted: boolean }>;
    toggleSelected: (id: string, selected: boolean) => Promise<Listing>;
    setAllSelected: (selected: boolean) => Promise<Listing[]>;
    addPhotos: (listingId: string) => Promise<PhotoActionResult>;
    reorderPhotos: (listingId: string, orderedPhotoIds: string[]) => Promise<Listing>;
    removePhoto: (listingId: string, photoId: string) => Promise<Listing>;
    openPhotoFolder: (listingId: string) => Promise<{ opened: boolean }>;
  };
  photos: {
    add: (listingId: string) => Promise<PhotoActionResult>;
    reorder: (listingId: string, orderedPhotoIds: string[]) => Promise<Listing>;
    remove: (listingId: string, photoId: string) => Promise<Listing>;
    openFolder: (listingId: string) => Promise<{ opened: boolean }>;
  };
  history: {
    list: () => Promise<HistoryEntry[]>;
    completeAssistedPreparation: (listingId: string, notes?: string) => Promise<HistoryEntry>;
  };
  settings: {
    get: () => Promise<AppSettingsInfo>;
    update: (input: UpdateSettingsInput) => Promise<AppSettingsInfo>;
    openDataFolder: () => Promise<{ opened: boolean }>;
    exportBackup: () => Promise<BackupResult>;
    importBackup: () => Promise<ImportBackupResult>;
    getRecoveryNotices: () => Promise<StorageRecoveryNotice[]>;
  };
  backup: {
    export: () => Promise<BackupResult>;
    import: () => Promise<ImportBackupResult>;
  };
  clipboard: {
    writeText: (text: string) => Promise<{ copied: boolean }>;
  };
  shell: {
    openWallapop: (url?: string) => Promise<{ opened: boolean; url: string }>;
  };
  system: {
    health: () => Promise<RuntimeHealthStatus>;
  };
  republication: {
    getProvidersStatus: () => Promise<MarketplaceProviderStatus[]>;
    listRuns: () => Promise<RepublicationRun[]>;
    runSimulated: (listingIds: string[]) => Promise<RepublicationExecutionResponse[]>;
    attemptReal: (listingId: string) => Promise<RepublicationExecutionResponse>;
    resolveManualReview: (runId: string, note?: string) => Promise<RepublicationRun>;
  };
}

declare global {
  interface Window {
    sellnoww: SellnowwApi;
  }
}
