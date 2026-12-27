import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SCHEMA_VERSION,
  assistedBatchStoreSchema,
  type AssistedBatchItem,
  type AssistedBatchSession,
  type AssistedBatchStore,
  type Listing,
  type ListingSnapshot,
  type ResolveAssistedItemInput,
} from '@shared/schemas';
import type {
  AssistedBatchView,
  InterruptedAssistedBatchInfo,
  StorageRecoveryNotice,
  WorkflowFinalResult,
  WorkflowIssueItem,
  WorkflowProgress,
  WorkflowSnapshot,
  WorkflowState,
} from '@shared/types';
import { BrowserAutomationService } from '../automation/browserService';
import { FixtureBrowserProvider } from '../automation/fixtureBrowserProvider';
import type { MarketplaceProvider } from '../marketplace/contract';
import { DEFAULT_WALLAPOP_URL, validateWallapopExternalUrl } from '../security';
import { VersionedJsonStore } from '../storage/jsonStore';
import { buildStoragePaths, ensureStorageDirs, type AppStoragePaths } from '../storage/paths';
import type { BatchExecutionService, BatchSummary } from './batchExecutionService';
import type { HistoryService } from './historyService';
import { ListingService } from './listingService';
import type { LocalLogger } from './logger';
import { PhotoService } from './photoService';
import { RepublicationEngine } from './republicationEngine';

const MAX_RECENT_ASSISTED_BATCHES = 30;

export interface ControlledTestModeConfig {
  isPackaged: boolean;
  env?: NodeJS.ProcessEnv;
}

/**
 * Strictly determines whether isolated local controlled test mode may activate.
 * Packaged production builds NEVER allow test mode regardless of environment variables.
 */
export function isControlledTestModeEnabled(config: ControlledTestModeConfig): boolean {
  if (config.isPackaged) {
    return false;
  }
  const env = config.env ?? process.env;
  return env.SELLNOWW_ENABLE_CONTROLLED_TEST === '1';
}

function validateLoopbackFixtureUrl(rawUrl: string | undefined): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    throw new Error('FIXTURE_NOT_CONFIGURED: No se ha configurado la URL del entorno de pruebas local.');
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('FIXTURE_INVALID_URL: La URL del entorno de pruebas debe usar HTTP o HTTPS.');
  }
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new Error('FIXTURE_INVALID_HOST: El entorno de pruebas solo acepta direcciones locales (127.0.0.1).');
  }
  return parsed.origin;
}

function parseItemDelayMs(env: NodeJS.ProcessEnv): number {
  const raw = env.SELLNOWW_TEST_ITEM_DELAY_MS;
  if (!raw) return 0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(2000, Math.round(parsed));
}

function cloneSnapshot(snapshot: WorkflowSnapshot): WorkflowSnapshot {
  return {
    ...snapshot,
    connection: { ...snapshot.connection },
    progress: snapshot.progress ? { ...snapshot.progress } : null,
    assistedBatch: snapshot.assistedBatch
      ? {
          ...snapshot.assistedBatch,
          currentItem: snapshot.assistedBatch.currentItem
            ? {
                ...snapshot.assistedBatch.currentItem,
                snapshot: {
                  ...snapshot.assistedBatch.currentItem.snapshot,
                  attributes: { ...snapshot.assistedBatch.currentItem.snapshot.attributes },
                  photos: snapshot.assistedBatch.currentItem.snapshot.photos.map((p) => ({ ...p })),
                },
              }
            : null,
        }
      : null,
    interruptedAssistedBatch: snapshot.interruptedAssistedBatch
      ? { ...snapshot.interruptedAssistedBatch }
      : null,
    result: snapshot.result
      ? {
          ...snapshot.result,
          issues: snapshot.result.issues.map((i) => ({ ...i })),
        }
      : null,
  };
}

function computeProgress(summary: BatchSummary): WorkflowProgress {
  const total = summary.totalListings;
  const processed =
    summary.completedListings + summary.failedListings + summary.manualReviewRequired;
  const percentage = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
  return {
    currentListingTitle: summary.currentListingTitle,
    currentOperation: summary.currentOperation,
    completedListings: summary.completedListings,
    failedListings: summary.failedListings,
    manualReviewRequired: summary.manualReviewRequired,
    remainingListings: summary.remainingListings,
    totalListings: total,
    percentage,
  };
}

function buildControlledFinalResult(summary: BatchSummary): WorkflowFinalResult {
  const cancelledOrUnprocessed = Math.max(
    0,
    summary.totalListings -
      summary.completedListings -
      summary.failedListings -
      summary.manualReviewRequired,
  );
  const issues: WorkflowIssueItem[] = summary.results
    .filter((r) => !r.ok)
    .map((r) => ({
      listingId: r.run.listingId,
      listingTitle: r.run.listingTitle,
      status:
        r.run.state === 'manual_review_required'
          ? ('manual_review_required' as const)
          : ('failed' as const),
      reason: r.message || r.run.errorMessage || 'Error en la ejecución.',
    }));

  if (summary.status === 'cancelled') {
    return {
      mode: 'controlled_test',
      outcome: 'cancelled',
      title: 'Ejecución cancelada',
      summary:
        summary.completedListings > 0
          ? `Se detuvo el proceso de forma segura tras completar ${summary.completedListings} de ${summary.totalListings} anuncios.`
          : 'Se detuvo el proceso de forma segura antes de completar anuncios.',
      totalListings: summary.totalListings,
      completedListings: summary.completedListings,
      failedListings: summary.failedListings,
      skippedListings: 0,
      manualReviewRequired: summary.manualReviewRequired,
      cancelledOrUnprocessed,
      issues,
      durationMs: summary.totalDurationMs,
      finishedAt: summary.finishedAt ?? new Date().toISOString(),
    };
  }

  if (summary.manualReviewRequired > 0) {
    return {
      mode: 'controlled_test',
      outcome: 'manual_review_required',
      title: 'Revisión manual requerida',
      summary: `${summary.manualReviewRequired} anuncio(s) quedaron en revisión manual para evitar duplicados. Revisa el estado antes de reintentar.`,
      totalListings: summary.totalListings,
      completedListings: summary.completedListings,
      failedListings: summary.failedListings,
      skippedListings: 0,
      manualReviewRequired: summary.manualReviewRequired,
      cancelledOrUnprocessed,
      issues,
      durationMs: summary.totalDurationMs,
      finishedAt: summary.finishedAt ?? new Date().toISOString(),
    };
  }

  if (summary.failedListings > 0 || summary.status === 'failed') {
    return {
      mode: 'controlled_test',
      outcome: 'completed_with_errors',
      title: 'Completado con incidencias',
      summary:
        summary.totalListings > 0
          ? `Se completaron ${summary.completedListings} de ${summary.totalListings} anuncios. ${summary.failedListings} anuncio(s) fallaron.`
          : summary.currentOperation || 'No se pudieron procesar los anuncios.',
      totalListings: summary.totalListings,
      completedListings: summary.completedListings,
      failedListings: summary.failedListings,
      skippedListings: 0,
      manualReviewRequired: summary.manualReviewRequired,
      cancelledOrUnprocessed,
      issues,
      durationMs: summary.totalDurationMs,
      finishedAt: summary.finishedAt ?? new Date().toISOString(),
    };
  }

  if (summary.totalListings === 0) {
    return {
      mode: 'controlled_test',
      outcome: 'completed_with_errors',
      title: 'No hay anuncios elegibles',
      summary: 'No se encontraron anuncios disponibles para republicar.',
      totalListings: 0,
      completedListings: 0,
      failedListings: 0,
      skippedListings: 0,
      manualReviewRequired: 0,
      cancelledOrUnprocessed: 0,
      issues: [],
      durationMs: summary.totalDurationMs,
      finishedAt: summary.finishedAt ?? new Date().toISOString(),
    };
  }

  return {
    mode: 'controlled_test',
    outcome: 'completed',
    title: 'Republicación completada',
    summary: `Todos tus anuncios (${summary.completedListings} de ${summary.totalListings}) se republicaron correctamente.`,
    totalListings: summary.totalListings,
    completedListings: summary.completedListings,
    failedListings: summary.failedListings,
    skippedListings: 0,
    manualReviewRequired: summary.manualReviewRequired,
    cancelledOrUnprocessed: 0,
    issues: [],
    durationMs: summary.totalDurationMs,
    finishedAt: summary.finishedAt ?? new Date().toISOString(),
  };
}

function buildAssistedView(session: AssistedBatchSession): AssistedBatchView {
  const total = session.items.length;
  let completedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let manualReviewCount = 0;
  let pendingCount = 0;
  for (const item of session.items) {
    if (item.status === 'completed') completedCount += 1;
    else if (item.status === 'failed') failedCount += 1;
    else if (item.status === 'skipped') skippedCount += 1;
    else if (item.status === 'manual_review_required') manualReviewCount += 1;
    else if (item.status === 'pending') pendingCount += 1;
  }
  const processed = completedCount + failedCount + skippedCount + manualReviewCount;
  const percentage = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
  const nextIdx = session.items.findIndex((i) => i.status === 'pending');
  const activeItem = nextIdx >= 0 ? session.items[nextIdx] : null;

  return {
    batchId: session.batchId,
    totalListings: total,
    currentPosition: nextIdx >= 0 ? nextIdx + 1 : total,
    completedCount,
    failedCount,
    skippedCount,
    manualReviewCount,
    pendingCount,
    percentage,
    currentItem: activeItem
      ? {
          itemId: activeItem.itemId,
          listingId: activeItem.listingId,
          status: activeItem.status,
          step: activeItem.step,
          snapshot: {
            ...activeItem.snapshot,
            attributes: { ...activeItem.snapshot.attributes },
            photos: activeItem.snapshot.photos.map((p) => ({ ...p })),
          },
          snapshotVerified: activeItem.snapshotVerified,
          userPublishedConfirmedAt: activeItem.userPublishedConfirmedAt,
          reason: activeItem.reason,
        }
      : null,
  };
}

function buildAssistedFinalResult(session: AssistedBatchSession): WorkflowFinalResult {
  let completed = 0;
  let failed = 0;
  let skipped = 0;
  let manualReview = 0;
  let cancelled = 0;
  const issues: WorkflowIssueItem[] = [];

  for (const item of session.items) {
    if (item.status === 'completed') {
      completed += 1;
    } else if (item.status === 'failed') {
      failed += 1;
      issues.push({
        listingId: item.listingId,
        listingTitle: item.snapshot.title,
        status: 'failed',
        reason: item.reason || 'Error validando o preparando el anuncio.',
      });
    } else if (item.status === 'skipped') {
      skipped += 1;
      issues.push({
        listingId: item.listingId,
        listingTitle: item.snapshot.title,
        status: 'skipped',
        reason: item.reason || 'Omitido por el usuario.',
      });
    } else if (item.status === 'manual_review_required') {
      manualReview += 1;
      issues.push({
        listingId: item.listingId,
        listingTitle: item.snapshot.title,
        status: 'manual_review_required',
        reason: item.reason || 'Marcado para revisión manual.',
      });
    } else {
      cancelled += 1;
      issues.push({
        listingId: item.listingId,
        listingTitle: item.snapshot.title,
        status: 'cancelled',
        reason: item.reason || 'Sin procesar por cancelación.',
      });
    }
  }

  const total = session.items.length;
  const finishedAt = session.finishedAt ?? new Date().toISOString();
  const durationMs = Math.max(0, Date.parse(finishedAt) - Date.parse(session.startedAt));
  const cancelledOrUnprocessed = skipped + cancelled;

  if (session.status === 'cancelled') {
    return {
      mode: 'assisted',
      outcome: 'cancelled',
      title: 'Republicación asistida cancelada',
      summary: `Confirmaste ${completed} de ${total} anuncios antes de detener el proceso. No se realizaron acciones automáticas en Wallapop.`,
      totalListings: total,
      completedListings: completed,
      failedListings: failed,
      skippedListings: skipped,
      manualReviewRequired: manualReview,
      cancelledOrUnprocessed,
      issues,
      durationMs,
      finishedAt,
    };
  }

  if (manualReview > 0) {
    return {
      mode: 'assisted',
      outcome: 'manual_review_required',
      title: 'Revisión manual requerida',
      summary: `${manualReview} anuncio(s) quedaron pendientes de revisión manual. Los resultados reflejan únicamente tu confirmación.`,
      totalListings: total,
      completedListings: completed,
      failedListings: failed,
      skippedListings: skipped,
      manualReviewRequired: manualReview,
      cancelledOrUnprocessed,
      issues,
      durationMs,
      finishedAt,
    };
  }

  if (failed > 0 || skipped > 0) {
    return {
      mode: 'assisted',
      outcome: 'completed_with_errors',
      title: 'Proceso asistido con incidencias',
      summary: `Confirmaste ${completed} de ${total} anuncios. Revisa los anuncios fallidos u omitidos abajo.`,
      totalListings: total,
      completedListings: completed,
      failedListings: failed,
      skippedListings: skipped,
      manualReviewRequired: manualReview,
      cancelledOrUnprocessed,
      issues,
      durationMs,
      finishedAt,
    };
  }

  return {
    mode: 'assisted',
    outcome: 'completed',
    title: 'Republicación asistida completada',
    summary: `Confirmaste manualmente ${completed} de ${total} anuncios. Sellnoww no realiza verificación automática en Wallapop.`,
    totalListings: total,
    completedListings: completed,
    failedListings: failed,
    skippedListings: skipped,
    manualReviewRequired: manualReview,
    cancelledOrUnprocessed: 0,
    issues: [],
    durationMs,
    finishedAt,
  };
}

function classifyErrorCode(message: string): string {
  const match = /^([A-Z0-9_]+):/.exec(message);
  return match ? match[1] : 'UNKNOWN_ERROR';
}

function stripErrorCode(message: string): string {
  return message.replace(/^[A-Z0-9_]+:\s*/, '');
}

function buildListingSnapshot(listing: Listing, capturedAt: string): ListingSnapshot {
  return {
    listingId: listing.id,
    marketplaceListingId: listing.marketplaceListingId,
    originalUrl: listing.originalUrl,
    title: listing.title,
    description: listing.description,
    priceMinor: listing.priceMinor,
    currency: listing.currency,
    category: listing.category,
    condition: listing.condition,
    attributes: { ...listing.attributes },
    photos: [...listing.photos].sort((a, b) => a.order - b.order).map((p) => ({ ...p })),
    capturedAt,
  };
}

export interface WorkflowServiceDeps {
  isPackaged: boolean;
  paths: AppStoragePaths;
  wallapopProvider: MarketplaceProvider;
  batchExecutionService: BatchExecutionService;
  listingService: ListingService;
  photoService: PhotoService;
  historyService: HistoryService;
  logger: LocalLogger;
  openExternalUrl?: (url: string) => Promise<void>;
  interruptedRecoveryCount?: number;
  onRecovery?: (notice: StorageRecoveryNotice, reason: string) => void;
  env?: NodeJS.ProcessEnv;
}

/**
 * Authoritative main-process workflow state machine supporting:
 * 1. Practical browser-assisted republication for free Wallapop accounts
 *    (user-confirmed readiness, immutable SHA-256 validated snapshots,
 *    persistent sequential batch with resume/cancel).
 * 2. Isolated loopback Playwright controlled test mode (never enabled in
 *    packaged production builds).
 */
export class WorkflowService {
  private readonly isControlledTestMode: boolean;
  private readonly env: NodeJS.ProcessEnv;
  private readonly paths: AppStoragePaths;
  private readonly wallapopProvider: MarketplaceProvider;
  private readonly batchExecutionService: BatchExecutionService;
  private readonly listingService: ListingService;
  private readonly photoService: PhotoService;
  private readonly historyService: HistoryService;
  private readonly logger: LocalLogger;
  private readonly openExternalUrl: (url: string) => Promise<void>;
  private readonly assistedStore: VersionedJsonStore<AssistedBatchStore>;
  private readonly listeners = new Set<(snapshot: WorkflowSnapshot) => void>();
  private executingLock = false;
  private connectingLock = false;
  private connectedEligibleCount: number | null = null;
  private activeAssistedSession: AssistedBatchSession | null = null;
  private snapshot: WorkflowSnapshot;

  constructor(deps: WorkflowServiceDeps) {
    this.env = deps.env ?? process.env;
    this.isControlledTestMode = isControlledTestModeEnabled({
      isPackaged: deps.isPackaged,
      env: this.env,
    });
    this.paths = deps.paths;
    this.wallapopProvider = deps.wallapopProvider;
    this.batchExecutionService = deps.batchExecutionService;
    this.listingService = deps.listingService;
    this.photoService = deps.photoService;
    this.historyService = deps.historyService;
    this.logger = deps.logger;
    this.openExternalUrl =
      deps.openExternalUrl ??
      (async () => {
        throw new Error('EXTERNAL_BROWSER_UNAVAILABLE: No hay lanzador de navegador configurado.');
      });

    this.assistedStore = new VersionedJsonStore<AssistedBatchStore>({
      filePath: deps.paths.assistedBatchFile,
      storeName: 'assisted-batch',
      schema: assistedBatchStoreSchema,
      createDefault: () => ({
        schemaVersion: SCHEMA_VERSION,
        activeBatch: null,
        recentBatches: [],
        updatedAt: new Date().toISOString(),
      }),
      onRecovery: deps.onRecovery,
    });

    const recovered = deps.interruptedRecoveryCount ?? 0;
    this.snapshot = {
      state: 'disconnected',
      isControlledTestMode: this.isControlledTestMode,
      canConnect: true,
      canExecute: false,
      canCancel: false,
      canReset: false,
      preparedListingsCount: 0,
      selectedListingsCount: 0,
      connection: {
        statusLabel: 'No conectado',
        detail: this.isControlledTestMode
          ? 'Inicia sesión en el entorno de pruebas para comprobar tus anuncios.'
          : 'Abre Wallapop en tu navegador para iniciar sesión manualmente.',
        connected: false,
        authorized: false,
        verificationKind: 'none',
        modeLabel: this.isControlledTestMode
          ? 'Entorno de pruebas controlado'
          : 'Modo asistido (cuenta gratuita)',
        eligibleListingsCount: null,
        accountTierNote: null,
      },
      progress: null,
      assistedBatch: null,
      interruptedAssistedBatch: null,
      result: null,
      errorCode: null,
      errorMessage: null,
      interruptedRecoveryCount: recovered,
      recoveryNoticeText:
        recovered > 0
          ? `Se recuperaron ${recovered} ejecución(es) interrumpida(s) y quedaron marcadas para revisión manual.`
          : null,
      updatedAt: new Date().toISOString(),
    };
  }

  async initialize(): Promise<WorkflowSnapshot> {
    const [listings, store] = await Promise.all([
      this.listingService.list(),
      this.assistedStore.read(),
    ]);
    const preparedCount = listings.length;
    const selectedCount = listings.filter((l) => l.selected).length;

    let interrupted: InterruptedAssistedBatchInfo | null = null;
    if (store.activeBatch && store.activeBatch.status === 'active') {
      const completed = store.activeBatch.items.filter((i) => i.status === 'completed').length;
      const remaining = store.activeBatch.items.filter((i) => i.status === 'pending').length;
      if (remaining > 0) {
        interrupted = {
          batchId: store.activeBatch.batchId,
          completedCount: completed,
          remainingCount: remaining,
          totalCount: store.activeBatch.items.length,
          startedAt: store.activeBatch.startedAt,
        };
      }
    }

    return this.setState(this.snapshot.state, {
      preparedListingsCount: preparedCount,
      selectedListingsCount: selectedCount,
      interruptedAssistedBatch: interrupted,
    });
  }

  async syncListingCounts(): Promise<WorkflowSnapshot> {
    const listings = await this.listingService.list();
    const preparedCount = listings.length;
    const selectedCount = listings.filter((l) => l.selected).length;
    const canExecute = this.computeCanExecute(this.snapshot.state, selectedCount);
    return this.setState(this.snapshot.state, {
      preparedListingsCount: preparedCount,
      selectedListingsCount: selectedCount,
      canExecute,
    });
  }

  isTestMode(): boolean {
    return this.isControlledTestMode;
  }

  getSnapshot(): WorkflowSnapshot {
    return cloneSnapshot(this.snapshot);
  }

  onStateChange(listener: (snapshot: WorkflowSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private computeCanExecute(state: WorkflowState, selectedCount: number): boolean {
    if (this.isControlledTestMode) {
      return state === 'connected' || state === 'ready';
    }
    return (state === 'connected' || state === 'ready') && selectedCount > 0;
  }

  private setState(
    nextState: WorkflowState,
    patch: Partial<Omit<WorkflowSnapshot, 'state' | 'isControlledTestMode' | 'updatedAt'>> = {},
  ): WorkflowSnapshot {
    const selectedCount = patch.selectedListingsCount ?? this.snapshot.selectedListingsCount;
    const canConnect =
      nextState !== 'connection_pending' &&
      nextState !== 'executing' &&
      nextState !== 'assisted_executing' &&
      nextState !== 'cancelling';
    const canExecute = patch.canExecute ?? this.computeCanExecute(nextState, selectedCount);
    const canCancel = nextState === 'executing' || nextState === 'assisted_executing';
    const canReset =
      nextState === 'completed' ||
      nextState === 'completed_with_errors' ||
      nextState === 'cancelled' ||
      nextState === 'manual_review_required' ||
      nextState === 'integration_unavailable';

    this.snapshot = {
      ...this.snapshot,
      ...patch,
      state: nextState,
      isControlledTestMode: this.isControlledTestMode,
      canConnect: patch.canConnect ?? canConnect,
      canExecute,
      canCancel: patch.canCancel ?? canCancel,
      canReset: patch.canReset ?? canReset,
      updatedAt: new Date().toISOString(),
    };
    const emitted = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(emitted);
    }
    return emitted;
  }

  async connect(): Promise<WorkflowSnapshot> {
    if (
      this.executingLock ||
      this.snapshot.state === 'executing' ||
      this.snapshot.state === 'assisted_executing' ||
      this.snapshot.state === 'cancelling'
    ) {
      throw new Error(
        'CONNECTION_CHANGE_BLOCKED_WHILE_EXECUTING: No puedes cambiar la conexión mientras hay una republicación en curso.',
      );
    }
    if (this.connectingLock) {
      return this.getSnapshot();
    }

    this.connectingLock = true;
    try {
      if (!this.isControlledTestMode) {
        // Browser-assisted connection: open official Wallapop in the user's browser.
        // Never collect passwords, extract cookies, or claim verified authentication.
        const safeUrl = validateWallapopExternalUrl(DEFAULT_WALLAPOP_URL);
        await this.openExternalUrl(safeUrl);
        this.logger.info('workflow', 'Wallapop abierto en el navegador del usuario (esperando confirmación).');
        const listings = await this.listingService.list();
        return this.setState('browser_opened', {
          preparedListingsCount: listings.length,
          selectedListingsCount: listings.filter((l) => l.selected).length,
          connection: {
            statusLabel: 'Esperando confirmación',
            detail:
              'Inicia sesión directamente en tu navegador. Sellnoww no guarda contraseñas ni verifica tu sesión.',
            connected: false,
            authorized: false,
            verificationKind: 'awaiting_user_confirmation',
            modeLabel: 'Modo asistido (cuenta gratuita)',
            eligibleListingsCount: listings.filter((l) => l.selected).length,
            accountTierNote:
              'Automatización directa deshabilitada: Wallapop no autoriza API ni bots para cuentas gratuitas.',
          },
          progress: null,
          assistedBatch: null,
          result: null,
          errorCode: null,
          errorMessage: null,
        });
      }

      // Controlled local test mode only (never reachable in packaged builds)
      this.setState('connection_pending', {
        connection: {
          statusLabel: 'Conectando...',
          detail: 'Comprobando disponibilidad del entorno de pruebas.',
          connected: false,
          authorized: false,
          verificationKind: 'none',
          modeLabel: 'Entorno de pruebas controlado',
          eligibleListingsCount: null,
          accountTierNote: null,
        },
        progress: null,
        result: null,
        errorCode: null,
        errorMessage: null,
      });

      const fixtureUrl = validateLoopbackFixtureUrl(this.env.SELLNOWW_TEST_FIXTURE_URL);
      const tempRoot = path.join(this.paths.rootDir, 'controlled-test-runs', `conn-${Date.now()}`);
      const tempPaths = buildStoragePaths(tempRoot);
      await ensureStorageDirs(tempPaths);

      const browser = new BrowserAutomationService({ allowedOrigin: fixtureUrl, headless: true });
      const isoPhoto = new PhotoService(tempPaths.photosDir);
      const provider = new FixtureBrowserProvider({
        baseUrl: fixtureUrl,
        browser,
        photoService: isoPhoto,
      });

      try {
        const connRes = await provider.getConnectionStatus();
        if (!connRes.ok) {
          this.connectedEligibleCount = null;
          const code = classifyErrorCode(connRes.message);
          return this.setState('disconnected', {
            connection: {
              statusLabel: 'No conectado',
              detail: 'No se pudo iniciar la sesión en el entorno de pruebas.',
              connected: false,
              authorized: false,
              verificationKind: 'none',
              modeLabel: 'Entorno de pruebas controlado',
              eligibleListingsCount: null,
              accountTierNote: null,
            },
            errorCode: code,
            errorMessage: stripErrorCode(connRes.message),
          });
        }

        if (!connRes.data.connected || !connRes.data.authorized) {
          this.connectedEligibleCount = null;
          return this.setState('disconnected', {
            connection: {
              statusLabel: 'No conectado',
              detail: 'La sesión no está iniciada. Inicia sesión y vuelve a intentarlo.',
              connected: false,
              authorized: false,
              verificationKind: 'none',
              modeLabel: 'Entorno de pruebas controlado',
              eligibleListingsCount: null,
              accountTierNote: connRes.data.accountTierNote,
            },
            errorCode: 'UNAUTHORIZED',
            errorMessage: 'La sesión no está iniciada en el navegador.',
          });
        }

        const listingsRes = await provider.retrieveListings();
        if (!listingsRes.ok) {
          this.connectedEligibleCount = null;
          return this.setState('disconnected', {
            connection: {
              statusLabel: 'No conectado',
              detail: 'No se pudieron consultar los anuncios.',
              connected: false,
              authorized: false,
              verificationKind: 'none',
              modeLabel: 'Entorno de pruebas controlado',
              eligibleListingsCount: null,
              accountTierNote: null,
            },
            errorCode: listingsRes.code,
            errorMessage: listingsRes.message,
          });
        }

        const count = listingsRes.data.length;
        this.connectedEligibleCount = count;
        return this.setState('ready', {
          connection: {
            statusLabel: 'Conectado',
            detail:
              count === 1
                ? 'Sesión lista · 1 anuncio disponible para republicar.'
                : `Sesión lista · ${count} anuncios disponibles para republicar.`,
            connected: true,
            authorized: true,
            verificationKind: 'controlled_test_verified',
            modeLabel: 'Entorno de pruebas controlado',
            eligibleListingsCount: count,
            accountTierNote: connRes.data.accountTierNote,
          },
          progress: null,
          result: null,
          errorCode: null,
          errorMessage: null,
        });
      } finally {
        await browser.shutdown();
        await fs.rm(tempRoot, { recursive: true, force: true });
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Error inesperado al conectar.';
      const code = classifyErrorCode(rawMsg);
      this.connectedEligibleCount = null;
      this.logger.warn('workflow', `Error conectando: ${code}`);
      return this.setState('disconnected', {
        connection: {
          statusLabel: 'No conectado',
          detail: 'No se pudo completar la conexión.',
          connected: false,
          authorized: false,
          verificationKind: 'none',
          modeLabel: this.isControlledTestMode
            ? 'Entorno de pruebas controlado'
            : 'Modo asistido (cuenta gratuita)',
          eligibleListingsCount: null,
          accountTierNote: null,
        },
        errorCode: code,
        errorMessage: stripErrorCode(rawMsg),
      });
    } finally {
      this.connectingLock = false;
    }
  }

  async confirmBrowserReady(): Promise<WorkflowSnapshot> {
    if (this.isControlledTestMode) {
      throw new Error('UNSUPPORTED_IN_CONTROLLED_TEST_MODE: Usa connect() en entorno de pruebas.');
    }
    if (this.executingLock || this.snapshot.state === 'assisted_executing') {
      throw new Error(
        'CONNECTION_CHANGE_BLOCKED_WHILE_EXECUTING: No puedes confirmar conexión durante una ejecución.',
      );
    }

    const listings = await this.listingService.list();
    const selectedCount = listings.filter((l) => l.selected).length;
    this.logger.info(
      'workflow',
      `Usuario confirmó sesión lista en su navegador (${selectedCount} anuncio(s) seleccionado(s)).`,
    );

    return this.setState('ready', {
      preparedListingsCount: listings.length,
      selectedListingsCount: selectedCount,
      connection: {
        statusLabel: 'Listo (confirmado por ti)',
        detail:
          selectedCount > 0
            ? `Sesión confirmada manualmente · ${selectedCount} anuncio(s) seleccionado(s) para republicación asistida.`
            : 'Sesión confirmada manualmente · prepara y selecciona al menos un anuncio para empezar.',
        connected: true,
        authorized: false,
        verificationKind: 'user_confirmed',
        modeLabel: 'Modo asistido (cuenta gratuita)',
        eligibleListingsCount: selectedCount,
        accountTierNote:
          'Confirmación local del usuario: Sellnoww no ha verificado tu sesión ni dispone de acceso automático.',
      },
      progress: null,
      assistedBatch: null,
      result: null,
      errorCode: null,
      errorMessage: null,
    });
  }

  async disconnect(): Promise<WorkflowSnapshot> {
    if (
      this.executingLock ||
      this.snapshot.state === 'executing' ||
      this.snapshot.state === 'assisted_executing' ||
      this.snapshot.state === 'cancelling'
    ) {
      throw new Error(
        'CONNECTION_CHANGE_BLOCKED_WHILE_EXECUTING: Espera a que termine o se cancele la ejecución actual.',
      );
    }
    this.connectedEligibleCount = null;
    const listings = await this.listingService.list();
    return this.setState('disconnected', {
      preparedListingsCount: listings.length,
      selectedListingsCount: listings.filter((l) => l.selected).length,
      connection: {
        statusLabel: 'No conectado',
        detail: this.isControlledTestMode
          ? 'Inicia sesión en el entorno de pruebas para comprobar tus anuncios.'
          : 'Abre Wallapop en tu navegador para iniciar sesión manualmente.',
        connected: false,
        authorized: false,
        verificationKind: 'none',
        modeLabel: this.isControlledTestMode
          ? 'Entorno de pruebas controlado'
          : 'Modo asistido (cuenta gratuita)',
        eligibleListingsCount: null,
        accountTierNote: null,
      },
      progress: null,
      assistedBatch: null,
      result: null,
      errorCode: null,
      errorMessage: null,
    });
  }

  private async validateSnapshotAndPhotos(listing: Listing): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!listing.title.trim()) {
      return { ok: false, reason: 'Falta el título del anuncio.' };
    }
    if (listing.priceMinor <= 0) {
      return { ok: false, reason: 'El precio debe ser superior a 0 EUR.' };
    }
    if (!listing.category.trim()) {
      return { ok: false, reason: 'Falta la categoría del anuncio.' };
    }

    for (const photo of listing.photos) {
      try {
        const buf = await this.photoService.readManagedPhoto(photo.relativePath);
        const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
        if (actualSha !== photo.sha256) {
          return {
            ok: false,
            reason: `La fotografía "${photo.originalName}" no coincide con su suma SHA-256.`,
          };
        }
      } catch {
        return {
          ok: false,
          reason: `No se encontró o no se pudo leer la fotografía "${photo.originalName}".`,
        };
      }
    }
    return { ok: true };
  }

  async startBatch(): Promise<WorkflowSnapshot> {
    if (this.executingLock || this.batchExecutionService.isRunning()) {
      throw new Error('CONCURRENT_BATCH_EXECUTION: Ya hay una republicación en curso.');
    }

    if (!this.isControlledTestMode) {
      return this.startAssistedBatch();
    }

    if (this.snapshot.state !== 'ready' && this.snapshot.state !== 'connected') {
      throw new Error('NOT_READY: Conecta la cuenta antes de republicar tus anuncios.');
    }

    // Acquire lock synchronously before any await
    this.executingLock = true;
    const expectedTotal = this.connectedEligibleCount ?? 0;

    this.setState('executing', {
      progress: {
        currentListingTitle: null,
        currentOperation: 'Preparando republicación...',
        completedListings: 0,
        failedListings: 0,
        manualReviewRequired: 0,
        remainingListings: expectedTotal,
        totalListings: expectedTotal,
        percentage: 0,
      },
      result: null,
      errorCode: null,
      errorMessage: null,
    });

    const fixtureUrl = validateLoopbackFixtureUrl(this.env.SELLNOWW_TEST_FIXTURE_URL);
    const delayMs = parseItemDelayMs(this.env);
    const testRoot = path.join(this.paths.rootDir, 'controlled-test-runs', `batch-${Date.now()}`);
    const testPaths = buildStoragePaths(testRoot);

    try {
      await ensureStorageDirs(testPaths);

      const browser = new BrowserAutomationService({ allowedOrigin: fixtureUrl, headless: true });
      const isoPhoto = new PhotoService(testPaths.photosDir);
      const isoListings = new ListingService(testPaths.listingsFile, isoPhoto, this.logger);
      const isoEngine = new RepublicationEngine({
        filePath: testPaths.republicationsFile,
        listingService: isoListings,
        photoService: isoPhoto,
        logger: this.logger,
      });
      const provider = new FixtureBrowserProvider({
        baseUrl: fixtureUrl,
        browser,
        photoService: isoPhoto,
      });

      const summary = await this.batchExecutionService.runControlledBatch({
        provider,
        browser,
        listingService: isoListings,
        engine: isoEngine,
        onBeforeItem:
          delayMs > 0
            ? async () => {
                await new Promise((resolve) => setTimeout(resolve, delayMs));
              }
            : undefined,
        onProgress: (batchSummary) => {
          if (batchSummary.status === 'running') {
            const nextState =
              this.snapshot.state === 'cancelling' ? 'cancelling' : 'executing';
            this.setState(nextState, {
              progress: computeProgress(batchSummary),
            });
          }
        },
      });

      const finalResult = buildControlledFinalResult(summary);
      return this.setState(finalResult.outcome, {
        progress: null,
        result: finalResult,
        errorCode:
          finalResult.outcome === 'completed_with_errors' && summary.status === 'failed'
            ? 'BATCH_FAILED'
            : null,
        errorMessage:
          finalResult.outcome === 'completed_with_errors' && summary.status === 'failed'
            ? summary.currentOperation
            : null,
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Error inesperado ejecutando el lote.';
      const code = classifyErrorCode(rawMsg);
      const cleanMsg = stripErrorCode(rawMsg);
      const finalResult: WorkflowFinalResult = {
        mode: 'controlled_test',
        outcome: 'completed_with_errors',
        title: 'Ejecución interrumpida',
        summary: cleanMsg,
        totalListings: expectedTotal,
        completedListings: 0,
        failedListings: expectedTotal > 0 ? expectedTotal : 1,
        skippedListings: 0,
        manualReviewRequired: 0,
        cancelledOrUnprocessed: 0,
        issues: [],
        durationMs: 0,
        finishedAt: new Date().toISOString(),
      };
      return this.setState('completed_with_errors', {
        progress: null,
        result: finalResult,
        errorCode: code,
        errorMessage: cleanMsg,
      });
    } finally {
      this.executingLock = false;
      await fs.rm(testRoot, { recursive: true, force: true });
    }
  }

  private async startAssistedBatch(): Promise<WorkflowSnapshot> {
    if (this.snapshot.connection.verificationKind !== 'user_confirmed') {
      throw new Error(
        'UNAUTHORIZED: Abre Wallapop en tu navegador y confirma que has iniciado sesión antes de continuar.',
      );
    }

    const listings = (await this.listingService.list()).filter((l) => l.selected);
    if (listings.length === 0) {
      throw new Error('NO_LISTINGS_SELECTED: Prepara y selecciona al menos un anuncio.');
    }

    this.executingLock = true;
    try {
      const now = new Date().toISOString();
      const batchId = `ast_${crypto.randomBytes(6).toString('hex')}`;
      const items: AssistedBatchItem[] = [];

      for (const listing of listings) {
        const snapshot = buildListingSnapshot(listing, now);
        const validation = await this.validateSnapshotAndPhotos(listing);
        if (validation.ok) {
          items.push({
            itemId: `itm_${crypto.randomBytes(5).toString('hex')}`,
            listingId: listing.id,
            status: 'pending',
            step: 'publish',
            snapshot,
            snapshotVerified: true,
            userPublishedConfirmedAt: null,
            resolvedAt: null,
            reason: null,
          });
        } else {
          items.push({
            itemId: `itm_${crypto.randomBytes(5).toString('hex')}`,
            listingId: listing.id,
            status: 'failed',
            step: 'publish',
            snapshot,
            snapshotVerified: false,
            userPublishedConfirmedAt: null,
            resolvedAt: now,
            reason: validation.reason,
          });
        }
      }

      const firstPendingIdx = items.findIndex((i) => i.status === 'pending');
      const session: AssistedBatchSession = {
        batchId,
        status: firstPendingIdx >= 0 ? 'active' : 'completed_with_errors',
        items,
        currentIndex: firstPendingIdx >= 0 ? firstPendingIdx : 0,
        startedAt: now,
        updatedAt: now,
        finishedAt: firstPendingIdx >= 0 ? null : now,
      };

      if (firstPendingIdx < 0) {
        await this.persistFinishedAssistedSession(session);
        this.activeAssistedSession = null;
        this.executingLock = false;
        return this.setState('completed_with_errors', {
          assistedBatch: null,
          interruptedAssistedBatch: null,
          result: buildAssistedFinalResult(session),
          errorCode: null,
          errorMessage: null,
        });
      }

      await this.assistedStore.update((current) => ({
        ...current,
        activeBatch: session,
        updatedAt: now,
      }));
      this.activeAssistedSession = session;
      this.logger.info('workflow', `Lote asistido iniciado (${batchId}): ${items.length} anuncio(s).`);

      return this.setState('assisted_executing', {
        assistedBatch: buildAssistedView(session),
        interruptedAssistedBatch: null,
        result: null,
        errorCode: null,
        errorMessage: null,
      });
    } catch (err) {
      this.executingLock = false;
      throw err;
    }
  }

  private async persistFinishedAssistedSession(session: AssistedBatchSession): Promise<void> {
    const now = new Date().toISOString();
    await this.assistedStore.update((current) => ({
      ...current,
      activeBatch: null,
      recentBatches: [session, ...current.recentBatches].slice(0, MAX_RECENT_ASSISTED_BATCHES),
      updatedAt: now,
    }));
  }

  async advanceAssistedStep(itemId: string): Promise<WorkflowSnapshot> {
    const session = this.activeAssistedSession;
    if (!session || this.snapshot.state !== 'assisted_executing') {
      throw new Error('NO_ACTIVE_ASSISTED_BATCH: No hay un proceso asistido activo.');
    }
    const idx = session.items.findIndex((i) => i.itemId === itemId && i.status === 'pending');
    if (idx === -1) {
      throw new Error('ASSISTED_ITEM_NOT_FOUND: No se encontró el anuncio pendiente actual.');
    }

    const now = new Date().toISOString();
    const updatedItem: AssistedBatchItem = {
      ...session.items[idx],
      step: 'remove_original',
      userPublishedConfirmedAt: now,
    };
    const items = [...session.items];
    items[idx] = updatedItem;
    const nextSession: AssistedBatchSession = {
      ...session,
      items,
      updatedAt: now,
    };

    await this.assistedStore.update((current) => ({
      ...current,
      activeBatch: nextSession,
      updatedAt: now,
    }));
    this.activeAssistedSession = nextSession;

    return this.setState('assisted_executing', {
      assistedBatch: buildAssistedView(nextSession),
    });
  }

  async resolveAssistedItem(input: ResolveAssistedItemInput): Promise<WorkflowSnapshot> {
    const session = this.activeAssistedSession;
    if (!session || this.snapshot.state !== 'assisted_executing') {
      throw new Error('NO_ACTIVE_ASSISTED_BATCH: No hay un proceso asistido activo.');
    }
    const idx = session.items.findIndex((i) => i.itemId === input.itemId && i.status === 'pending');
    if (idx === -1) {
      throw new Error('ASSISTED_ITEM_NOT_FOUND: No se encontró el anuncio pendiente actual.');
    }

    const now = new Date().toISOString();
    const target = session.items[idx];
    const cleanReason = input.reason?.trim() || null;

    const updatedItem: AssistedBatchItem = {
      ...target,
      status: input.outcome,
      resolvedAt: now,
      reason:
        cleanReason ??
        (input.outcome === 'failed'
          ? 'Marcado como fallido por el usuario.'
          : input.outcome === 'skipped'
            ? 'Omitido manualmente por el usuario.'
            : input.outcome === 'manual_review_required'
              ? 'Dejado en revisión manual por el usuario.'
              : null),
    };

    const items = [...session.items];
    items[idx] = updatedItem;

    // Record honest user-confirmed history entry (never claim independent verification)
    const outcomeText =
      input.outcome === 'completed'
        ? 'confirmado como republicado por el usuario (sin verificación automática)'
        : input.outcome === 'skipped'
          ? 'omitido por el usuario'
          : input.outcome === 'manual_review_required'
            ? 'dejado en revisión manual'
            : 'marcado como fallido';
    await this.historyService.record({
      type: 'assisted_preparation_completed',
      listingId: target.listingId,
      listingTitle: target.snapshot.title,
      summary: `Anuncio "${target.snapshot.title}" ${outcomeText}${updatedItem.reason ? ` — ${updatedItem.reason}` : ''}.`,
    });

    const nextPendingIdx = items.findIndex((i) => i.status === 'pending');
    if (nextPendingIdx >= 0) {
      const nextSession: AssistedBatchSession = {
        ...session,
        items,
        currentIndex: nextPendingIdx,
        updatedAt: now,
      };
      await this.assistedStore.update((current) => ({
        ...current,
        activeBatch: nextSession,
        updatedAt: now,
      }));
      this.activeAssistedSession = nextSession;
      return this.setState('assisted_executing', {
        assistedBatch: buildAssistedView(nextSession),
      });
    }

    // Batch finished
    const hasManualReview = items.some((i) => i.status === 'manual_review_required');
    const hasFailedOrSkipped = items.some((i) => i.status === 'failed' || i.status === 'skipped');
    const finalStatus: AssistedBatchSession['status'] = hasManualReview
      ? 'manual_review_required'
      : hasFailedOrSkipped
        ? 'completed_with_errors'
        : 'completed';

    const finishedSession: AssistedBatchSession = {
      ...session,
      status: finalStatus,
      items,
      updatedAt: now,
      finishedAt: now,
    };
    await this.persistFinishedAssistedSession(finishedSession);
    this.activeAssistedSession = null;
    this.executingLock = false;

    const finalResult = buildAssistedFinalResult(finishedSession);
    return this.setState(finalResult.outcome, {
      assistedBatch: null,
      interruptedAssistedBatch: null,
      result: finalResult,
      errorCode: null,
      errorMessage: null,
    });
  }

  async resumeAssistedBatch(): Promise<WorkflowSnapshot> {
    if (this.executingLock) {
      throw new Error('CONCURRENT_BATCH_EXECUTION: Ya hay una republicación en curso.');
    }
    const store = await this.assistedStore.read();
    const saved = store.activeBatch;
    if (!saved || saved.status !== 'active') {
      return this.setState(this.snapshot.state, { interruptedAssistedBatch: null });
    }
    const nextPendingIdx = saved.items.findIndex((i) => i.status === 'pending');
    if (nextPendingIdx < 0) {
      await this.persistFinishedAssistedSession({
        ...saved,
        status: 'completed',
        finishedAt: new Date().toISOString(),
      });
      return this.setState(this.snapshot.state, { interruptedAssistedBatch: null });
    }

    const session: AssistedBatchSession = {
      ...saved,
      currentIndex: nextPendingIdx,
      updatedAt: new Date().toISOString(),
    };
    this.executingLock = true;
    this.activeAssistedSession = session;
    this.logger.info('workflow', `Lote asistido reanudado (${session.batchId}).`);

    return this.setState('assisted_executing', {
      connection: {
        ...this.snapshot.connection,
        statusLabel: 'Listo (confirmado por ti)',
        detail: 'Proceso asistido reanudado desde tu sesión local.',
        connected: true,
        authorized: false,
        verificationKind: 'user_confirmed',
      },
      assistedBatch: buildAssistedView(session),
      interruptedAssistedBatch: null,
      result: null,
      errorCode: null,
      errorMessage: null,
    });
  }

  async discardInterruptedBatch(): Promise<WorkflowSnapshot> {
    const store = await this.assistedStore.read();
    if (store.activeBatch) {
      const now = new Date().toISOString();
      await this.persistFinishedAssistedSession({
        ...store.activeBatch,
        status: 'cancelled',
        items: store.activeBatch.items.map((item) =>
          item.status === 'pending'
            ? {
                ...item,
                status: 'cancelled',
                resolvedAt: now,
                reason: 'Descartado por el usuario tras interrupción.',
              }
            : item,
        ),
        updatedAt: now,
        finishedAt: now,
      });
    }
    return this.setState(this.snapshot.state, { interruptedAssistedBatch: null });
  }

  async cancelBatch(): Promise<WorkflowSnapshot> {
    // Handle assisted batch cancellation synchronously & persistently
    if (this.snapshot.state === 'assisted_executing' && this.activeAssistedSession) {
      const now = new Date().toISOString();
      const cancelledSession: AssistedBatchSession = {
        ...this.activeAssistedSession,
        status: 'cancelled',
        items: this.activeAssistedSession.items.map((item) =>
          item.status === 'pending'
            ? {
                ...item,
                status: 'cancelled',
                resolvedAt: now,
                reason: 'Sin procesar por cancelación del usuario.',
              }
            : item,
        ),
        updatedAt: now,
        finishedAt: now,
      };
      await this.persistFinishedAssistedSession(cancelledSession);
      this.activeAssistedSession = null;
      this.executingLock = false;
      this.logger.info('workflow', `Lote asistido cancelado (${cancelledSession.batchId}).`);

      return this.setState('cancelled', {
        assistedBatch: null,
        interruptedAssistedBatch: null,
        result: buildAssistedFinalResult(cancelledSession),
      });
    }

    if (!this.executingLock && !this.batchExecutionService.isRunning()) {
      return this.getSnapshot();
    }
    this.batchExecutionService.cancel();
    return this.setState('cancelling', {
      progress: this.snapshot.progress
        ? {
            ...this.snapshot.progress,
            currentOperation: 'Cancelando ejecución de forma segura...',
          }
        : null,
    });
  }

  reset(): WorkflowSnapshot {
    if (
      this.executingLock ||
      this.snapshot.state === 'executing' ||
      this.snapshot.state === 'assisted_executing' ||
      this.snapshot.state === 'cancelling'
    ) {
      throw new Error(
        'RESET_BLOCKED_WHILE_EXECUTING: Espera a que termine o se cancele la ejecución actual.',
      );
    }

    if (this.snapshot.connection.connected) {
      return this.setState('ready', {
        progress: null,
        assistedBatch: null,
        result: null,
        errorCode: null,
        errorMessage: null,
      });
    }

    return this.setState('disconnected', {
      connection: {
        statusLabel: 'No conectado',
        detail: this.isControlledTestMode
          ? 'Inicia sesión en el entorno de pruebas para comprobar tus anuncios.'
          : 'Abre Wallapop en tu navegador para iniciar sesión manualmente.',
        connected: false,
        authorized: false,
        verificationKind: 'none',
        modeLabel: this.isControlledTestMode
          ? 'Entorno de pruebas controlado'
          : 'Modo asistido (cuenta gratuita)',
        eligibleListingsCount: null,
        accountTierNote: null,
      },
      progress: null,
      assistedBatch: null,
      result: null,
      errorCode: null,
      errorMessage: null,
    });
  }

  /** Exposed strictly for unit verification that the blocked provider stays fail-closed. */
  async checkRealProviderStatus() {
    return this.wallapopProvider.getConnectionStatus();
  }
}
