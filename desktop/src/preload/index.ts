import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { SellnowwApi, WorkflowSnapshot } from '@shared/types';

const api: SellnowwApi = {
  system: {
    health: () => ipcRenderer.invoke('system:health'),
  },
  workflow: {
    getState: () => ipcRenderer.invoke('workflow:getState'),
    connect: () => ipcRenderer.invoke('workflow:connect'),
    confirmBrowserReady: () => ipcRenderer.invoke('workflow:confirmBrowserReady'),
    disconnect: () => ipcRenderer.invoke('workflow:disconnect'),
    startBatch: () => ipcRenderer.invoke('workflow:startBatch'),
    advanceAssistedStep: (itemId) =>
      ipcRenderer.invoke('workflow:advanceAssistedStep', { itemId }),
    resolveAssistedItem: (input) =>
      ipcRenderer.invoke('workflow:resolveAssistedItem', input),
    resumeAssistedBatch: () => ipcRenderer.invoke('workflow:resumeAssistedBatch'),
    discardInterruptedBatch: () => ipcRenderer.invoke('workflow:discardInterruptedBatch'),
    cancelBatch: () => ipcRenderer.invoke('workflow:cancelBatch'),
    reset: () => ipcRenderer.invoke('workflow:reset'),
    onStateChanged: (listener) => {
      const wrapped = (_event: IpcRendererEvent, snapshot: WorkflowSnapshot) => {
        listener(snapshot);
      };
      ipcRenderer.on('workflow:stateChanged', wrapped);
      return () => {
        ipcRenderer.removeListener('workflow:stateChanged', wrapped);
      };
    },
  },
  listings: {
    list: () => ipcRenderer.invoke('listings:list'),
    create: (input) => ipcRenderer.invoke('listings:create', input),
    update: (input) => ipcRenderer.invoke('listings:update', input),
    delete: (id) => ipcRenderer.invoke('listings:delete', id),
    toggleSelected: (id, selected) =>
      ipcRenderer.invoke('listings:toggleSelected', { id, selected }),
    addPhotos: (listingId) => ipcRenderer.invoke('listings:addPhotos', listingId),
    reorderPhotos: (listingId, orderedPhotoIds) =>
      ipcRenderer.invoke('listings:reorderPhotos', { listingId, orderedPhotoIds }),
    removePhoto: (listingId, photoId) =>
      ipcRenderer.invoke('listings:removePhoto', { listingId, photoId }),
    openPhotoFolder: (listingId) => ipcRenderer.invoke('listings:openPhotoFolder', listingId),
  },
  backup: {
    export: () => ipcRenderer.invoke('backup:export'),
    import: () => ipcRenderer.invoke('backup:import'),
  },
  clipboard: {
    writeText: (text) => ipcRenderer.invoke('clipboard:writeText', { text }),
  },
  shell: {
    openWallapop: (url) => ipcRenderer.invoke('shell:openWallapop', { url }),
  },
};

contextBridge.exposeInMainWorld('sellnoww', api);
