import type {
  Listing,
  MarketplaceCapabilityKey,
  RepublicationRun,
  SettingsData,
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
  playwrightReady: boolean;
  browserStrategy: string;
  isPackaged: boolean;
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

export interface ControlledBatchSummary {
  batchId: string;
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'failed';
  isControlledTest: boolean;
  totalListings: number;
  completedListings: number;
  failedListings: number;
  manualReviewRequired: number;
  remainingListings: number;
  currentListingTitle: string | null;
  currentOperation: string;
  startedAt: string;
  finishedAt: string | null;
  browserStartupMs: number;
  totalDurationMs: number;
  peakRssBytes: number;
}

export type WorkflowState =
  | 'disconnected'
  | 'connection_pending'
  | 'connected'
  | 'ready'
  | 'executing'
  | 'cancelling'
  | 'completed'
  | 'completed_with_errors'
  | 'cancelled'
  | 'manual_review_required'
  | 'integration_unavailable';

export interface WorkflowConnectionInfo {
  statusLabel: string;
  detail: string;
  connected: boolean;
  authorized: boolean;
  eligibleListingsCount: number | null;
  accountTierNote: string | null;
}

export interface WorkflowProgress {
  currentListingTitle: string | null;
  currentOperation: string;
  completedListings: number;
  failedListings: number;
  manualReviewRequired: number;
  remainingListings: number;
  totalListings: number;
  percentage: number;
}

export interface WorkflowFinalResult {
  outcome: 'completed' | 'completed_with_errors' | 'cancelled' | 'manual_review_required';
  title: string;
  summary: string;
  totalListings: number;
  completedListings: number;
  failedListings: number;
  manualReviewRequired: number;
  cancelledOrUnprocessed: number;
  durationMs: number;
  finishedAt: string;
}

export interface WorkflowSnapshot {
  state: WorkflowState;
  isControlledTestMode: boolean;
  canConnect: boolean;
  canExecute: boolean;
  canCancel: boolean;
  canReset: boolean;
  connection: WorkflowConnectionInfo;
  progress: WorkflowProgress | null;
  result: WorkflowFinalResult | null;
  errorCode: string | null;
  errorMessage: string | null;
  interruptedRecoveryCount: number;
  recoveryNoticeText: string | null;
  updatedAt: string;
}

export interface SellnowwApi {
  system: {
    health: () => Promise<RuntimeHealthStatus>;
  };
  workflow: {
    getState: () => Promise<WorkflowSnapshot>;
    connect: () => Promise<WorkflowSnapshot>;
    startBatch: () => Promise<WorkflowSnapshot>;
    cancelBatch: () => Promise<WorkflowSnapshot>;
    reset: () => Promise<WorkflowSnapshot>;
    onStateChanged: (listener: (snapshot: WorkflowSnapshot) => void) => () => void;
  };
  shell: {
    openWallapop: (url?: string) => Promise<{ opened: boolean; url: string }>;
  };
}

declare global {
  interface Window {
    sellnoww: SellnowwApi;
  }
}
