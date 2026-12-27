import path from 'node:path';
import {
  clipboard,
  dialog,
  ipcMain,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from 'electron';
import {
  advanceAssistedStepInputSchema,
  clipboardWriteTextInputSchema,
  createListingInputSchema,
  openExternalUrlSchema,
  removePhotoInputSchema,
  reorderPhotosInputSchema,
  resolveAssistedItemInputSchema,
  safeIdSchema,
  toggleSelectionInputSchema,
  updateListingInputSchema,
} from '@shared/schemas';
import { checkPlaywrightRuntime } from '../automation/browserService';
import { isTrustedIpcSender, validateWallapopExternalUrl } from '../security';
import type { BackupService } from '../services/backupService';
import type { HistoryService } from '../services/historyService';
import type { ListingService } from '../services/listingService';
import type { LocalLogger } from '../services/logger';
import type { PhotoService } from '../services/photoService';
import type { RepublicationEngine } from '../services/republicationEngine';
import type { SettingsService } from '../services/settingsService';
import type { WorkflowService } from '../services/workflowService';
import type { AppStoragePaths } from '../storage/paths';

export interface HandlerDependencies {
  getMainWindow: () => BrowserWindow | null;
  allowedDevOrigin: string | null;
  appVersion: string;
  isPackaged: boolean;
  paths: AppStoragePaths;
  listingService: ListingService;
  photoService: PhotoService;
  historyService: HistoryService;
  settingsService: SettingsService;
  backupService: BackupService;
  republicationEngine: RepublicationEngine;
  workflowService: WorkflowService;
  logger: LocalLogger;
}

const FORBIDDEN_IN_PRODUCTION_CHANNELS = [
  'republication:runSimulated',
  'republication:attemptReal',
  'automation:runControlledTestBatch',
  'automation:getBatchStatus',
  'automation:cancelBatch',
] as const;

export function registerIpcHandlers(deps: HandlerDependencies): void {
  const handle = <TResult>(
    channel: string,
    fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<TResult> | TResult,
  ): void => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, ...args) => {
      const win = deps.getMainWindow();
      const expectedId = win && !win.isDestroyed() ? win.webContents.id : null;
      const frameUrl = event.senderFrame?.url ?? '';
      if (!isTrustedIpcSender({ senderId: event.sender.id, frameUrl }, expectedId, deps.allowedDevOrigin)) {
        deps.logger.warn('ipc', `Origen IPC rechazado en ${channel}`);
        throw new Error('Solicitud IPC no autorizada.');
      }
      return await fn(event, ...args);
    });
  };

  // Explicit main-process defense in depth: reject unauthorized/dev-only automation channels
  for (const channel of FORBIDDEN_IN_PRODUCTION_CHANNELS) {
    handle(channel, () => {
      if (!deps.workflowService.isTestMode() || deps.isPackaged) {
        deps.logger.warn('ipc', `Operación restringida rechazada en producción: ${channel}`);
        throw new Error(`FORBIDDEN_IN_PRODUCTION: La operación ${channel} está deshabilitada en esta versión.`);
      }
      throw new Error(`CHANNEL_REMOVED: La operación ${channel} no está expuesta en la interfaz simplificada.`);
    });
  }

  // Startup runtime health check
  handle('system:health', async () => {
    await Promise.all([
      deps.settingsService.get(),
      deps.listingService.list(),
      deps.historyService.list(),
      deps.republicationEngine.listRuns(),
    ]);
    const pw = checkPlaywrightRuntime();
    deps.logger.info(
      'health',
      `Health check OK (v${deps.appVersion}, packaged=${deps.isPackaged}, pw=${pw.available}/${pw.strategy})`,
    );
    return {
      ok: true,
      appVersion: deps.appVersion,
      storageReady: true,
      playwrightReady: pw.available,
      browserStrategy: pw.strategy,
      isPackaged: deps.isPackaged,
      dataDir: deps.paths.rootDir,
      checkedAt: new Date().toISOString(),
    };
  });

  // Authoritative workflow API (assisted + isolated controlled test mode)
  handle('workflow:getState', () => deps.workflowService.getSnapshot());
  handle('workflow:connect', () => deps.workflowService.connect());
  handle('workflow:confirmBrowserReady', () => deps.workflowService.confirmBrowserReady());
  handle('workflow:disconnect', () => deps.workflowService.disconnect());
  handle('workflow:startBatch', () => deps.workflowService.startBatch());
  handle('workflow:advanceAssistedStep', (_event, raw) => {
    const parsed = advanceAssistedStepInputSchema.parse(raw);
    return deps.workflowService.advanceAssistedStep(parsed.itemId);
  });
  handle('workflow:resolveAssistedItem', (_event, raw) => {
    const parsed = resolveAssistedItemInputSchema.parse(raw);
    return deps.workflowService.resolveAssistedItem(parsed);
  });
  handle('workflow:resumeAssistedBatch', () => deps.workflowService.resumeAssistedBatch());
  handle('workflow:discardInterruptedBatch', () => deps.workflowService.discardInterruptedBatch());
  handle('workflow:cancelBatch', () => deps.workflowService.cancelBatch());
  handle('workflow:reset', () => deps.workflowService.reset());

  // Focused local listing preparation (reuses ListingService & PhotoService)
  handle('listings:list', () => deps.listingService.list());

  handle('listings:create', async (_event, raw) => {
    const input = createListingInputSchema.parse(raw);
    const created = await deps.listingService.create(input);
    await deps.workflowService.syncListingCounts();
    return created;
  });

  handle('listings:update', async (_event, raw) => {
    const input = updateListingInputSchema.parse(raw);
    const updated = await deps.listingService.update(input);
    await deps.workflowService.syncListingCounts();
    return updated;
  });

  handle('listings:delete', async (_event, rawId) => {
    const id = safeIdSchema.parse(rawId);
    const result = await deps.listingService.delete(id);
    await deps.workflowService.syncListingCounts();
    return result;
  });

  handle('listings:toggleSelected', async (_event, raw) => {
    const parsed = toggleSelectionInputSchema.parse(raw);
    const updated = await deps.listingService.toggleSelected(parsed.id, parsed.selected);
    await deps.workflowService.syncListingCounts();
    return updated;
  });

  handle('listings:addPhotos', async (_event, rawListingId) => {
    const listingId = safeIdSchema.parse(rawListingId);
    const win = deps.getMainWindow();
    const dialogResult = win
      ? await dialog.showOpenDialog(win, {
          title: 'Seleccionar fotografías del anuncio',
          buttonLabel: 'Añadir fotos',
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'Imágenes (JPG, PNG, WEBP)', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
        })
      : await dialog.showOpenDialog({
          title: 'Seleccionar fotografías del anuncio',
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'Imágenes (JPG, PNG, WEBP)', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
        });

    if (dialogResult.canceled || dialogResult.filePaths.length === 0) {
      const current = await deps.listingService.getById(listingId);
      if (!current) {
        throw new Error('No se encontró el anuncio local.');
      }
      return { listing: current, addedCount: 0, rejectedReasons: [] };
    }
    return deps.listingService.addPhotosFromPaths(listingId, dialogResult.filePaths);
  });

  handle('listings:reorderPhotos', (_event, raw) => {
    const parsed = reorderPhotosInputSchema.parse(raw);
    return deps.listingService.reorderPhotos(parsed.listingId, parsed.orderedPhotoIds);
  });

  handle('listings:removePhoto', (_event, raw) => {
    const parsed = removePhotoInputSchema.parse(raw);
    return deps.listingService.removePhoto(parsed.listingId, parsed.photoId);
  });

  handle('listings:openPhotoFolder', async (_event, rawListingId) => {
    const listingId = safeIdSchema.parse(rawListingId);
    const dir = await deps.photoService.ensureListingPhotoDir(listingId);
    const openErr = await shell.openPath(dir);
    if (openErr) {
      throw new Error(`No se pudo abrir la carpeta de fotografías: ${openErr}`);
    }
    return { opened: true };
  });

  // Local backup export / import (reuses BackupService)
  handle('backup:export', async () => {
    const win = deps.getMainWindow();
    const dateStamp = new Date().toISOString().slice(0, 10);
    const defaultPath = path.join(deps.paths.backupsDir, `sellnoww-backup-${dateStamp}.json`);
    const saveResult = win
      ? await dialog.showSaveDialog(win, {
          title: 'Exportar copia de seguridad local',
          defaultPath,
          buttonLabel: 'Exportar',
          filters: [{ name: 'Copia Sellnoww (JSON)', extensions: ['json'] }],
        })
      : await dialog.showSaveDialog({
          title: 'Exportar copia de seguridad local',
          defaultPath,
          filters: [{ name: 'Copia Sellnoww (JSON)', extensions: ['json'] }],
        });

    if (saveResult.canceled || !saveResult.filePath) {
      return { canceled: true };
    }
    const result = await deps.backupService.exportToFile(saveResult.filePath);
    return {
      canceled: false,
      filePath: saveResult.filePath,
      listingCount: result.listingCount,
      photoCount: result.photoCount,
    };
  });

  handle('backup:import', async () => {
    const win = deps.getMainWindow();
    const openResult = win
      ? await dialog.showOpenDialog(win, {
          title: 'Importar copia de seguridad local',
          defaultPath: deps.paths.backupsDir,
          buttonLabel: 'Restaurar',
          properties: ['openFile'],
          filters: [{ name: 'Copia Sellnoww (JSON)', extensions: ['json'] }],
        })
      : await dialog.showOpenDialog({
          title: 'Importar copia de seguridad local',
          defaultPath: deps.paths.backupsDir,
          properties: ['openFile'],
          filters: [{ name: 'Copia Sellnoww (JSON)', extensions: ['json'] }],
        });

    if (openResult.canceled || openResult.filePaths.length === 0) {
      return { canceled: true };
    }
    const sourcePath = openResult.filePaths[0];
    const result = await deps.backupService.importFromFile(sourcePath);
    await deps.workflowService.syncListingCounts();
    return {
      canceled: false,
      filePath: sourcePath,
      listingCount: result.listingCount,
      photoCount: result.photoCount,
      historyCount: result.historyCount,
    };
  });

  // Native Electron clipboard
  handle('clipboard:writeText', (_event, raw) => {
    const parsed = clipboardWriteTextInputSchema.parse(raw);
    clipboard.writeText(parsed.text);
    return { copied: true };
  });

  // Shell (restricted strictly to HTTPS wallapop.com URLs)
  handle('shell:openWallapop', async (_event, raw) => {
    const parsed = openExternalUrlSchema.parse(raw ?? {});
    const safeUrl = validateWallapopExternalUrl(parsed.url);
    if (!deps.isPackaged && process.env.SELLNOWW_TEST_SKIP_EXTERNAL_OPEN === '1') {
      deps.logger.info('shell', `Apertura externa omitida en entorno de pruebas: ${safeUrl}`);
      return { opened: true, url: safeUrl };
    }
    await shell.openExternal(safeUrl);
    deps.logger.info('shell', 'Enlace oficial de Wallapop abierto en el navegador predeterminado.');
    return { opened: true, url: safeUrl };
  });
}
