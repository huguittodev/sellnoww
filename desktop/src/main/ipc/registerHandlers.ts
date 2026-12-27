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
  attemptRealInputSchema,
  clipboardWriteTextInputSchema,
  completePrepInputSchema,
  createListingInputSchema,
  openExternalUrlSchema,
  removePhotoInputSchema,
  reorderPhotosInputSchema,
  resolveManualReviewInputSchema,
  runSimulatedInputSchema,
  safeIdSchema,
  setAllSelectedInputSchema,
  toggleSelectionInputSchema,
  updateListingInputSchema,
  updateSettingsInputSchema,
} from '@shared/schemas';
import type { AppSettingsInfo, StorageRecoveryNotice } from '@shared/types';
import type { MarketplaceProvider } from '../marketplace/contract';
import { isTrustedIpcSender, validateWallapopExternalUrl } from '../security';
import type { BackupService } from '../services/backupService';
import type { HistoryService } from '../services/historyService';
import type { ListingService } from '../services/listingService';
import type { LocalLogger } from '../services/logger';
import type { PhotoService } from '../services/photoService';
import type { RepublicationEngine } from '../services/republicationEngine';
import type { SettingsService } from '../services/settingsService';
import type { AppStoragePaths } from '../storage/paths';

export interface HandlerDependencies {
  getMainWindow: () => BrowserWindow | null;
  allowedDevOrigin: string | null;
  appVersion: string;
  paths: AppStoragePaths;
  listingService: ListingService;
  photoService: PhotoService;
  historyService: HistoryService;
  settingsService: SettingsService;
  backupService: BackupService;
  republicationEngine: RepublicationEngine;
  wallapopProvider: MarketplaceProvider;
  simulatedProvider: MarketplaceProvider;
  logger: LocalLogger;
  getRecoveryNotices: () => StorageRecoveryNotice[];
}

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

  const toSettingsInfo = async (): Promise<AppSettingsInfo> => {
    const s = await deps.settingsService.get();
    return {
      ...s,
      dataDir: deps.paths.rootDir,
      photosDir: deps.paths.photosDir,
      backupsDir: deps.paths.backupsDir,
      appVersion: deps.appVersion,
    };
  };

  // Listings
  handle('listings:list', () => deps.listingService.list());

  handle('listings:create', (_event, raw) => {
    const input = createListingInputSchema.parse(raw);
    return deps.listingService.create(input);
  });

  handle('listings:update', (_event, raw) => {
    const input = updateListingInputSchema.parse(raw);
    return deps.listingService.update(input);
  });

  handle('listings:delete', (_event, rawId) => {
    const id = safeIdSchema.parse(rawId);
    return deps.listingService.delete(id);
  });

  handle('listings:toggleSelected', (_event, raw) => {
    const parsed = toggleSelectionInputSchema.parse(raw);
    return deps.listingService.toggleSelected(parsed.id, parsed.selected);
  });

  handle('listings:setAllSelected', (_event, raw) => {
    const parsed = setAllSelectedInputSchema.parse(raw);
    return deps.listingService.setAllSelected(parsed.selected);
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

  // History
  handle('history:list', () => deps.historyService.list());

  handle('history:completeAssistedPreparation', async (_event, raw) => {
    const parsed = completePrepInputSchema.parse(raw);
    const listing = await deps.listingService.getById(parsed.listingId);
    if (!listing) {
      throw new Error('No se encontró el anuncio local.');
    }
    const suffix = parsed.notes ? ` — ${parsed.notes}` : '';
    const entry = await deps.historyService.record({
      type: 'assisted_preparation_completed',
      listingId: listing.id,
      listingTitle: listing.title,
      summary: `Preparación asistida completada para "${listing.title}"${suffix}. Publicación manual pendiente/revisada en Wallapop.`,
    });
    const today = new Date().toISOString().slice(0, 10);
    await deps.settingsService.update({ lastReminderDate: today });
    return entry;
  });

  // Settings & backups
  handle('settings:get', () => toSettingsInfo());

  handle('settings:update', async (_event, raw) => {
    const input = updateSettingsInputSchema.parse(raw);
    await deps.settingsService.update(input);
    return toSettingsInfo();
  });

  handle('settings:openDataFolder', async () => {
    const openErr = await shell.openPath(deps.paths.rootDir);
    if (openErr) {
      throw new Error(`No se pudo abrir la carpeta de datos: ${openErr}`);
    }
    return { opened: true };
  });

  handle('settings:exportBackup', async () => {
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

  handle('settings:importBackup', async () => {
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
    return {
      canceled: false,
      filePath: sourcePath,
      listingCount: result.listingCount,
      photoCount: result.photoCount,
      historyCount: result.historyCount,
    };
  });

  handle('settings:getRecoveryNotices', () => deps.getRecoveryNotices());

  // Shell (restricted strictly to HTTPS wallapop.com URLs)
  handle('shell:openWallapop', async (_event, raw) => {
    const parsed = openExternalUrlSchema.parse(raw ?? {});
    const safeUrl = validateWallapopExternalUrl(parsed.url);
    await shell.openExternal(safeUrl);
    deps.logger.info('shell', 'Enlace oficial de Wallapop abierto en el navegador predeterminado.');
    return { opened: true, url: safeUrl };
  });

  // Clipboard (native Electron clipboard, reliable on packaged file:// origins)
  handle('clipboard:writeText', (_event, raw) => {
    const parsed = clipboardWriteTextInputSchema.parse(raw);
    clipboard.writeText(parsed.text);
    return { copied: true };
  });

  // Minimal startup runtime health check
  handle('system:health', async () => {
    await Promise.all([
      deps.settingsService.get(),
      deps.listingService.list(),
      deps.historyService.list(),
      deps.republicationEngine.listRuns(),
    ]);
    deps.logger.info('health', `Health check OK (v${deps.appVersion})`);
    return {
      ok: true,
      appVersion: deps.appVersion,
      storageReady: true,
      dataDir: deps.paths.rootDir,
      checkedAt: new Date().toISOString(),
    };
  });

  // Marketplace integration boundary & local republication engine
  handle('republication:getProvidersStatus', async () =>
    Promise.all([
      deps.republicationEngine.getProviderStatus(deps.wallapopProvider),
      deps.republicationEngine.getProviderStatus(deps.simulatedProvider),
    ]),
  );

  handle('republication:listRuns', () => deps.republicationEngine.listRuns());

  handle('republication:runSimulated', async (_event, raw) => {
    const parsed = runSimulatedInputSchema.parse(raw);
    const results = [];
    for (const listingId of parsed.listingIds) {
      results.push(
        await deps.republicationEngine.executeForListing(listingId, deps.simulatedProvider),
      );
    }
    return results;
  });

  handle('republication:attemptReal', (_event, raw) => {
    const parsed = attemptRealInputSchema.parse(raw);
    return deps.republicationEngine.executeForListing(parsed.listingId, deps.wallapopProvider);
  });

  handle('republication:resolveManualReview', (_event, raw) => {
    const parsed = resolveManualReviewInputSchema.parse(raw);
    return deps.republicationEngine.resolveManualReview(parsed.runId, parsed.note);
  });
}
