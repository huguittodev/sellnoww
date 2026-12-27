import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  WorkflowFinalResult,
  WorkflowProgress,
  WorkflowSnapshot,
  WorkflowState,
} from '@shared/types';
import { BrowserAutomationService } from '../automation/browserService';
import { FixtureBrowserProvider } from '../automation/fixtureBrowserProvider';
import type { MarketplaceProvider } from '../marketplace/contract';
import { buildStoragePaths, ensureStorageDirs, type AppStoragePaths } from '../storage/paths';
import type { BatchExecutionService, BatchSummary } from './batchExecutionService';
import { ListingService } from './listingService';
import type { LocalLogger } from './logger';
import { PhotoService } from './photoService';
import { RepublicationEngine } from './republicationEngine';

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
    result: snapshot.result ? { ...snapshot.result } : null,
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

function buildFinalResult(summary: BatchSummary): WorkflowFinalResult {
  const cancelledOrUnprocessed = Math.max(
    0,
    summary.totalListings -
      summary.completedListings -
      summary.failedListings -
      summary.manualReviewRequired,
  );

  if (summary.status === 'cancelled') {
    return {
      outcome: 'cancelled',
      title: 'Ejecución cancelada',
      summary:
        summary.completedListings > 0
          ? `Se detuvo el proceso de forma segura tras completar ${summary.completedListings} de ${summary.totalListings} anuncios.`
          : 'Se detuvo el proceso de forma segura antes de completar anuncios.',
      totalListings: summary.totalListings,
      completedListings: summary.completedListings,
      failedListings: summary.failedListings,
      manualReviewRequired: summary.manualReviewRequired,
      cancelledOrUnprocessed,
      durationMs: summary.totalDurationMs,
      finishedAt: summary.finishedAt ?? new Date().toISOString(),
    };
  }

  if (summary.manualReviewRequired > 0) {
    return {
      outcome: 'manual_review_required',
      title: 'Revisión manual requerida',
      summary: `${summary.manualReviewRequired} anuncio(s) quedaron en revisión manual para evitar duplicados. Revisa el estado antes de reintentar.`,
      totalListings: summary.totalListings,
      completedListings: summary.completedListings,
      failedListings: summary.failedListings,
      manualReviewRequired: summary.manualReviewRequired,
      cancelledOrUnprocessed,
      durationMs: summary.totalDurationMs,
      finishedAt: summary.finishedAt ?? new Date().toISOString(),
    };
  }

  if (summary.failedListings > 0 || summary.status === 'failed') {
    return {
      outcome: 'completed_with_errors',
      title: 'Completado con incidencias',
      summary:
        summary.totalListings > 0
          ? `Se completaron ${summary.completedListings} de ${summary.totalListings} anuncios. ${summary.failedListings} anuncio(s) fallaron.`
          : summary.currentOperation || 'No se pudieron procesar los anuncios.',
      totalListings: summary.totalListings,
      completedListings: summary.completedListings,
      failedListings: summary.failedListings,
      manualReviewRequired: summary.manualReviewRequired,
      cancelledOrUnprocessed,
      durationMs: summary.totalDurationMs,
      finishedAt: summary.finishedAt ?? new Date().toISOString(),
    };
  }

  if (summary.totalListings === 0) {
    return {
      outcome: 'completed_with_errors',
      title: 'No hay anuncios elegibles',
      summary: 'No se encontraron anuncios disponibles para republicar.',
      totalListings: 0,
      completedListings: 0,
      failedListings: 0,
      manualReviewRequired: 0,
      cancelledOrUnprocessed: 0,
      durationMs: summary.totalDurationMs,
      finishedAt: summary.finishedAt ?? new Date().toISOString(),
    };
  }

  return {
    outcome: 'completed',
    title: 'Republicación completada',
    summary: `Todos tus anuncios (${summary.completedListings} de ${summary.totalListings}) se republicaron correctamente.`,
    totalListings: summary.totalListings,
    completedListings: summary.completedListings,
    failedListings: summary.failedListings,
    manualReviewRequired: summary.manualReviewRequired,
    cancelledOrUnprocessed: 0,
    durationMs: summary.totalDurationMs,
    finishedAt: summary.finishedAt ?? new Date().toISOString(),
  };
}

function classifyErrorCode(message: string): string {
  const match = /^([A-Z0-9_]+):/.exec(message);
  return match ? match[1] : 'UNKNOWN_ERROR';
}

function stripErrorCode(message: string): string {
  return message.replace(/^[A-Z0-9_]+:\s*/, '');
}

export interface WorkflowServiceDeps {
  isPackaged: boolean;
  paths: AppStoragePaths;
  wallapopProvider: MarketplaceProvider;
  batchExecutionService: BatchExecutionService;
  logger: LocalLogger;
  interruptedRecoveryCount?: number;
  env?: NodeJS.ProcessEnv;
}

/**
 * Authoritative main-process workflow state machine for the simplified
 * one-click utility. Derives UI state exclusively from backend provider and
 * batch execution state while enforcing strict dev/prod isolation.
 */
export class WorkflowService {
  private readonly isControlledTestMode: boolean;
  private readonly env: NodeJS.ProcessEnv;
  private readonly paths: AppStoragePaths;
  private readonly wallapopProvider: MarketplaceProvider;
  private readonly batchExecutionService: BatchExecutionService;
  private readonly logger: LocalLogger;
  private readonly listeners = new Set<(snapshot: WorkflowSnapshot) => void>();
  private executingLock = false;
  private connectingLock = false;
  private connectedEligibleCount: number | null = null;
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
    this.logger = deps.logger;

    const recovered = deps.interruptedRecoveryCount ?? 0;
    this.snapshot = {
      state: 'disconnected',
      isControlledTestMode: this.isControlledTestMode,
      canConnect: true,
      canExecute: false,
      canCancel: false,
      canReset: false,
      connection: {
        statusLabel: 'No conectado',
        detail: 'Inicia sesión en Wallapop para comprobar tus anuncios.',
        connected: false,
        authorized: false,
        eligibleListingsCount: null,
        accountTierNote: null,
      },
      progress: null,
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

  private setState(
    nextState: WorkflowState,
    patch: Partial<Omit<WorkflowSnapshot, 'state' | 'isControlledTestMode' | 'updatedAt'>> = {},
  ): WorkflowSnapshot {
    const canConnect =
      nextState !== 'connection_pending' &&
      nextState !== 'executing' &&
      nextState !== 'cancelling';
    const canExecute = nextState === 'connected' || nextState === 'ready';
    const canCancel = nextState === 'executing';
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
      canExecute: patch.canExecute ?? canExecute,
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
    if (this.executingLock || this.snapshot.state === 'executing' || this.snapshot.state === 'cancelling') {
      throw new Error(
        'CONNECTION_CHANGE_BLOCKED_WHILE_EXECUTING: No puedes cambiar la conexión mientras se ejecuta una republicación.',
      );
    }
    if (this.connectingLock) {
      return this.getSnapshot();
    }

    this.connectingLock = true;
    try {
      this.setState('connection_pending', {
        connection: {
          statusLabel: 'Conectando...',
          detail: 'Comprobando disponibilidad de la conexión.',
          connected: false,
          authorized: false,
          eligibleListingsCount: null,
          accountTierNote: null,
        },
        progress: null,
        result: null,
        errorCode: null,
        errorMessage: null,
      });

      if (!this.isControlledTestMode) {
        const statusRes = await this.wallapopProvider.getConnectionStatus();
        const note = statusRes.ok
          ? statusRes.data.accountTierNote
          : statusRes.message;
        const authorized = statusRes.ok && statusRes.data.authorized && statusRes.data.connected;

        if (!authorized) {
          this.connectedEligibleCount = null;
          this.logger.info('workflow', 'Intento de conexión real bloqueado: integración no disponible.');
          return this.setState('integration_unavailable', {
            connection: {
              statusLabel: 'Integración no disponible',
              detail:
                'La conexión directa con cuentas gratuitas de Wallapop aún no está disponible de forma autorizada.',
              connected: false,
              authorized: false,
              eligibleListingsCount: null,
              accountTierNote: note,
            },
            errorCode: 'INTEGRATION_UNAVAILABLE',
            errorMessage:
              'Wallapop no ofrece una integración autorizada para cuentas gratuitas. Sellnoww mantiene la ejecución automática desactivada.',
          });
        }
      }

      // Controlled local test mode only (never reachable in packaged builds)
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

  async startBatch(): Promise<WorkflowSnapshot> {
    if (this.executingLock || this.batchExecutionService.isRunning()) {
      throw new Error('CONCURRENT_BATCH_EXECUTION: Ya hay una republicación en curso.');
    }

    if (!this.isControlledTestMode) {
      throw new Error(
        'UNAUTHORIZED: No hay una conexión autorizada activa con Wallapop para republicar anuncios.',
      );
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

      const finalResult = buildFinalResult(summary);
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
        outcome: 'completed_with_errors',
        title: 'Ejecución interrumpida',
        summary: cleanMsg,
        totalListings: expectedTotal,
        completedListings: 0,
        failedListings: expectedTotal > 0 ? expectedTotal : 1,
        manualReviewRequired: 0,
        cancelledOrUnprocessed: 0,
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

  cancelBatch(): WorkflowSnapshot {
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
    if (this.executingLock || this.snapshot.state === 'executing' || this.snapshot.state === 'cancelling') {
      throw new Error(
        'RESET_BLOCKED_WHILE_EXECUTING: Espera a que termine o se cancele la ejecución actual.',
      );
    }

    if (this.snapshot.connection.connected && this.snapshot.connection.authorized) {
      return this.setState('ready', {
        progress: null,
        result: null,
        errorCode: null,
        errorMessage: null,
      });
    }

    return this.setState('disconnected', {
      connection: {
        statusLabel: 'No conectado',
        detail: 'Inicia sesión en Wallapop para comprobar tus anuncios.',
        connected: false,
        authorized: false,
        eligibleListingsCount: null,
        accountTierNote: null,
      },
      progress: null,
      result: null,
      errorCode: null,
      errorMessage: null,
    });
  }
}
