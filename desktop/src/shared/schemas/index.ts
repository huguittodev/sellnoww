import { z } from 'zod';

export const SCHEMA_VERSION = 1 as const;

export const LISTING_CONDITIONS = [
  'nuevo',
  'como_nuevo',
  'buen_estado',
  'aceptable',
  'para_piezas',
] as const;

export const CONDITION_LABELS: Record<ListingCondition, string> = {
  nuevo: 'Nuevo',
  como_nuevo: 'Como nuevo',
  buen_estado: 'Buen estado',
  aceptable: 'Aceptable',
  para_piezas: 'Para piezas',
};

export const ALLOWED_PHOTO_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const MAX_PHOTO_BYTES = 15 * 1024 * 1024; // 15 MiB
export const MAX_PHOTOS_PER_LISTING = 10;

export const listingConditionSchema = z.enum(LISTING_CONDITIONS);
export type ListingCondition = z.infer<typeof listingConditionSchema>;

export const safeIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/, 'Identificador no válido.');

export const wallapopUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (value) => {
      if (value === '') return true;
      try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'https:') return false;
        const host = parsed.hostname.toLowerCase();
        return host === 'wallapop.com' || host.endsWith('.wallapop.com');
      } catch {
        return false;
      }
    },
    { message: 'La URL debe ser HTTPS y pertenecer a wallapop.com.' },
  );

export const isoTimestampSchema = z.string().refine((val) => !Number.isNaN(Date.parse(val)), {
  message: 'Fecha ISO no válida.',
});

export const reminderTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Formato de hora inválido (usa HH:MM).');

export const relativePhotoPathSchema = z
  .string()
  .min(1)
  .max(260)
  .refine(
    (p) =>
      !p.includes('\0') &&
      !p.startsWith('/') &&
      !p.startsWith('\\') &&
      !/^[a-zA-Z]:/.test(p) &&
      !p.split(/[\\/]/).includes('..'),
    { message: 'Ruta de fotografía no segura.' },
  );

export const listingPhotoSchema = z.object({
  id: safeIdSchema,
  relativePath: relativePhotoPathSchema,
  originalName: z.string().min(1).max(200),
  mimeType: z.enum(ALLOWED_PHOTO_MIME_TYPES),
  byteSize: z.number().int().positive().max(MAX_PHOTO_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  order: z.number().int().nonnegative(),
  addedAt: isoTimestampSchema,
});
export type ListingPhoto = z.infer<typeof listingPhotoSchema>;

export const priceMinorSchema = z
  .number()
  .int('El precio debe guardarse en céntimos enteros.')
  .nonnegative('El precio no puede ser negativo.')
  .max(100_000_000, 'El precio supera el límite permitido.');

export const listingSchema = z.object({
  id: safeIdSchema,
  marketplaceListingId: z.string().trim().max(120).optional().default(''),
  originalUrl: wallapopUrlSchema.default(''),
  title: z.string().trim().min(1, 'El título es obligatorio.').max(120, 'Máximo 120 caracteres.'),
  description: z.string().trim().max(4000, 'Máximo 4.000 caracteres.').default(''),
  priceMinor: priceMinorSchema,
  currency: z.literal('EUR').default('EUR'),
  category: z.string().trim().min(1, 'La categoría es obligatoria.').max(80),
  condition: listingConditionSchema,
  attributes: z.record(z.string().max(60), z.string().max(200)).default({}),
  photos: z.array(listingPhotoSchema).max(MAX_PHOTOS_PER_LISTING).default([]),
  selected: z.boolean().default(false),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});
export type Listing = z.infer<typeof listingSchema>;

export const createListingInputSchema = z.object({
  marketplaceListingId: z.string().trim().max(120).optional().default(''),
  originalUrl: wallapopUrlSchema.optional().default(''),
  title: z.string().trim().min(1, 'El título es obligatorio.').max(120, 'Máximo 120 caracteres.'),
  description: z.string().trim().max(4000, 'Máximo 4.000 caracteres.').optional().default(''),
  priceMinor: priceMinorSchema,
  currency: z.literal('EUR').optional().default('EUR'),
  category: z.string().trim().min(1, 'La categoría es obligatoria.').max(80),
  condition: listingConditionSchema,
  attributes: z.record(z.string().max(60), z.string().max(200)).optional().default({}),
  selected: z.boolean().optional().default(true),
});
export type CreateListingInput = z.input<typeof createListingInputSchema>;

export const updateListingInputSchema = z.object({
  id: safeIdSchema,
  marketplaceListingId: z.string().trim().max(120).optional(),
  originalUrl: wallapopUrlSchema.optional(),
  title: z.string().trim().min(1, 'El título es obligatorio.').max(120).optional(),
  description: z.string().trim().max(4000).optional(),
  priceMinor: priceMinorSchema.optional(),
  category: z.string().trim().min(1).max(80).optional(),
  condition: listingConditionSchema.optional(),
  attributes: z.record(z.string().max(60), z.string().max(200)).optional(),
  selected: z.boolean().optional(),
});
export type UpdateListingInput = z.input<typeof updateListingInputSchema>;

export const toggleSelectionInputSchema = z.object({
  id: safeIdSchema,
  selected: z.boolean(),
});

export const setAllSelectedInputSchema = z.object({
  selected: z.boolean(),
});

export const reorderPhotosInputSchema = z.object({
  listingId: safeIdSchema,
  orderedPhotoIds: z.array(safeIdSchema).max(MAX_PHOTOS_PER_LISTING),
});

export const removePhotoInputSchema = z.object({
  listingId: safeIdSchema,
  photoId: safeIdSchema,
});

export const completePrepInputSchema = z.object({
  listingId: safeIdSchema,
  notes: z.string().trim().max(500).optional().default(''),
});

export const settingsDataSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  reminderTime: reminderTimeSchema.default('09:00'),
  remindersEnabled: z.boolean().default(true),
  lastReminderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  updatedAt: isoTimestampSchema,
});
export type SettingsData = z.infer<typeof settingsDataSchema>;

export const updateSettingsInputSchema = z.object({
  reminderTime: reminderTimeSchema.optional(),
  remindersEnabled: z.boolean().optional(),
  lastReminderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});
export type UpdateSettingsInput = z.input<typeof updateSettingsInputSchema>;

export const listingsStoreSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  items: z.array(listingSchema),
  updatedAt: isoTimestampSchema,
});
export type ListingsStore = z.infer<typeof listingsStoreSchema>;

export const HISTORY_EVENT_TYPES = [
  'assisted_preparation_completed',
  'backup_exported',
  'backup_imported',
] as const;

export const historyEntrySchema = z.object({
  id: safeIdSchema,
  type: z.enum(HISTORY_EVENT_TYPES),
  listingId: safeIdSchema.nullable().default(null),
  listingTitle: z.string().max(120).nullable().default(null),
  summary: z.string().min(1).max(400),
  createdAt: isoTimestampSchema,
});
export type HistoryEntry = z.infer<typeof historyEntrySchema>;

export const historyStoreSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  entries: z.array(historyEntrySchema),
  updatedAt: isoTimestampSchema,
});
export type HistoryStore = z.infer<typeof historyStoreSchema>;

export const backupPhotoBlobSchema = z.object({
  relativePath: relativePhotoPathSchema,
  mimeType: z.enum(ALLOWED_PHOTO_MIME_TYPES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  base64: z.string().min(1),
});

export const backupArchiveSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  app: z.literal('sellnoww-desktop'),
  appVersion: z.string().min(1).max(32),
  exportedAt: isoTimestampSchema,
  settings: settingsDataSchema,
  listings: listingsStoreSchema,
  history: historyStoreSchema,
  photos: z.array(backupPhotoBlobSchema),
});
export type BackupArchive = z.infer<typeof backupArchiveSchema>;

export const openExternalUrlSchema = z.object({
  url: z.string().trim().min(1).max(500).optional(),
});

export const clipboardWriteTextInputSchema = z.object({
  text: z.string().max(10_000, 'El texto supera el tamaño máximo permitido para copiar.'),
});

// Phase 1.3 — Marketplace integration contract & local republication engine
export const MARKETPLACE_CAPABILITY_KEYS = [
  'connectionStatus',
  'capabilityDiscovery',
  'retrieveListings',
  'validateSnapshot',
  'retrievePhotos',
  'publishListing',
  'deleteListing',
  'verifyPublication',
] as const;

export type MarketplaceCapabilityKey = (typeof MARKETPLACE_CAPABILITY_KEYS)[number];

export const REPUBLICATION_STATES = [
  'pending',
  'validating',
  'snapshot_ready',
  'awaiting_authorization',
  'processing',
  'verifying',
  'completed',
  'failed',
  'manual_review_required',
] as const;

export const republicationStateSchema = z.enum(REPUBLICATION_STATES);
export type RepublicationState = z.infer<typeof republicationStateSchema>;

export const ALLOWED_REPUBLICATION_TRANSITIONS: Record<
  RepublicationState,
  readonly RepublicationState[]
> = {
  pending: ['validating', 'awaiting_authorization', 'failed'],
  validating: ['snapshot_ready', 'failed'],
  snapshot_ready: ['processing', 'awaiting_authorization', 'failed'],
  awaiting_authorization: ['failed'],
  processing: ['verifying', 'failed', 'manual_review_required'],
  verifying: ['completed', 'manual_review_required'],
  completed: [],
  failed: [],
  manual_review_required: ['manual_review_required'],
};

export const listingSnapshotSchema = z.object({
  listingId: safeIdSchema,
  marketplaceListingId: z.string().max(120).default(''),
  originalUrl: wallapopUrlSchema.default(''),
  title: z.string().min(1).max(120),
  description: z.string().max(4000),
  priceMinor: priceMinorSchema,
  currency: z.literal('EUR'),
  category: z.string().min(1).max(80),
  condition: listingConditionSchema,
  attributes: z.record(z.string().max(60), z.string().max(200)),
  photos: z.array(listingPhotoSchema).max(MAX_PHOTOS_PER_LISTING),
  capturedAt: isoTimestampSchema,
});
export type ListingSnapshot = z.infer<typeof listingSnapshotSchema>;

export const republicationRunSchema = z.object({
  id: safeIdSchema,
  providerId: z.string().min(1).max(64),
  mode: z.enum(['simulated', 'real']),
  isSimulated: z.boolean(),
  listingId: safeIdSchema,
  listingTitle: z.string().max(120),
  idempotencyKey: z.string().min(1).max(200),
  state: republicationStateSchema,
  stateHistory: z.array(
    z.object({
      state: republicationStateSchema,
      timestamp: isoTimestampSchema,
      detail: z.string().max(300).optional(),
    }),
  ),
  snapshot: listingSnapshotSchema.nullable().default(null),
  newMarketplaceListingId: z.string().max(120).nullable().default(null),
  errorCode: z.string().max(80).nullable().default(null),
  errorMessage: z.string().max(400).nullable().default(null),
  manualReviewResolvedAt: isoTimestampSchema.nullable().default(null),
  manualReviewNote: z.string().max(400).nullable().default(null),
  startedAt: isoTimestampSchema,
  verifiedAt: isoTimestampSchema.nullable().default(null),
  finishedAt: isoTimestampSchema.nullable().default(null),
  updatedAt: isoTimestampSchema,
});
export type RepublicationRun = z.infer<typeof republicationRunSchema>;

export const republicationStoreSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  runs: z.array(republicationRunSchema),
  updatedAt: isoTimestampSchema,
});
export type RepublicationStore = z.infer<typeof republicationStoreSchema>;

export const runSimulatedInputSchema = z.object({
  listingIds: z.array(safeIdSchema).min(1).max(50),
});

export const attemptRealInputSchema = z.object({
  listingId: safeIdSchema,
});

export const resolveManualReviewInputSchema = z.object({
  runId: safeIdSchema,
  note: z.string().trim().max(400).optional().default(''),
});

// Phase 1.7.1 — Browser-assisted sequential republication workflow
export const ASSISTED_BATCH_STATUSES = [
  'active',
  'completed',
  'completed_with_errors',
  'cancelled',
  'manual_review_required',
] as const;

export const assistedBatchStatusSchema = z.enum(ASSISTED_BATCH_STATUSES);
export type AssistedBatchStatus = z.infer<typeof assistedBatchStatusSchema>;

export const ASSISTED_ITEM_STATUSES = [
  'pending',
  'completed',
  'failed',
  'skipped',
  'manual_review_required',
  'cancelled',
] as const;

export const assistedBatchItemStatusSchema = z.enum(ASSISTED_ITEM_STATUSES);
export type AssistedBatchItemStatus = z.infer<typeof assistedBatchItemStatusSchema>;

export const assistedBatchItemStepSchema = z.enum(['publish', 'remove_original']);
export type AssistedBatchItemStep = z.infer<typeof assistedBatchItemStepSchema>;

export const assistedBatchItemSchema = z.object({
  itemId: safeIdSchema,
  listingId: safeIdSchema,
  status: assistedBatchItemStatusSchema,
  step: assistedBatchItemStepSchema.default('publish'),
  snapshot: listingSnapshotSchema,
  snapshotVerified: z.boolean(),
  userPublishedConfirmedAt: isoTimestampSchema.nullable().default(null),
  resolvedAt: isoTimestampSchema.nullable().default(null),
  reason: z.string().max(400).nullable().default(null),
});
export type AssistedBatchItem = z.infer<typeof assistedBatchItemSchema>;

export const assistedBatchSessionSchema = z.object({
  batchId: safeIdSchema,
  status: assistedBatchStatusSchema,
  items: z.array(assistedBatchItemSchema),
  currentIndex: z.number().int().nonnegative(),
  startedAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  finishedAt: isoTimestampSchema.nullable().default(null),
});
export type AssistedBatchSession = z.infer<typeof assistedBatchSessionSchema>;

export const assistedBatchStoreSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  activeBatch: assistedBatchSessionSchema.nullable().default(null),
  recentBatches: z.array(assistedBatchSessionSchema).max(50).default([]),
  updatedAt: isoTimestampSchema,
});
export type AssistedBatchStore = z.infer<typeof assistedBatchStoreSchema>;

export const resolveAssistedItemInputSchema = z.object({
  itemId: safeIdSchema,
  outcome: z.enum(['completed', 'failed', 'skipped', 'manual_review_required']),
  reason: z.string().trim().max(400).optional().default(''),
});
export type ResolveAssistedItemInput = z.input<typeof resolveAssistedItemInputSchema>;

export const advanceAssistedStepInputSchema = z.object({
  itemId: safeIdSchema,
});

/**
 * Safely parses a user-entered EUR decimal string (supports "12,50" or "12.50")
 * into exact integer minor units (cents). Never uses binary float rounding silently.
 */
export function parseEurToMinorUnits(raw: string): number | null {
  const normalized = raw.trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return null;
  }
  const [whole, frac = ''] = normalized.split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 100_000_000) {
    return null;
  }
  return cents;
}

export function formatMinorUnitsEur(priceMinor: number): string {
  const value = priceMinor / 100;
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
  }).format(value);
}
