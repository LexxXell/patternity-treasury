import type { AddressData, Network, ProjectData, SendPreview, TreasuryData } from '../../shared/types'
import type { DonationConfig, DonationRecipient } from '../../shared/donation'
import { sameAsset } from '../../shared/assets'
import { RESERVE_ACCOUNT } from '../../shared/constants'
import type { PlatformDocument } from '../services/PlatformService'
import type { ShareBody } from '../services/ShareService'
import type { TreasuryContext } from '../TreasuryContext'
import type { CoreController } from './CoreController'

const PURPOSE = 'Donations'

/**
 * Voluntary donations to Patternity. The recipient is an address of a public treasury owned
 * by a configured identity. Everything after that is an ordinary payment of CoreController.
 */
export class DonationController {
  /** The newest revision seen of every document, by the question that was asked, until the application is closed */
  private readonly revisions = new Map<string, Map<string, number>>()

  constructor (
    private readonly context: TreasuryContext,
    private readonly core: CoreController
  ) {}

  recipients = async (): Promise<DonationRecipient[]> => {
    const { workspace } = this.context.requireSession()
    const { network } = workspace
    const config = this.context.donations[network]

    if (config == null) {
      throw new Error(`Donations are not available on ${network} yet: Patternity has not published an address for them`)
    }

    const access = await this.publicAccess(network, config)
    const { organization, address } = await this.designated(network, config, access)

    if (this.context.owned(workspace).has(address)) {
      throw new Error('This treasury is the one that receives the donations')
    }

    // An address record has no blockchain, which means Dash
    return [{ organization, network, asset: this.context.dash.asset, address }]
  }

  prepare = async ({ projectId, address, amount }: { projectId: string | null, address: string, amount: bigint }): Promise<SendPreview> => {
    this.context.requireRecovered()

    if (this.context.readOnly) {
      throw new Error('This wallet can only be viewed')
    }

    const recipient = (await this.recipients()).find(({ asset }) => sameAsset(asset, this.context.chain.asset))

    if (recipient?.address !== address) {
      throw new Error('Patternity has changed its donation address. Close this window and open it again')
    }

    return await this.core.prepareSend({ source: { projectIds: [projectId], addressIds: [] }, recipient: address, amount, allowMixing: false, note: 'Support Patternity', category: 'Donation' })
  }

  /** The document that makes the treasury public, only from the configured owner */
  private async publicAccess (network: Network, { identityId, treasuryId }: DonationConfig): Promise<ShareBody> {
    const shareContractId = this.context.shareContracts[network]

    if (shareContractId == null) {
      throw new Error(`Public treasuries are not available on ${network} yet`)
    }

    const documents = await this.context.platformSource(network).shareDocuments(shareContractId, { ownerId: identityId, documentType: 'publicAccess' })
    const document = documents.find(({ ownerId, properties }) => ownerId === identityId && Buffer.from(properties.treasuryId).toString('hex') === treasuryId)
    this.assertNotOlder(`${network}/access`, document != null ? [document] : [])
    const access = document != null ? this.context.share.openPublic(network, shareContractId, document) : null

    if (access == null) {
      throw new Error('The treasury of Patternity is not public at the moment')
    }

    if (access.contractId !== this.context.contractRegistry[network]) {
      throw new Error('The treasury of Patternity uses an unknown Data Contract')
    }

    return access
  }

  /** A node behind the network could bring back an address that is not in use any more */
  private assertNotOlder (question: string, documents: Array<{ documentId: string, revision: number }>): void {
    const answer = new Map(documents.map(({ documentId, revision }) => [documentId, revision]))

    // The application never deletes a document, so a missing one is an older state as well
    if ([...this.revisions.get(question) ?? []].some(([documentId, revision]) => (answer.get(documentId) ?? 0) < revision)) {
      throw new Error('Dash Platform returned an older state than before, try again in a minute')
    }

    this.revisions.set(question, answer)
  }

  /** The newest address in use with the purpose Donations. It has to follow from the published key of its account */
  private async designated (network: Network, { identityId, treasuryId, projectId }: DonationConfig, { contractId, metadataKey }: ShareBody): Promise<{ organization: string, address: string }> {
    const source = this.context.platformSource(network)
    const [treasuries, documents] = await Promise.all([source.treasuries(contractId, identityId), source.records(contractId, identityId, treasuryId)])
    const owned = [...treasuries, ...documents]

    if (owned.some(({ ownerId }) => ownerId !== identityId)) {
      throw new Error('The donation address of Patternity can not be verified')
    }

    this.assertNotOlder(`${network}/records`, owned)
    const key = Uint8Array.from(Buffer.from(metadataKey, 'hex'))
    const read = ({ recordId, payload }: PlatformDocument): Array<{ id: string, kind: string, data: unknown }> => {
      // Contacts are for the owner only
      if (this.context.cipher.isOwnerPayload(payload)) {
        return []
      }

      const documentType = recordId === treasuryId ? 'treasury' : 'record'

      return [{ id: recordId, ...this.context.cipher.decrypt(key, { network, contractId, ownerId: identityId, treasuryId, recordId, documentType }, payload) }]
    }
    const records = [...treasuries.filter(document => document.treasuryId === treasuryId), ...documents].flatMap(read)
    const treasury = records.find(({ id, kind }) => id === treasuryId && kind === 'treasury')?.data as TreasuryData | undefined
    const project = projectId != null ? records.find(({ id, kind }) => id === projectId && kind === 'project')?.data as ProjectData | undefined : undefined
    const accountKey = projectId != null ? project?.accountKey : treasury?.accountKey
    const accountIndex = projectId != null ? project?.accountIndex : RESERVE_ACCOUNT

    if (treasury == null || accountKey == null || accountIndex == null || project?.archived === true) {
      throw new Error('The donation address of Patternity can not be verified')
    }

    const [address] = records.filter(({ kind }) => kind === 'address').map(({ data }) => data as AddressData)
      .filter(data => data.purpose === PURPOSE && data.projectId === projectId && data.branch === 0 && !data.archived)
      .sort((a, b) => b.createdAt - a.createdAt)

    if (address == null) {
      throw new Error('Patternity has no address for donations at the moment')
    }

    const xpub = this.context.dash.keys.accountXpubOf(accountKey, network)

    if (address.accountIndex !== accountIndex || this.context.dash.deriveAddress(xpub, network, address.branch, address.index) !== address.address) {
      throw new Error('The donation address of Patternity can not be verified')
    }

    return { organization: treasury.name, address: address.address }
  }
}
