import {
  ipcMain,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from 'electron';
import { openExternalUrlSchema } from '@shared/schemas';
import { checkPlaywrightRuntime } from '../automation/browserService';
import { isTrustedIpcSender, validateWallapopExternalUrl } from '../security';
import type { HistoryService } from '../services/historyService';
import type { ListingService } from '../services/listingService';
import type { LocalLogger } from '../services/logger';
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
  historyService: HistoryService;
  settingsService: SettingsService;
  republicationEngine: RepublicationEngine;
  workflowService: WorkflowService;
  logger: LocalLogger;
}

const FORBIDDEN_IN_PRODUCTION_CHANNELS = [
  'republication:runSimulated',
  'automation:runControlledTestBatch',
  'automation:getBatchStatus',
  'automation:cancelBatch',
  'listings:create',
  'listings:update',
  'listings:delete',
  'listings:addPhotos',
  'listings:reorderPhotos',
  'listings:removePhoto',
  'settings:update',
  'settings:exportBackup',
  'settings:importBackup',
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

  // Explicit main-process defense in depth: reject disabled/dev-only IPC channels
  // even if invoked directly via ipcRenderer in production builds.
  for (const channel of FORBIDDEN_IN_PRODUCTION_CHANNELS) {
    handle(channel, () => {
      if (!deps.workflowService.isTestMode() || deps.isPackaged) {
        deps.logger.warn('ipc', `Operación restringida rechazada en producción: ${channel}`);
        throw new Error(`FORBIDDEN_IN_PRODUCTION: La operación ${channel} está deshabilitada en esta versión.`);
      }
      throw new Error(`CHANNEL_REMOVED: La operación ${channel} no está expuesta en la interfaz simplificada.`);
    });
  }

  // Minimal startup runtime health check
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

  // Authoritative simplified workflow API
  handle('workflow:getState', () => deps.workflowService.getSnapshot());
  handle('workflow:connect', () => deps.workflowService.connect());
  handle('workflow:startBatch', () => deps.workflowService.startBatch());
  handle('workflow:cancelBatch', () => deps.workflowService.cancelBatch());
  handle('workflow:reset', () => deps.workflowService.reset());

  // Shell (restricted strictly to HTTPS wallapop.com URLs)
  handle('shell:openWallapop', async (_event, raw) => {
    const parsed = openExternalUrlSchema.parse(raw ?? {});
    const safeUrl = validateWallapopExternalUrl(parsed.url);
    await shell.openExternal(safeUrl);
    deps.logger.info('shell', 'Enlace oficial de Wallapop abierto en el navegador predeterminado.');
    return { opened: true, url: safeUrl };
  });
}
