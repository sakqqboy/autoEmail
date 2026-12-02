const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('collector',{call:(action,input)=>ipcRenderer.invoke('collector',action,input),onStatus:callback=>ipcRenderer.on('status',(_event,data)=>callback(data))});
