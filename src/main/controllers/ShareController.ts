import { RESERVE_ACCOUNT, VIEWER_URL } from '../../shared/constants'
import { encodeViewAccess } from '../../shared/viewLink'
import { ACCOUNT_GAP } from '../constants'
import { isPin } from '../services/VaultService'
import type { TreasuryContext } from '../TreasuryContext'

/** Read access for other people and devices */
export class ShareController {
  constructor (private readonly context: TreasuryContext) {}

  /**
   * A link that opens the published treasury in the viewer. It can not be revoked,
   * so the master password is asked even while the treasury is open.
   */
  viewLink = async (password: string): Promise<string> => {
    const session = this.context.requireRecovered()
    const { workspace } = session

    if (isPin(password)) {
      throw new Error('A view link needs the master password, not the PIN')
    }

    // The viewer is a prototype on a shared host, see docs/SECURITY.md
    if (workspace.network !== 'testnet') {
      throw new Error('View links work only on testnet for now')
    }

    if (workspace.identity == null || workspace.contractId == null || this.context.record(workspace, 'treasury', workspace.treasuryId)?.documentId == null) {
      throw new Error('Publish the records first, the viewer reads them from Platform')
    }

    const { identity, contractId, network, treasuryId, metadataKey, xpubs } = workspace
    await this.context.withSeed(session, password, async () => {})

    // A few more than needed, so the link also shows the next projects
    const projects = this.context.recordsOf(workspace, 'project').map(({ data }) => data.accountIndex)
    const last = Math.max(RESERVE_ACCOUNT, ...projects) + ACCOUNT_GAP
    const accounts = xpubs.slice(0, last + 1).map((xpub, account) => ({ account, ...this.context.keys.accountPublicKey(xpub, network) }))

    return `${VIEWER_URL}#${encodeViewAccess({ network, identityId: identity.id, contractId, treasuryId, metadataKey, accounts })}`
  }
}
