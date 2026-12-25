import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, powerMonitor, safeStorage, shell } from 'electron'
import { createRoutes, dispatch, type Desktop } from './routes'
import { TreasuryContext, type Keyring } from './TreasuryContext'
import { TreasuryController } from './controllers/TreasuryController'
import { APP_ORIGIN, createWindow, harden, registerScheme, serveRenderer } from './window'

const devUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL ?? null : null
const devOrigin = devUrl != null ? new URL(devUrl).origin : null

// Files with data of the wallet are readable only by the user
process.umask(0o077)
registerScheme()

// On Linux the basic_text backend uses a fixed password, it protects nothing
const keyring: Keyring = {
  available: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
  encrypt: data => safeStorage.encryptString(data),
  decrypt: data => safeStorage.decryptString(data)
}

function start (): void {
  let window: BrowserWindow | null = null
  let lastActivity = Date.now()

  const notify = (): void => {
    if (window != null && !window.isDestroyed()) {
      window.webContents.send('treasury-changed')
    }
  }

  const root = join(app.getPath('userData'), 'data')
  mkdirSync(root, { recursive: true, mode: 0o700 })

  const context = new TreasuryContext({ root, keyring, onChange: notify })
  const locker = new TreasuryController(context)
  const desktop: Desktop = {
    pickSavePath: async name => {
      const { canceled, filePath } = await dialog.showSaveDialog(window as BrowserWindow, { defaultPath: join(app.getPath('documents'), name) })

      return canceled || filePath === '' ? null : filePath
    },
    pickOpenPath: async title => {
      const { canceled, filePaths } = await dialog.showOpenDialog(window as BrowserWindow, { title, properties: ['openFile'] })

      return canceled ? null : filePaths[0] ?? null
    },
    openExternal: async url => await shell.openExternal(url)
  }
  const routes = createRoutes(context, desktop)

  const lock = (): void => {
    if (context.session != null) {
      locker.lock()
      notify()
    }
  }

  ipcMain.handle('treasury', async (event, channel: unknown, input: unknown) => {
    const frame = event.senderFrame
    const origin = frame != null ? new URL(frame.url).origin : null
    const appPage = frame?.url.startsWith(`${APP_ORIGIN}/`) === true

    // Only the main frame of our own page may talk to the main process
    if (frame == null || frame !== window?.webContents.mainFrame || !(appPage || (devOrigin != null && origin === devOrigin))) {
      return { ok: false, error: 'Unknown sender' }
    }

    return await dispatch(routes, channel, input)
  })

  const open = (): void => {
    window = createWindow({ preload: join(import.meta.dirname, '../preload/index.cjs'), icon: join(import.meta.dirname, '../../resources/icon.png'), devUrl })
    window.webContents.on('input-event', () => {
      lastActivity = Date.now()
    })
  }

  setInterval(() => {
    const { session } = context
    const limit = (session?.workspace.settings.autoLockMinutes ?? 0) * 60_000

    // Locking in the middle of a payment would only make its result unclear
    if (session != null && !context.busy && Date.now() - lastActivity > limit && (session.signer != null || session.quick != null || session.workspace.settings.hideOnLock)) {
      lock()
    }
  }, 5_000)
  powerMonitor.on('suspend', lock)
  powerMonitor.on('lock-screen', lock)

  app.on('second-instance', () => {
    window?.restore()
    window?.focus()
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      open()
    }
  })
  app.on('before-quit', () => context.close())
  open()
}

app.on('web-contents-created', (_, contents) => harden(contents, devOrigin))
app.on('window-all-closed', () => app.quit())

if (app.requestSingleInstanceLock()) {
  void app.whenReady().then(() => {
    if (devUrl == null) {
      // On macOS the shortcuts for copy, paste and quit exist only through the menu
      Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null)
    }

    serveRenderer(join(import.meta.dirname, '../renderer'))
    start()
  })
} else {
  app.quit()
}
