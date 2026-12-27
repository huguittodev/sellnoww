import crypto from 'node:crypto';
import {
  ALLOWED_REPUBLICATION_TRANSITIONS,
  SCHEMA_VERSION,
  republicationStoreSchema,
  type Listing,
  type ListingSnapshot,
  type MarketplaceCapabilityKey,
  type RepublicationRun,
  type RepublicationState,
  type RepublicationStore,
} from '@shared/schemas';
import type {
  MarketplaceProviderStatus,
  RepublicationExecutionResponse,
  StorageRecoveryNotice,
} from '@shared/types';
import type { MarketplaceProvider } from '../marketplace/contract';
import { VersionedJsonStore } from '../storage/jsonStore';
import type { ListingService } from './listingService';
import type { LocalLogger } from './logger';
import type { PhotoService } from './photoService';

const MAX_RUN_RECORDS = 500;
const REQUIRED_EXECUTION_CAPS: MarketplaceCapabilityKey[] = [
  'validateSnapshot',
  'publishListing',
  'deleteListing',
  'verifyPublication',
];

export type RepublicationSequence = 'publish_then_delete' | 'delete_then_publish';

export interface ExecuteRepublicationOptions {
  idempotencyKey?: string;
  sequence?: RepublicationSequence;
}

function assertTransition(from: RepublicationState, to: RepublicationState): void {
  const allowed = ALLOWED_REPUBLICATION_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new Error(`Transición de estado inválida en republicación: ${from} -> ${to}.`);
  }
}

export class RepublicationEngine {
  private readonly store: VersionedJsonStore<RepublicationStore>;
  private readonly listingService: ListingService;
  private readonly photoService: PhotoService;
  private readonly logger: LocalLogger;
  private readonly activeListingLocks = new Set<string>();

  constructor(deps: {
    filePath: string;
    listingService: ListingService;
    photoService: PhotoService;
    logger: LocalLogger;
    onRecovery?: (notice: StorageRecoveryNotice, reason: string) => void;
  }) {
    this.listingService = deps.listingService;
    this.photoService = deps.photoService;
    this.logger = deps.logger;
    this.store = new VersionedJsonStore<RepublicationStore>({
      filePath: deps.filePath,
      storeName: 'republications',
      schema: republicationStoreSchema,
      createDefault: () => ({
        schemaVersion: SCHEMA_VERSION,
        runs: [],
        updatedAt: new Date().toISOString(),
      }),
      onRecovery: deps.onRecovery,
    });
  }

  getStore(): VersionedJsonStore<RepublicationStore> {
    return this.store;
  }

  async listRuns(): Promise<RepublicationRun[]> {
    const data = await this.store.read();
    return [...data.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async getProviderStatus(provider: MarketplaceProvider): Promise<MarketplaceProviderStatus> {
    const [connRes, capRes] = await Promise.all([
      provider.getConnectionStatus(),
      provider.getCapabilities(),
    ]);
    const conn = connRes.ok
      ? connRes.data
      : {
          providerId: provider.id,
          displayName: provider.displayName,
          mode: provider.mode,
          isSimulated: provider.isSimulated,
          connected: false,
          authorized: false,
          accountTierNote: connRes.message,
        };
    const fallbackCap = {
      supported: false,
      authorized: false,
      reason: capRes.ok ? '' : capRes.message,
    };
    const capabilities = capRes.ok
      ? capRes.data
      : {
          connectionStatus: fallbackCap,
          capabilityDiscovery: fallbackCap,
          retrieveListings: fallbackCap,
          validateSnapshot: fallbackCap,
          retrievePhotos: fallbackCap,
          publishListing: fallbackCap,
          deleteListing: fallbackCap,
          verifyPublication: fallbackCap,
        };

    return {
      providerId: conn.providerId,
      displayName: conn.displayName,
      mode: conn.mode,
      isSimulated: conn.isSimulated,
      connected: conn.connected,
      authorized: conn.authorized,
      accountTierNote: conn.accountTierNote,
      capabilities,
    };
  }

  /**
   * Recovers any persisted in-flight runs left over after an unexpected close/crash.
   * Processing/verifying runs require manual review so ambiguous side effects are never retried blindly.
   */
  async recoverInterruptedRuns(): Promise<number> {
    let recoveredCount = 0;
    const now = new Date().toISOString();

    await this.store.update((current) => {
      const nextRuns = current.runs.map((run) => {
        if (run.state === 'processing' || run.state === 'verifying') {
          recoveredCount += 1;
          const detail =
            'Ejecución interrumpida antes de finalizar. Requiere revisión manual para evitar duplicados.';
          return {
            ...run,
            state: 'manual_review_required' as const,
            errorCode: 'INTERRUPTED_EXECUTION',
            errorMessage: detail,
            finishedAt: now,
            updatedAt: now,
            stateHistory: [
              ...run.stateHistory,
              { state: 'manual_review_required' as const, timestamp: now, detail },
            ],
          };
        }
        if (
          run.state === 'pending' ||
          run.state === 'validating' ||
          run.state === 'snapshot_ready'
        ) {
          recoveredCount += 1;
          const detail = 'Ejecución interrumpida antes de publicar. No se ejecutó ninguna acción externa.';
          return {
            ...run,
            state: 'failed' as const,
            errorCode: 'INTERRUPTED_EXECUTION',
            errorMessage: detail,
            finishedAt: now,
            updatedAt: now,
            stateHistory: [
              ...run.stateHistory,
              { state: 'failed' as const, timestamp: now, detail },
            ],
          };
        }
        return run;
      });
      if (recoveredCount === 0) return current;
      return { ...current, runs: nextRuns, updatedAt: now };
    });

    if (recoveredCount > 0) {
      this.logger.warn('republication', `Recuperadas ${recoveredCount} ejecución(es) interrumpida(s).`);
    }
    return recoveredCount;
  }

  async resolveManualReview(runId: string, note = ''): Promise<RepublicationRun> {
    let resolved: RepublicationRun | null = null;
    const now = new Date().toISOString();

    await this.store.update((current) => {
      const idx = current.runs.findIndex((r) => r.id === runId);
      if (idx === -1) {
        throw new Error('No se encontró el registro de ejecución.');
      }
      const prev = current.runs[idx];
      if (prev.state !== 'manual_review_required') {
        throw new Error('Solo pueden marcarse como revisadas las ejecuciones que requieren revisión manual.');
      }
      const detail = note ? `Revisión manual confirmada: ${note}` : 'Revisión manual confirmada.';
      const next: RepublicationRun = {
        ...prev,
        manualReviewResolvedAt: now,
        manualReviewNote: note || null,
        updatedAt: now,
        stateHistory: [
          ...prev.stateHistory,
          { state: 'manual_review_required', timestamp: now, detail },
        ],
      };
      resolved = next;
      const runs = [...current.runs];
      runs[idx] = next;
      return { ...current, runs, updatedAt: now };
    });

    if (!resolved) {
      throw new Error('No se pudo actualizar la revisión manual.');
    }
    return resolved;
  }

  async executeForListing(
    listingId: string,
    provider: MarketplaceProvider,
    options: ExecuteRepublicationOptions = {},
  ): Promise<RepublicationExecutionResponse> {
    const today = new Date().toISOString().slice(0, 10);
    const idempotencyKey = options.idempotencyKey ?? `${provider.id}:${listingId}:${today}`;

    // 1. Concurrent execution protection MUST be checked and acquired synchronously before any await
    if (this.activeListingLocks.has(listingId)) {
      const msg = 'Ya hay una ejecución en curso para este anuncio.';
      const blockedRun = await this.createImmediateRun({
        provider,
        listingId,
        listingTitle: listingId,
        idempotencyKey: `${idempotencyKey}:concurrent:${Date.now()}`,
        state: 'failed',
        errorCode: 'CONCURRENT_EXECUTION',
        errorMessage: msg,
      });
      return { ok: false, run: blockedRun, code: 'CONCURRENT_EXECUTION', message: msg };
    }

    this.activeListingLocks.add(listingId);
    let run: RepublicationRun;

    try {
      const listing = await this.listingService.getById(listingId);
      const titleFallback = listing?.title ?? listingId;

      // 2. Duplicate execution prevention (active, completed, or unresolved manual review)
      const existingRuns = await this.listRuns();
      const duplicate = existingRuns.find(
        (r) =>
          r.idempotencyKey === idempotencyKey &&
          (r.state === 'completed' ||
            r.state === 'processing' ||
            r.state === 'verifying' ||
            (r.state === 'manual_review_required' && !r.manualReviewResolvedAt)),
      );
      if (duplicate) {
        const msg = `Ejecución duplicada bloqueada para la clave ${idempotencyKey}.`;
        const blockedRun = await this.createImmediateRun({
          provider,
          listingId,
          listingTitle: titleFallback,
          idempotencyKey: `${idempotencyKey}:duplicate:${Date.now()}`,
          state: 'failed',
          errorCode: 'DUPLICATE_EXECUTION',
          errorMessage: msg,
        });
        return { ok: false, run: blockedRun, code: 'DUPLICATE_EXECUTION', message: msg };
      }

      run = await this.createPendingRun(provider, listingId, titleFallback, idempotencyKey);
      // 3. Authorization & capability gate BEFORE any mutation
      const connRes = await provider.getConnectionStatus();
      if (!connRes.ok || !connRes.data.authorized || !connRes.data.connected) {
        const msg = connRes.ok
          ? `Proveedor no autorizado: ${connRes.data.accountTierNote}`
          : connRes.message;
        run = await this.transition(run, 'awaiting_authorization', {
          detail: msg,
          errorCode: 'UNAUTHORIZED',
          errorMessage: msg,
          finished: true,
        });
        return { ok: false, run, code: 'UNAUTHORIZED', message: msg };
      }

      const capRes = await provider.getCapabilities();
      if (!capRes.ok) {
        run = await this.transition(run, 'failed', {
          detail: capRes.message,
          errorCode: capRes.code,
          errorMessage: capRes.message,
          finished: true,
        });
        return { ok: false, run, code: capRes.code, message: capRes.message };
      }

      const missingCap = REQUIRED_EXECUTION_CAPS.find(
        (key) => !capRes.data[key]?.supported || !capRes.data[key]?.authorized,
      );
      if (missingCap) {
        const msg =
          capRes.data[missingCap]?.reason ||
          `Capacidad obligatoria no soportada o no autorizada: ${missingCap}.`;
        run = await this.transition(run, 'failed', {
          detail: msg,
          errorCode: 'UNSUPPORTED_CAPABILITY',
          errorMessage: msg,
          finished: true,
        });
        return { ok: false, run, code: 'UNSUPPORTED_CAPABILITY', message: msg };
      }

      // 4. Validate local listing fields & photo integrity (SHA-256)
      run = await this.transition(run, 'validating', {
        detail: 'Validando campos obligatorios e integridad de fotografías.',
      });

      if (!listing) {
        const msg = 'No se encontró el anuncio local.';
        run = await this.transition(run, 'failed', {
          detail: msg,
          errorCode: 'NOT_FOUND',
          errorMessage: msg,
          finished: true,
        });
        return { ok: false, run, code: 'NOT_FOUND', message: msg };
      }

      const validationErr = await this.validateListingAndPhotos(listing);
      if (validationErr) {
        run = await this.transition(run, 'failed', {
          detail: validationErr.message,
          errorCode: validationErr.code,
          errorMessage: validationErr.message,
          finished: true,
        });
        return { ok: false, run, code: validationErr.code, message: validationErr.message };
      }

      // 5. Build immutable snapshot & validate with provider before destructive work
      const snapshot = this.buildSnapshot(listing);
      const snapCheck = await provider.validateSnapshot(snapshot);
      if (!snapCheck.ok) {
        run = await this.transition(run, 'failed', {
          detail: snapCheck.message,
          errorCode: snapCheck.code,
          errorMessage: snapCheck.message,
          finished: true,
        });
        return { ok: false, run, code: snapCheck.code, message: snapCheck.message };
      }

      run = await this.transition(run, 'snapshot_ready', {
        detail: `Instantánea verificada (${snapshot.photos.length} foto(s), ${snapshot.priceMinor} céntimos).`,
        snapshot,
      });

      // 6. Execute publication/deletion according to verified sequence
      const sequence: RepublicationSequence = options.sequence ?? 'publish_then_delete';
      run = await this.transition(run, 'processing', {
        detail: provider.isSimulated
          ? `Procesando en entorno simulado local (${sequence}).`
          : `Procesando con proveedor autorizado (${sequence}).`,
      });

      if (sequence === 'delete_then_publish' && snapshot.marketplaceListingId) {
        const preDel = await provider.deleteListing(snapshot.marketplaceListingId);
        if (!preDel.ok) {
          run = await this.transition(run, 'failed', {
            detail: preDel.message,
            errorCode: preDel.code,
            errorMessage: preDel.message,
            finished: true,
          });
          return { ok: false, run, code: preDel.code, message: preDel.message };
        }
      }

      const pubRes = await provider.publishListing(snapshot, idempotencyKey);
      if (!pubRes.ok) {
        // After deleting original in delete_then_publish, ANY publish failure requires manual review
        if (pubRes.ambiguous || (sequence === 'delete_then_publish' && snapshot.marketplaceListingId)) {
          const code = pubRes.ambiguous ? 'AMBIGUOUS_PUBLISH_RESULT' : pubRes.code;
          const msg =
            sequence === 'delete_then_publish' && snapshot.marketplaceListingId
              ? `El anuncio original (${snapshot.marketplaceListingId}) fue eliminado en el fixture, pero falló la recreación. Instantánea preservada para revisión manual: ${pubRes.message}`
              : pubRes.message;
          run = await this.transition(run, 'manual_review_required', {
            detail: msg,
            errorCode: code,
            errorMessage: msg,
            finished: true,
          });
          return { ok: false, run, code, message: msg };
        }
        run = await this.transition(run, 'failed', {
          detail: pubRes.message,
          errorCode: pubRes.code,
          errorMessage: pubRes.message,
          finished: true,
        });
        return { ok: false, run, code: pubRes.code, message: pubRes.message };
      }

      const newRemoteId = pubRes.data.marketplaceListingId;

      // 7. Verify published listing BEFORE marking completed (and before deleting in publish_then_delete)
      run = await this.transition(run, 'verifying', {
        detail: `Verificando publicación ${newRemoteId}.`,
        newMarketplaceListingId: newRemoteId,
      });

      const verifyRes = await provider.verifyPublication(newRemoteId, snapshot);
      if (!verifyRes.ok || !verifyRes.data.verified) {
        const msg = verifyRes.ok
          ? verifyRes.data.reason || 'La verificación de la nueva publicación no fue concluyente.'
          : verifyRes.message;
        run = await this.transition(run, 'manual_review_required', {
          detail: msg,
          errorCode: 'VERIFICATION_FAILED',
          errorMessage: msg,
          finished: true,
        });
        return { ok: false, run, code: 'VERIFICATION_FAILED', message: msg };
      }

      // 8. Delete previous remote listing ONLY after verified replacement exists (publish_then_delete)
      if (sequence === 'publish_then_delete' && snapshot.marketplaceListingId) {
        const delRes = await provider.deleteListing(snapshot.marketplaceListingId);
        if (!delRes.ok) {
          const msg = `La nueva publicación (${newRemoteId}) se verificó, pero falló la eliminación del anuncio anterior (${snapshot.marketplaceListingId}): ${delRes.message}`;
          run = await this.transition(run, 'manual_review_required', {
            detail: msg,
            errorCode: 'DELETE_FAILED',
            errorMessage: msg,
            verifiedAt: verifyRes.data.verifiedAt,
            finished: true,
          });
          return { ok: false, run, code: 'DELETE_FAILED', message: msg };
        }
      }

      const completedMsg = provider.isSimulated
        ? `Simulación completada y verificada (${newRemoteId}). No se modificó Wallapop real.`
        : `Republicación completada y verificada (${newRemoteId}).`;
      run = await this.transition(run, 'completed', {
        detail: completedMsg,
        verifiedAt: verifyRes.data.verifiedAt,
        finished: true,
      });
      this.logger.info('republication', `[${provider.mode}] ${run.id} -> completed`);
      return { ok: true, run, message: completedMsg };
    } finally {
      this.activeListingLocks.delete(listingId);
    }
  }

  private async validateListingAndPhotos(
    listing: Listing,
  ): Promise<{ code: 'VALIDATION_FAILED' | 'PHOTO_INTEGRITY_ERROR'; message: string } | null> {
    if (!listing.title.trim()) {
      return { code: 'VALIDATION_FAILED', message: 'El título es obligatorio.' };
    }
    if (!listing.description.trim()) {
      return {
        code: 'VALIDATION_FAILED',
        message: 'La descripción es obligatoria antes de ejecutar una republicación.',
      };
    }
    if (!listing.category.trim()) {
      return { code: 'VALIDATION_FAILED', message: 'La categoría es obligatoria.' };
    }
    if (!Number.isSafeInteger(listing.priceMinor) || listing.priceMinor <= 0) {
      return { code: 'VALIDATION_FAILED', message: 'El precio debe ser mayor que 0 EUR.' };
    }

    for (const photo of listing.photos) {
      let buffer: Buffer;
      try {
        buffer = await this.photoService.readManagedPhoto(photo.relativePath);
      } catch {
        return {
          code: 'PHOTO_INTEGRITY_ERROR',
          message: `Falta la fotografía gestionada "${photo.originalName}".`,
        };
      }
      const actualSha = crypto.createHash('sha256').update(buffer).digest('hex');
      if (actualSha !== photo.sha256) {
        return {
          code: 'PHOTO_INTEGRITY_ERROR',
          message: `La fotografía "${photo.originalName}" no coincide con su suma SHA-256.`,
        };
      }
    }
    return null;
  }

  private buildSnapshot(listing: Listing): ListingSnapshot {
    const orderedPhotos = [...listing.photos].sort((a, b) => a.order - b.order);
    return {
      listingId: listing.id,
      marketplaceListingId: listing.marketplaceListingId ?? '',
      originalUrl: listing.originalUrl,
      title: listing.title,
      description: listing.description,
      priceMinor: listing.priceMinor,
      currency: listing.currency,
      category: listing.category,
      condition: listing.condition,
      attributes: { ...listing.attributes },
      photos: orderedPhotos.map((p) => ({ ...p })),
      capturedAt: new Date().toISOString(),
    };
  }

  private async createPendingRun(
    provider: MarketplaceProvider,
    listingId: string,
    listingTitle: string,
    idempotencyKey: string,
  ): Promise<RepublicationRun> {
    const now = new Date().toISOString();
    const run: RepublicationRun = {
      id: `rep_${crypto.randomUUID().replace(/-/g, '')}`,
      providerId: provider.id,
      mode: provider.mode,
      isSimulated: provider.isSimulated,
      listingId,
      listingTitle: listingTitle.slice(0, 120),
      idempotencyKey,
      state: 'pending',
      stateHistory: [{ state: 'pending', timestamp: now, detail: 'Ejecución registrada.' }],
      snapshot: null,
      newMarketplaceListingId: null,
      errorCode: null,
      errorMessage: null,
      manualReviewResolvedAt: null,
      manualReviewNote: null,
      startedAt: now,
      verifiedAt: null,
      finishedAt: null,
      updatedAt: now,
    };
    await this.saveRun(run);
    return run;
  }

  private async createImmediateRun(params: {
    provider: MarketplaceProvider;
    listingId: string;
    listingTitle: string;
    idempotencyKey: string;
    state: 'failed';
    errorCode: string;
    errorMessage: string;
  }): Promise<RepublicationRun> {
    const now = new Date().toISOString();
    const run: RepublicationRun = {
      id: `rep_${crypto.randomUUID().replace(/-/g, '')}`,
      providerId: params.provider.id,
      mode: params.provider.mode,
      isSimulated: params.provider.isSimulated,
      listingId: params.listingId,
      listingTitle: params.listingTitle.slice(0, 120),
      idempotencyKey: params.idempotencyKey,
      state: params.state,
      stateHistory: [{ state: params.state, timestamp: now, detail: params.errorMessage }],
      snapshot: null,
      newMarketplaceListingId: null,
      errorCode: params.errorCode,
      errorMessage: params.errorMessage,
      manualReviewResolvedAt: null,
      manualReviewNote: null,
      startedAt: now,
      verifiedAt: null,
      finishedAt: now,
      updatedAt: now,
    };
    await this.saveRun(run);
    return run;
  }

  private async transition(
    currentRun: RepublicationRun,
    nextState: RepublicationState,
    extra: {
      detail?: string;
      snapshot?: ListingSnapshot;
      newMarketplaceListingId?: string;
      errorCode?: string;
      errorMessage?: string;
      verifiedAt?: string;
      finished?: boolean;
    } = {},
  ): Promise<RepublicationRun> {
    assertTransition(currentRun.state, nextState);
    const now = new Date().toISOString();
    const nextRun: RepublicationRun = {
      ...currentRun,
      state: nextState,
      ...(extra.snapshot ? { snapshot: extra.snapshot } : {}),
      ...(extra.newMarketplaceListingId
        ? { newMarketplaceListingId: extra.newMarketplaceListingId }
        : {}),
      ...(extra.errorCode ? { errorCode: extra.errorCode } : {}),
      ...(extra.errorMessage ? { errorMessage: extra.errorMessage } : {}),
      ...(extra.verifiedAt ? { verifiedAt: extra.verifiedAt } : {}),
      ...(extra.finished ? { finishedAt: now } : {}),
      updatedAt: now,
      stateHistory: [
        ...currentRun.stateHistory,
        { state: nextState, timestamp: now, ...(extra.detail ? { detail: extra.detail } : {}) },
      ],
    };
    await this.saveRun(nextRun);
    return nextRun;
  }

  private async saveRun(run: RepublicationRun): Promise<void> {
    await this.store.update((current) => {
      const idx = current.runs.findIndex((r) => r.id === run.id);
      const runs =
        idx === -1
          ? [run, ...current.runs]
          : current.runs.map((item, i) => (i === idx ? run : item));
      return {
        ...current,
        runs: runs.slice(0, MAX_RUN_RECORDS),
        updatedAt: run.updatedAt,
      };
    });
  }
}
