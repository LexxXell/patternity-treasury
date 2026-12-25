import { HDKey } from '@scure/bip32'
import type { Bridge, Channel, Input, Reply } from '../shared/api'
import { DEFAULT_DUST_LIMIT, EXPLORER_TX } from '../shared/constants'
import { uncoveredProjects, type ViewAccess } from '../shared/viewLink'
import { CoreController } from '../main/controllers/CoreController'
import { ExportController } from '../main/controllers/ExportController'
import { PlatformController } from '../main/controllers/PlatformController'
import { HD_VERSIONS } from '../main/services/KeyService'
import type { VaultFile } from '../main/services/VaultService'
import type { Workspace, WorkspaceStore } from '../main/services/WorkspaceStore'
import { TreasuryContext } from '../main/TreasuryContext'

/** A refresh right after the first load would only repeat it */
const FRESH_MS = 10_000

function workspaceOf (access: ViewAccess): Workspace {
  const { network, identityId, contractId, treasuryId, metadataKey } = access
  const xpubs: string[] = []

  for (const { account, publicKey, chainCode } of access.accounts) {
    xpubs[account] = new HDKey({ versions: HD_VERSIONS[network], publicKey, chainCode, depth: 3 }).publicExtendedKey
  }

  return {
    version: 1,
    network,
    fingerprint: treasuryId.slice(0, 8),
    metadataKey,
    // Only names records that nobody published, so it is not a part of the link
    indexKey: '00'.repeat(32),
    xpubs,
    treasuryId,
    createdHere: false,
    recovery: { complete: true, message: null },
    identity: { id: identityId, index: 0 },
    contractId,
    records: [],
    nextIndex: {},
    core: { lastSync: null, lastError: null, warning: null, tip: null, addresses: {}, txs: [], utxos: [] },
    platform: { credits: null, lastPull: null, lastSync: null, lastError: null, lastResult: null },
    sends: [],
    assetLocks: [],
    projectIdentities: {},
    settings: { autoLockMinutes: 240, hideOnLock: false, dustLimit: DEFAULT_DUST_LIMIT },
    pin: null
  }
}

function download (name: string, text: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

/** The same logic as in the application, without a vault, files and everything that signs */
export async function connect (access: ViewAccess, onClose: () => void): Promise<{ bridge: Bridge, load: (onStep: (text: string) => void) => Promise<void> }> {
  const listeners = new Set<() => void>()
  const store = { list: async () => [], writeWorkspace: async () => {} } as unknown as WorkspaceStore
  const context = new TreasuryContext({ root: '', store, readOnly: true, onChange: () => listeners.forEach(listener => listener()) })
  context.session = { id: 'viewer', vault: null as unknown as VaultFile, workspaceKey: new Uint8Array(), workspace: workspaceOf(access), keyringEnabled: false, signer: null, quick: null }

  const { workspace } = context.session
  const core = new CoreController(context)
  const platform = new PlatformController(context, core)
  const reports = new ExportController(context)
  const balances = async (): Promise<void> => {
    await core.refresh()
    const uncovered = uncoveredProjects(access, context.recordsOf(workspace, 'project').map(({ data }) => data))
    workspace.core.warning = [workspace.core.warning, uncovered].filter(text => text != null).join(' ') || null
  }
  const refresh = async (): Promise<void> => {
    if (Date.now() - (workspace.core.lastSync ?? 0) < FRESH_MS) {
      return
    }

    // Balances stay useful without the names, the view shows what is missing
    await platform.pull().catch(() => {})
    await balances()
  }

  const routes: { [K in Channel]?: (input: Input<K>) => unknown } = {
    'state.get': async () => await context.state(),
    'core.refresh': refresh,
    'platform.pull': async () => await platform.pull(),
    'treasury.close': onClose,
    'app.openLink': ({ kind, value }) => {
      const url = kind === 'transaction' ? `${EXPLORER_TX[access.network]}${encodeURIComponent(value)}` : value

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

  return {
    bridge: {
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
    },
    load: async onStep => {
      onStep('Reading the encrypted records from Dash Platform…')
      await platform.pull().catch(() => {})
      onStep('Reading balances and history…')
      await balances()
    }
  }
}
