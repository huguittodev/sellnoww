import fs from 'node:fs/promises';
import path from 'node:path';

export interface AppStoragePaths {
  rootDir: string;
  dataDir: string;
  settingsFile: string;
  listingsFile: string;
  historyFile: string;
  republicationsFile: string;
  assistedBatchFile: string;
  photosDir: string;
  backupsDir: string;
  logsDir: string;
  logFile: string;
}

export function buildStoragePaths(rootDir: string): AppStoragePaths {
  const resolvedRoot = path.resolve(rootDir);
  const dataDir = path.join(resolvedRoot, 'data');
  const photosDir = path.join(resolvedRoot, 'photos');
  const backupsDir = path.join(resolvedRoot, 'backups');
  const logsDir = path.join(resolvedRoot, 'logs');
  return {
    rootDir: resolvedRoot,
    dataDir,
    settingsFile: path.join(dataDir, 'settings.json'),
    listingsFile: path.join(dataDir, 'listings.json'),
    historyFile: path.join(dataDir, 'history.json'),
    republicationsFile: path.join(dataDir, 'republications.json'),
    assistedBatchFile: path.join(dataDir, 'assisted-batch.json'),
    photosDir,
    backupsDir,
    logsDir,
    logFile: path.join(logsDir, 'sellnoww.log'),
  };
}

export async function ensureStorageDirs(paths: AppStoragePaths): Promise<void> {
  for (const dir of [paths.rootDir, paths.dataDir, paths.photosDir, paths.backupsDir, paths.logsDir]) {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  }
}
