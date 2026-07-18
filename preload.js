const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  login: (credentials) => ipcRenderer.invoke('app:login', credentials),
  logout: () => ipcRenderer.invoke('app:logout'),
  getSession: () => ipcRenderer.invoke('app:get-session'),
  getPermissions: () => ipcRenderer.invoke('app:get-permissions'),
  getMetadata: () => ipcRenderer.invoke('app:get-metadata'),
  query: (payload) => ipcRenderer.invoke('app:query', payload)
});
