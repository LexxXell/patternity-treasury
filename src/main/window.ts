import { join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, net, protocol, screen, session, type WebContents } from 'electron'

export const APP_ORIGIN = 'app://treasury'

const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'none'", "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'"
].join('; ')

/** Has to run before the app is ready */
export function registerScheme (): void {
  protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }])
}

/** Serves only the files of the built renderer */
export function serveRenderer (root: string): void {
  protocol.handle('app', async request => {
    const { host, pathname } = new URL(request.url)
    const path = normalize(join(root, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)))

    if (host !== 'treasury' || !path.startsWith(root + sep)) {
      return new Response('Not found', { status: 404 })
    }

    const response = await net.fetch(pathToFileURL(path).toString()).catch(() => null)

    if (response == null) {
      return new Response('Not found', { status: 404 })
    }

    const headers = new Headers(response.headers)
    headers.set('Content-Security-Policy', CSP)
    headers.set('X-Content-Type-Options', 'nosniff')

    return new Response(response.body, { status: response.status, headers })
  })
}

/** No web content can navigate, open windows, ask permissions or embed other pages */
export function harden (contents: WebContents, devOrigin: string | null): void {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-attach-webview', event => event.preventDefault())
  const block = (event: { preventDefault: () => void, url: string }): void => {
    if (devOrigin == null || new URL(event.url).origin !== devOrigin) {
      event.preventDefault()
    }
  }
  contents.on('will-navigate', block)
  contents.on('will-redirect', block)
  contents.on('will-frame-navigate', block)
}

export function createWindow (options: { preload: string, icon: string, devUrl: string | null }): BrowserWindow {
  // Clipboard writes go through a user gesture, everything else is refused
  session.defaultSession.setPermissionRequestHandler((_, permission, callback) => callback(permission === 'clipboard-sanitized-write'))
  session.defaultSession.setPermissionCheckHandler((_, permission) => permission === 'clipboard-sanitized-write')
  session.defaultSession.setSpellCheckerEnabled(false)

  // A display scale of 125% or more leaves less room than the resolution suggests
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  const window = new BrowserWindow({
    width: Math.min(1320, width),
    height: Math.min(860, height),
    minWidth: Math.min(860, width),
    minHeight: Math.min(560, height),
    show: false,
    backgroundColor: '#0d0b27',
    autoHideMenuBar: true,
    icon: options.icon,
    webPreferences: {
      preload: options.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
      devTools: options.devUrl != null
    }
  })

  window.once('ready-to-show', () => window.show())
  void window.loadURL(options.devUrl ?? `${APP_ORIGIN}/`)

  return window
}
