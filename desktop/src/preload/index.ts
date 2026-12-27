import { contextBridge, ipcRenderer } from 'electron';
import type { SellnowwApi } from '@shared/types';

const photoMethods = {
  add: (listingId: string) => ipcRenderer.invoke('listings:addPhotos', listingId),
  reorder: (listingId: string, orderedPhotoIds: string[]) =>
    ipcRenderer.invoke('listings:reorderPhotos', { listingId, orderedPhotoIds }),
  remove: (listingId: string, photoId: string) =>
    ipcRenderer.invoke('listings:removePhoto', { listingId, photoId }),
  openFolder: (listingId: string) => ipcRenderer.invoke('listings:openPhotoFolder', listingId),
};

const backupMethods = {
  export: () => ipcRenderer.invoke('settings:exportBackup'),
  import: () => ipcRenderer.invoke('settings:importBackup'),
};

const api: SellnowwApi = {
  listings: {
    list: () => ipcRenderer.invoke('listings:list'),
    create: (input) => ipcRenderer.invoke('listings:create', input),
    update: (input) => ipcRenderer.invoke('listings:update', input),
    delete: (id) => ipcRenderer.invoke('listings:delete', id),
    toggleSelected: (id, selected) =>
      ipcRenderer.invoke('listings:toggleSelected', { id, selected }),
    setAllSelected: (selected) => ipcRenderer.invoke('listings:setAllSelected', { selected }),
    addPhotos: photoMethods.add,
    reorderPhotos: photoMethods.reorder,
    removePhoto: photoMethods.remove,
    openPhotoFolder: photoMethods.openFolder,
  },
  photos: photoMethods,
  history: {
    list: () => ipcRenderer.invoke('history:list'),
    completeAssistedPreparation: (listingId, notes) =>
      ipcRenderer.invoke('history:completeAssistedPreparation', { listingId, notes }),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (input) => ipcRenderer.invoke('settings:update', input),
    openDataFolder: () => ipcRenderer.invoke('settings:openDataFolder'),
    exportBackup: backupMethods.export,
    importBackup: backupMethods.import,
    getRecoveryNotices: () => ipcRenderer.invoke('settings:getRecoveryNotices'),
  },
  backup: backupMethods,
  clipboard: {
    writeText: (text) => ipcRenderer.invoke('clipboard:writeText', { text }),
  },
  shell: {
    openWallapop: (url) => ipcRenderer.invoke('shell:openWallapop', { url }),
  },
  system: {
    health: () => ipcRenderer.invoke('system:health'),
  },
  republication: {
    getProvidersStatus: () => ipcRenderer.invoke('republication:getProvidersStatus'),
    listRuns: () => ipcRenderer.invoke('republication:listRuns'),
    runSimulated: (listingIds) =>
      ipcRenderer.invoke('republication:runSimulated', { listingIds }),
    attemptReal: (listingId) =>
      ipcRenderer.invoke('republication:attemptReal', { listingId }),
    resolveManualReview: (runId, note) =>
      ipcRenderer.invoke('republication:resolveManualReview', { runId, note }),
  },
};

contextBridge.exposeInMainWorld('sellnoww', api);
