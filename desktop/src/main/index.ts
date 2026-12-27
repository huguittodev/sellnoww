import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, app, net, protocol, session, shell } from 'electron';
import type { StorageRecoveryNotice } from '@shared/types';
import { registerIpcHandlers } from './ipc/registerHandlers';
import { WallapopBlockedProvider } from './marketplace/wallapopBlockedProvider';
import { isTrustedNavigationUrl, resolveSafeManagedPath } from './security';
import { BackupService } from './services/backupService';
import { BatchExecutionService } from './services/batchExecutionService';
import { HistoryService } from './services/historyService';
import { ListingService } from './services/listingService';
import { LocalLogger } from './services/logger';
import { PhotoService } from './services/photoService';
import { RepublicationEngine } from './services/republicationEngine';
import { SettingsService } from './services/settingsService';
import { WorkflowService } from './services/workflowService';
import { buildStoragePaths, ensureStorageDirs } from './storage/paths';

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;

function resolveAppVersion(): string {
  if (app.isPackaged) {
    return app.getVersion() || '0.1.2';
  }
  try {
    const pkgPath = path.resolve(__dirname, '../../package.json');
    if (existsSync(pkgPath)) {
      const parsed = JSON.parse(readFileSync(pkgPath, 'utf-8')) as { version?: string };
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim();
      }
    }
  } catch {
    // Fallback below
  }
  return app.getVersion() || '0.1.2';
}

const APP_VERSION = resolveAppVersion();
const RESOLVED_DEV_SERVER_URL =
  typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === 'string' && MAIN_WINDOW_VITE_DEV_SERVER_URL
    ? MAIN_WINDOW_VITE_DEV_SERVER_URL
    : null;
const RESOLVED_RENDERER_NAME =
  typeof MAIN_WINDOW_VITE_NAME === 'string' && MAIN_WINDOW_VITE_NAME
    ? MAIN_WINDOW_VITE_NAME
    : 'main_window';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'sellnoww-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: false,
      stream: true,
    },
  },
]);

if (process.env.SELLNOWW_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.SELLNOWW_USER_DATA_DIR));
} else {
  app.setName('Sellnoww');
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
const recoveryNotices: StorageRecoveryNotice[] = [];

function getAllowedDevOrigin(): string | null {
  if (RESOLVED_DEV_SERVER_URL) {
    try {
      return new URL(RESOLVED_DEV_SERVER_URL).origin;
    } catch {
      return null;
    }
  }
  return null;
}

function getMimeTypeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function buildCspHeader(devOrigin: string | null): string {
  if (devOrigin) {
    const wsOrigin = devOrigin.replace(/^http/, 'ws');
    return [
      `default-src 'self' ${devOrigin}`,
      `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${devOrigin}`,
      `style-src 'self' 'unsafe-inline' ${devOrigin}`,
      `img-src 'self' sellnoww-media: data: ${devOrigin}`,
      `font-src 'self' data: ${devOrigin}`,
      `connect-src 'self' ${devOrigin} ${wsOrigin}`,
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
    ].join('; ');
  }
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' sellnoww-media: data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function createWindow(devOrigin: string | null, logger: LocalLogger): BrowserWindow {
  const preloadPath = path.join(__dirname, 'preload.cjs');
  if (!existsSync(preloadPath)) {
    logger.error('preload', `No se encontró el archivo preload esperado: ${preloadPath}`);
  } else {
    logger.info('preload', `Cargando preload: ${preloadPath}`);
  }

  const win = new BrowserWindow({
    width: 580,
    height: 700,
    minWidth: 480,
    minHeight: 580,
    show: false,
    backgroundColor: '#101110',
    title: 'Sellnoww',
    autoHideMenuBar: true,
    icon: app.isPackaged
      ? path.join(process.resourcesPath, 'icon.png')
      : path.join(__dirname, '../../assets/icon.png'),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: Boolean(devOrigin),
    },
  });

  win.webContents.on('preload-error', (_event, scriptPath, error) => {
    logger.error('preload', `Error ejecutando preload (${scriptPath}): ${error.message}`);
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedNavigationUrl(targetUrl, devOrigin)) {
      event.preventDefault();
    }
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  if (RESOLVED_DEV_SERVER_URL) {
    void win.loadURL(RESOLVED_DEV_SERVER_URL);
  } else {
    void win.loadFile(path.join(__dirname, `../renderer/${RESOLVED_RENDERER_NAME}/index.html`));
  }

  return win;
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;

  const devOrigin = getAllowedDevOrigin();
  const paths = buildStoragePaths(app.getPath('userData'));
  await ensureStorageDirs(paths);

  const logger = new LocalLogger(paths.logFile);
  logger.info('app', `Iniciando Sellnoww Desktop v${APP_VERSION}`);

  const onRecovery = (notice: StorageRecoveryNotice, reason: string) => {
    recoveryNotices.push(notice);
    logger.warn('storage', `Recuperado archivo ${notice.store}: ${reason}`);
  };

  const photoService = new PhotoService(paths.photosDir);
  const settingsService = new SettingsService(paths.settingsFile, logger, onRecovery);
  const listingService = new ListingService(paths.listingsFile, photoService, logger, onRecovery);
  const historyService = new HistoryService(paths.historyFile, logger, onRecovery);
  const backupService = new BackupService({
    appVersion: APP_VERSION,
    settingsService,
    listingService,
    historyService,
    photoService,
    logger,
  });
  const wallapopProvider = new WallapopBlockedProvider();
  const republicationEngine = new RepublicationEngine({
    filePath: paths.republicationsFile,
    listingService,
    photoService,
    logger,
    onRecovery,
  });
  const batchExecutionService = new BatchExecutionService();

  // Ensure initial JSON stores exist cleanly and recover any interrupted engine runs
  const [, , , recoveredRuns] = await Promise.all([
    settingsService.get(),
    listingService.list(),
    historyService.list(),
    republicationEngine.recoverInterruptedRuns(),
  ]);

  const workflowService = new WorkflowService({
    isPackaged: app.isPackaged,
    paths,
    wallapopProvider,
    batchExecutionService,
    listingService,
    photoService,
    historyService,
    logger,
    onRecovery,
    interruptedRecoveryCount: recoveredRuns,
    openExternalUrl: async (url) => {
      if (!app.isPackaged && process.env.SELLNOWW_TEST_SKIP_EXTERNAL_OPEN === '1') {
        logger.info('shell', `Apertura externa omitida en entorno de pruebas: ${url}`);
        return;
      }
      await shell.openExternal(url);
    },
  });

  await workflowService.initialize();

  workflowService.onStateChange((snapshot) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('workflow:stateChanged', snapshot);
    }
  });

  // Serve strictly validated local managed photos over sellnoww-media://
  protocol.handle('sellnoww-media', async (request) => {
    try {
      const parsed = new URL(request.url);
      if (parsed.hostname !== 'photo') {
        return new Response('Forbidden', { status: 403 });
      }
      const relativePath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
      const resolved = resolveSafeManagedPath(paths.photosDir, relativePath);
      const data = await net.fetch(pathToFileURL(resolved).toString());
      if (!data.ok) {
        return new Response('Not found', { status: 404 });
      }
      const body = await data.arrayBuffer();
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': getMimeTypeFromExt(resolved),
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
    } catch {
      return new Response('Forbidden', { status: 403 });
    }
  });

  // Apply restrictive CSP and deny unnecessary permissions
  const csp = buildCspHeader(devOrigin);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => {
    callback(false);
  });

  registerIpcHandlers({
    getMainWindow: () => mainWindow,
    allowedDevOrigin: devOrigin,
    appVersion: APP_VERSION,
    isPackaged: app.isPackaged,
    paths,
    listingService,
    photoService,
    historyService,
    settingsService,
    backupService,
    republicationEngine,
    workflowService,
    logger,
  });

  mainWindow = createWindow(devOrigin, logger);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
