import type { Bridge, Channel, Input, Reply } from '../shared/api'
import { EXPLORER_TX } from '../shared/constants'
import { uncoveredProjects } from '../shared/viewLink'
import { CoreController } from '../main/controllers/CoreController'
import { ExportController } from '../main/controllers/ExportController'
import { PlatformController } from '../main/controllers/PlatformController'
import type { WorkspaceStore } from '../main/services/WorkspaceStore'
import { TreasuryContext } from '../main/TreasuryContext'
import { loadRecords, openSession } from './access'

/** A refresh right after the first load would only repeat it */
const FRESH_MS = 10_000

function download (name: string, text: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

/** The same logic as in the application, without a vault, files and everything that signs */
export async function connect (link: string, onClose: () => void, onStep: (text: string) => void): Promise<Bridge> {
  const listeners = new Set<() => void>()
  const store = { list: async () => [], writeWorkspace: async () => {} } as unknown as WorkspaceStore
  const context = new TreasuryContext({ root: '', store, readOnly: true, onChange: () => listeners.forEach(listener => listener()) })
  onStep('Looking for the treasury on Dash Platform…')
  const { workspace } = await openSession(context, link)
  const core = new CoreController(context)
  const platform = new PlatformController(context, core)
  const reports = new ExportController(context)
  const balances = async (): Promise<void> => {
    await core.refresh()
    const uncovered = uncoveredProjects(account => workspace.xpubs[account] != null, context.recordsOf(workspace, 'project').map(({ data }) => data))
    workspace.core.warning = [workspace.core.warning, uncovered].filter(text => text != null).join(' ') || null
  }
  const refresh = async (): Promise<void> => {
    if (Date.now() - (workspace.core.lastSync ?? 0) < FRESH_MS) {
      return
    }

    // Balances stay useful without the names, the view shows what is missing
    await loadRecords(context, platform).catch(() => {})
    await balances()
  }

  const routes: { [K in Channel]?: (input: Input<K>) => unknown } = {
    'state.get': async () => await context.state(),
    'core.refresh': refresh,
    'platform.pull': async () => await platform.pull(),
    'treasury.close': onClose,
    'app.openLink': ({ kind, value }) => {
      const url = kind === 'transaction' ? `${EXPLORER_TX[workspace.network]}${encodeURIComponent(value)}` : value

      if (!url.startsWith('https://')) {
        throw new Error('Only https links can be opened')
      }

      window.open(url, '_blank', 'noopener,noreferrer')
    },
    'report.save': ({ report, scope }) => {
      const { name, csv } = reports.report(report, scope)
      download(name, csv)

      return { path: `your downloads, ${name}` }
    }
  }

  onStep('Reading the encrypted records from Dash Platform…')
  await loadRecords(context, platform)
  onStep('Reading balances and history…')
  await balances()

  return {
    invoke: async (channel, input) => {
      const route = routes[channel] as ((input: unknown) => unknown) | undefined

      try {
        return route != null ? { ok: true, value: await route(input) } as Reply<never> : { ok: false, error: 'The viewer can only read' }
      } catch (error) {
        return { ok: false, error: (error as Error).message }
      }
    },
    onChange: listener => {
      listeners.add(listener)

      return () => { listeners.delete(listener) }
    }
  }
}
