import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { SellnowwApi, WorkflowSnapshot } from '@shared/types';

const api: SellnowwApi = {
  system: {
    health: () => ipcRenderer.invoke('system:health'),
  },
  workflow: {
    getState: () => ipcRenderer.invoke('workflow:getState'),
    connect: () => ipcRenderer.invoke('workflow:connect'),
    startBatch: () => ipcRenderer.invoke('workflow:startBatch'),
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
  shell: {
    openWallapop: (url) => ipcRenderer.invoke('shell:openWallapop', { url }),
  },
};

contextBridge.exposeInMainWorld('sellnoww', api);
