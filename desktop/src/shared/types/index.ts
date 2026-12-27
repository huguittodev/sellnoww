import type {
  AssistedBatchItemStatus,
  AssistedBatchItemStep,
  CreateListingInput,
  Listing,
  ListingSnapshot,
  MarketplaceCapabilityKey,
  RepublicationRun,
  ResolveAssistedItemInput,
  SettingsData,
  UpdateListingInput,
} from '../schemas';

export type {
  AssistedBatchItem,
  AssistedBatchItemStatus,
  AssistedBatchItemStep,
  AssistedBatchSession,
  AssistedBatchStatus,
  CreateListingInput,
  HistoryEntry,
  Listing,
  ListingCondition,
  ListingPhoto,
  ListingSnapshot,
  MarketplaceCapabilityKey,
  RepublicationRun,
  RepublicationState,
  ResolveAssistedItemInput,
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
  | 'browser_opened'
  | 'connected'
  | 'ready'
  | 'executing'
  | 'assisted_executing'
  | 'cancelling'
  | 'completed'
  | 'completed_with_errors'
  | 'cancelled'
  | 'manual_review_required'
  | 'integration_unavailable';

export type VerificationKind =
  | 'none'
  | 'awaiting_user_confirmation'
  | 'user_confirmed'
  | 'controlled_test_verified';

export interface WorkflowConnectionInfo {
  statusLabel: string;
  detail: string;
  connected: boolean;
  authorized: boolean;
  verificationKind: VerificationKind;
  modeLabel: string;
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

export interface WorkflowIssueItem {
  listingId: string;
  listingTitle: string;
  status: 'failed' | 'skipped' | 'manual_review_required' | 'cancelled';
  reason: string;
}

export interface WorkflowFinalResult {
  mode: 'assisted' | 'controlled_test';
  outcome: 'completed' | 'completed_with_errors' | 'cancelled' | 'manual_review_required';
  title: string;
  summary: string;
  totalListings: number;
  completedListings: number;
  failedListings: number;
  skippedListings: number;
  manualReviewRequired: number;
  cancelledOrUnprocessed: number;
  issues: WorkflowIssueItem[];
  durationMs: number;
  finishedAt: string;
}

export interface AssistedItemView {
  itemId: string;
  listingId: string;
  status: AssistedBatchItemStatus;
  step: AssistedBatchItemStep;
  snapshot: ListingSnapshot;
  snapshotVerified: boolean;
  userPublishedConfirmedAt: string | null;
  reason: string | null;
}

export interface AssistedBatchView {
  batchId: string;
  totalListings: number;
  currentPosition: number;
  completedCount: number;
  failedCount: number;
  skippedCount: number;
  manualReviewCount: number;
  pendingCount: number;
  percentage: number;
  currentItem: AssistedItemView | null;
}

export interface InterruptedAssistedBatchInfo {
  batchId: string;
  completedCount: number;
  remainingCount: number;
  totalCount: number;
  startedAt: string;
}

export interface WorkflowSnapshot {
  state: WorkflowState;
  isControlledTestMode: boolean;
  canConnect: boolean;
  canExecute: boolean;
  canCancel: boolean;
  canReset: boolean;
  preparedListingsCount: number;
  selectedListingsCount: number;
  connection: WorkflowConnectionInfo;
  progress: WorkflowProgress | null;
  assistedBatch: AssistedBatchView | null;
  interruptedAssistedBatch: InterruptedAssistedBatchInfo | null;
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
    confirmBrowserReady: () => Promise<WorkflowSnapshot>;
    disconnect: () => Promise<WorkflowSnapshot>;
    startBatch: () => Promise<WorkflowSnapshot>;
    advanceAssistedStep: (itemId: string) => Promise<WorkflowSnapshot>;
    resolveAssistedItem: (input: ResolveAssistedItemInput) => Promise<WorkflowSnapshot>;
    resumeAssistedBatch: () => Promise<WorkflowSnapshot>;
    discardInterruptedBatch: () => Promise<WorkflowSnapshot>;
    cancelBatch: () => Promise<WorkflowSnapshot>;
    reset: () => Promise<WorkflowSnapshot>;
    onStateChanged: (listener: (snapshot: WorkflowSnapshot) => void) => () => void;
  };
  listings: {
    list: () => Promise<Listing[]>;
    create: (input: CreateListingInput) => Promise<Listing>;
    update: (input: UpdateListingInput) => Promise<Listing>;
    delete: (id: string) => Promise<{ deleted: boolean }>;
    toggleSelected: (id: string, selected: boolean) => Promise<Listing>;
    addPhotos: (listingId: string) => Promise<PhotoActionResult>;
    reorderPhotos: (listingId: string, orderedPhotoIds: string[]) => Promise<Listing>;
    removePhoto: (listingId: string, photoId: string) => Promise<Listing>;
    openPhotoFolder: (listingId: string) => Promise<{ opened: boolean }>;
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
}

declare global {
  interface Window {
    sellnoww: SellnowwApi;
  }
}
