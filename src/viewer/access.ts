import { DEFAULT_DUST_LIMIT, RESERVE_ACCOUNT } from '../shared/constants'
import type { Network } from '../shared/types'
import { parseViewLink, type ViewAccess, type ViewLink } from '../shared/viewLink'
import type { PlatformController } from '../main/controllers/PlatformController'
import type { ShareBody } from '../main/services/ShareService'
import type { VaultFile } from '../main/services/VaultService'
import { emptySharing, type Workspace } from '../main/services/WorkspaceStore'
import type { Session, TreasuryContext } from '../main/TreasuryContext'

const CLOSED = 'The owner closed this link'

/**
 * Turns a link into the access it stands for. The documents come from the nodes of
 * Dash Platform with a proof that the SDK verifies, no server of ours takes part.
 */
export async function resolveAccess (context: TreasuryContext, link: ViewLink): Promise<ViewAccess> {
  if (link.kind === 'legacy') {
    return link.access
  }

  for (const [network, shareContractId] of Object.entries(context.shareContracts) as Array<[Network, string | null]>) {
    if (shareContractId == null) {
      continue
    }

    const { share } = context
    const [document] = await context.platformSource(network).shareDocuments(shareContractId, link.kind === 'private'
      ? { lookupId: share.derive(link.secret).lookupId }
      : { publicId: link.publicId })

    if (document == null) {
      continue
    }

    const { ownerId, properties } = document
    let body: ShareBody | null

    if (link.kind === 'private') {
      body = properties.payload != null ? share.openAccess(link.secret, { network, shareContractId, ownerId }, properties.payload) : null
    } else {
      body = share.openPublic(network, shareContractId, document)
    }

    if (body == null) {
      throw new Error(CLOSED)
    }

    return { network, identityId: ownerId, ...body, accounts: [] }
  }

  throw new Error('Dash Platform knows no such link')
}

function workspaceOf (access: ViewAccess, xpubs: string[]): Workspace {
  const { network, identityId, contractId, treasuryId, metadataKey } = access

  return {
    version: 1,
    network,
    fingerprint: treasuryId.slice(0, 8),
    metadataKey,
    // Only names records that nobody published, so it is not a part of the link
    indexKey: '00'.repeat(32),
    contactKey: null,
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
    sharing: emptySharing(null),
    settings: { autoLockMinutes: 240, hideOnLock: false, dustLimit: DEFAULT_DUST_LIMIT, showPrice: true },
    pin: null
  }
}

/** Opens the treasury of a link for reading: no vault, no signer, nothing that could pay */
export async function openSession (context: TreasuryContext, link: string): Promise<Session> {
  const access = await resolveAccess(context, parseViewLink(link))
  const xpubs: string[] = []

  for (const { account, publicKey, chainCode } of access.accounts) {
    xpubs[account] = context.dash.keys.publicXpub(publicKey, chainCode, access.network)
  }

  context.session = { id: 'viewer', vault: null as unknown as VaultFile, workspaceKey: new Uint8Array(), workspace: workspaceOf(access, xpubs), keyringEnabled: false, signer: null, quick: null }

  return context.session
}

/**
 * Loads the records and takes the public keys of new projects from them. A long link shows
 * its balances even without the records, a short one has nothing to show then.
 */
export async function loadRecords (context: TreasuryContext, platform: PlatformController): Promise<void> {
  const { workspace } = context.requireSession()
  let failure: unknown = null
  await platform.pull().catch(error => { failure = error })

  const accounts = [
    { accountIndex: RESERVE_ACCOUNT, accountKey: context.record(workspace, 'treasury', workspace.treasuryId)?.data.accountKey },
    ...context.recordsOf(workspace, 'project').map(({ data }) => data)
  ]

  for (const { accountIndex, accountKey } of accounts) {
    if (accountKey != null && workspace.xpubs[accountIndex] == null) {
      workspace.xpubs[accountIndex] = context.dash.keys.accountXpubOf(accountKey, workspace.network)
    }
  }

  if (workspace.xpubs[RESERVE_ACCOUNT] == null) {
    throw failure ?? new Error('The records of this treasury could not be read')
  }
}
