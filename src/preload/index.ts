import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../shared/api'

// Channels and inputs are checked by the main process, the renderer is not trusted
const bridge: Bridge = {
  invoke: async (channel, input) => await ipcRenderer.invoke('treasury', channel, input),
  onChange: listener => {
    const handler = (): void => listener()
    ipcRenderer.on('treasury-changed', handler)

    return () => {
      ipcRenderer.removeListener('treasury-changed', handler)
    }
  }
}

contextBridge.exposeInMainWorld('treasury', bridge)
