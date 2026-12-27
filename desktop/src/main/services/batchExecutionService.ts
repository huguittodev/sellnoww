import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { RepublicationExecutionResponse } from '@shared/types';
import type { BrowserAutomationService } from '../automation/browserService';
import type { FixtureBrowserProvider } from '../automation/fixtureBrowserProvider';
import type { ListingService } from './listingService';
import type { RepublicationEngine, RepublicationSequence } from './republicationEngine';

export type BatchStatus = 'idle' | 'running' | 'completed' | 'cancelled' | 'failed';

export interface BatchSummary {
  batchId: string;
  status: BatchStatus;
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
  results: RepublicationExecutionResponse[];
}

export interface RunBatchOptions {
  provider: FixtureBrowserProvider;
  browser: BrowserAutomationService;
  listingService: ListingService;
  engine: RepublicationEngine;
  sequence?: RepublicationSequence;
  idempotencyPrefix?: string;
  onProgress?: (summary: BatchSummary) => void;
  onBeforeItem?: (index: number, listingId: string) => Promise<void> | void;
}

/**
 * Single-flight sequential batch runner that discovers listings from a
 * controlled fixture browser provider, preserves complete snapshots & managed
 * photos locally, and delegates each item to RepublicationEngine.
 */
export class BatchExecutionService {
  private running = false;
  private cancelRequested = false;
  private currentBrowser: BrowserAutomationService | null = null;
  private latestSummary: BatchSummary | null = null;

  isRunning(): boolean {
    return this.running;
  }

  getLatestSummary(): BatchSummary | null {
    return this.latestSummary ? { ...this.latestSummary, results: [...this.latestSummary.results] } : null;
  }

  cancel(): boolean {
    if (!this.running) return false;
    this.cancelRequested = true;
    this.currentBrowser?.cancel();
    return true;
  }

  async runControlledBatch(options: RunBatchOptions): Promise<BatchSummary> {
    if (this.running) {
      throw new Error('CONCURRENT_BATCH_EXECUTION: Ya hay un lote en ejecución.');
    }

    // Acquire single-flight lock synchronously before any await
    this.running = true;
    this.cancelRequested = false;
    this.currentBrowser = options.browser;

    const batchId = `bat_${crypto.randomBytes(6).toString('hex')}`;
    const startedAt = new Date().toISOString();
    const t0 = performance.now();
    let peakRss = process.memoryUsage().rss;

    const summary: BatchSummary = {
      batchId,
      status: 'running',
      isControlledTest: true,
      totalListings: 0,
      completedListings: 0,
      failedListings: 0,
      manualReviewRequired: 0,
      remainingListings: 0,
      currentListingTitle: null,
      currentOperation: 'Iniciando navegador local...',
      startedAt,
      finishedAt: null,
      browserStartupMs: 0,
      totalDurationMs: 0,
      peakRssBytes: peakRss,
      results: [],
    };
    this.latestSummary = summary;
    const emit = () => {
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
      summary.peakRssBytes = peakRss;
      this.latestSummary = { ...summary, results: [...summary.results] };
      options.onProgress?.(this.latestSummary);
    };
    emit();

    try {
      const launchMetrics = await options.browser.launch();
      if (this.cancelRequested) {
        summary.status = 'cancelled';
        summary.currentOperation = 'Lote cancelado de forma segura.';
        return summary;
      }
      summary.browserStartupMs = launchMetrics.startupMs;
      summary.currentOperation = 'Descubriendo anuncios en el fixture...';
      emit();

      const discovered = await options.provider.retrieveListings();
      if (this.cancelRequested) {
        summary.status = 'cancelled';
        summary.currentOperation = 'Lote cancelado de forma segura.';
        return summary;
      }
      if (!discovered.ok) {
        summary.status = 'failed';
        summary.currentOperation = discovered.message;
        return summary;
      }

      summary.totalListings = discovered.data.length;
      summary.remainingListings = discovered.data.length;
      emit();

      for (let i = 0; i < discovered.data.length; i++) {
        if (this.cancelRequested) {
          summary.status = 'cancelled';
          summary.currentOperation = 'Lote cancelado de forma segura.';
          break;
        }

        const remote = discovered.data[i];
        summary.currentListingTitle = remote.title;
        summary.currentOperation = `Recuperando datos y fotos (${i + 1}/${discovered.data.length})...`;
        emit();

        if (options.onBeforeItem) {
          await options.onBeforeItem(i, remote.marketplaceListingId);
        }

        if (this.cancelRequested) {
          summary.status = 'cancelled';
          summary.currentOperation = 'Lote cancelado de forma segura.';
          break;
        }

        const detail = await options.provider.retrieveDetailedListing(remote.marketplaceListingId);
        if (this.cancelRequested) {
          if (detail.ok) {
            await fs.rm(detail.data.tempDir, { recursive: true, force: true });
          }
          summary.status = 'cancelled';
          summary.currentOperation = 'Lote cancelado de forma segura.';
          break;
        }
        if (!detail.ok) {
          summary.failedListings += 1;
          summary.remainingListings = Math.max(0, summary.remainingListings - 1);
          emit();
          continue;
        }

        let localListingId = '';
        try {
          const created = await options.listingService.create({
            marketplaceListingId: detail.data.marketplaceListingId,
            originalUrl: '',
            title: detail.data.title,
            description: detail.data.description,
            priceMinor: detail.data.priceMinor,
            currency: detail.data.currency,
            category: detail.data.category,
            condition: detail.data.condition,
            attributes: detail.data.attributes,
            selected: true,
          });
          localListingId = created.id;
          if (detail.data.tempPhotoPaths.length > 0) {
            await options.listingService.addPhotosFromPaths(created.id, detail.data.tempPhotoPaths);
          }
        } finally {
          await fs.rm(detail.data.tempDir, { recursive: true, force: true });
        }

        if (this.cancelRequested) {
          summary.status = 'cancelled';
          summary.currentOperation = 'Lote cancelado antes de publicar.';
          break;
        }

        summary.currentOperation = `Republicando (${i + 1}/${discovered.data.length}): ${remote.title}`;
        emit();

        const keyPrefix = options.idempotencyPrefix ?? `${options.provider.id}:${batchId}`;
        const res = await options.engine.executeForListing(localListingId, options.provider, {
          idempotencyKey: `${keyPrefix}:${remote.marketplaceListingId}`,
          sequence: options.sequence ?? 'publish_then_delete',
        });

        if (this.cancelRequested && !res.ok && res.run.state !== 'manual_review_required') {
          summary.status = 'cancelled';
          summary.currentOperation = 'Lote cancelado de forma segura.';
          break;
        }

        summary.results.push(res);
        summary.remainingListings = Math.max(0, summary.remainingListings - 1);

        if (res.ok) {
          summary.completedListings += 1;
        } else if (res.run.state === 'manual_review_required') {
          summary.manualReviewRequired += 1;
        } else {
          summary.failedListings += 1;
        }
        if (this.cancelRequested) {
          summary.status = 'cancelled';
          summary.currentOperation = 'Lote cancelado de forma segura.';
          emit();
          break;
        }
        emit();
      }

      if (summary.status === 'running') {
        summary.status = this.cancelRequested ? 'cancelled' : 'completed';
        summary.currentOperation =
          summary.status === 'cancelled'
            ? 'Lote cancelado.'
            : `Lote finalizado: ${summary.completedListings}/${summary.totalListings} completados.`;
      }
      summary.currentListingTitle = null;
      return summary;
    } catch (err) {
      summary.status = this.cancelRequested ? 'cancelled' : 'failed';
      summary.currentOperation =
        err instanceof Error ? err.message : 'Error inesperado ejecutando el lote.';
      summary.currentListingTitle = null;
      return summary;
    } finally {
      await options.browser.shutdown();
      summary.totalDurationMs = Math.round(performance.now() - t0);
      summary.finishedAt = new Date().toISOString();
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
      summary.peakRssBytes = peakRss;
      this.latestSummary = { ...summary, results: [...summary.results] };
      this.currentBrowser = null;
      this.running = false;
      this.cancelRequested = false;
      options.onProgress?.(this.latestSummary);
    }
  }
}
