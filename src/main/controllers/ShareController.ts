import { RESERVE_ACCOUNT, VIEWER_URL } from '../../shared/constants'
import type { CardDesign } from '../../shared/types'
import { encodePrivateLink, encodeViewAccess } from '../../shared/viewLink'
import { unassignedAccount } from '../../shared/accounts'
import { ACCOUNT_GAP } from '../constants'
import type { PlatformSigner, PlatformSource, ShareDocument, ShareWrite } from '../services/PlatformService'
import type { ShareBody, ShareContext } from '../services/ShareService'
import { isPin } from '../services/VaultService'
import type { StoredLink, Workspace } from '../services/WorkspaceStore'
import type { Session, TreasuryContext } from '../TreasuryContext'
import type { PlatformController } from './PlatformController'

/** A taken id is a matter of chance or of an attack, neither repeats this often */
const ID_ATTEMPTS = 3

const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
const fromHex = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'))

interface Place extends ShareContext {
  source: PlatformSource
}

/**
 * Read access for other people and devices. The documents of the links hold only what
 * never changes, the projects bring their public keys in their own records. So new
 * projects reach every link with the ordinary synchronization, and no link is updated.
 */
export class ShareController {
  constructor (private readonly context: TreasuryContext, private readonly platform: PlatformController) {}

  /** Returns the id of the link, its address is given out only after Platform has the document */
  create = async (label: string, password: string): Promise<string> => {
    const session = this.requirePublished()
    const { sharing } = session.workspace
    this.assertMasterPassword(password)

    if (sharing.links.some(link => link.label.toLowerCase() === label.toLowerCase())) {
      throw new Error('A link with this name already exists')
    }

    await this.requireVisible(session.workspace)

    return await this.authorized(session, password, async signer => {
      const link: StoredLink = { secret: toHex(this.context.share.newSecret()), label, createdAt: Date.now(), state: 'publishing', documentId: null, revision: 1 }

      // On the disk before Platform, so a lost answer does not lose the link
      sharing.links.push(link)
      await this.publishRecords(session)
      await this.reconcile(session, signer)

      return this.linkId(link)
    })
  }

  /** The address of a private link. It opens the whole treasury, so the PIN or the master password is asked */
  reveal = async (id: string, password: string): Promise<string> => {
    const session = this.context.requireSession()
    const link = this.find(session.workspace, id)
    await this.context.withSeed(session, password, async () => {})

    if (link.state !== 'active') {
      throw new Error('The link is not published yet')
    }

    return `${VIEWER_URL}#${encodePrivateLink(fromHex(link.secret))}`
  }

  /** Empties the document. Who opened the link before may have kept the keys, that can not be undone */
  close = async (id: string, password: string): Promise<void> => {
    const session = this.requirePublished()
    const link = this.find(session.workspace, id)

    await this.authorized(session, password, async signer => {
      link.state = 'closing'
      await this.context.persist(session)
      await this.reconcile(session, signer)
    })
  }

  setPublic = async (input: { enabled: boolean, password: string, confirmation: string }): Promise<void> => {
    const session = this.requirePublished()
    const { workspace } = session
    const { sharing } = workspace

    if (input.enabled) {
      this.assertMasterPassword(input.password)

      if (input.confirmation.trim() !== this.context.record(workspace, 'treasury', workspace.treasuryId)?.data.name) {
        throw new Error('Type the name of the treasury to confirm that everything becomes public')
      }

      await this.requireVisible(workspace)
    }

    await this.authorized(session, input.password, async signer => {
      // The id may exist since an earlier installation, it must stay the same
      await this.refresh()

      if (sharing.public == null) {
        if (!input.enabled) {
          return
        }

        const salt = this.context.share.newSalt()
        sharing.public = { publicId: this.publicId(session, salt), salt: toHex(salt), enabled: true, dirty: true, documentId: null, revision: 1 }
      } else if (sharing.public.enabled !== input.enabled) {
        sharing.public.enabled = input.enabled
        sharing.public.dirty = true
      }

      if (input.enabled) {
        await this.publishRecords(session)
      }

      await this.reconcile(session, signer)
    })
  }

  setCardDesign = async (design: CardDesign | null): Promise<void> => {
    const session = this.context.requireSession()
    session.workspace.sharing.card = design
    await this.context.persist(session)
  }

  /** Loads the links of this treasury, also those made in another installation. Free of charge */
  refresh = async (): Promise<void> => {
    const session = this.context.requireSession()

    if (this.place(session.workspace) != null && session.workspace.sharing.key != null) {
      await this.context.exclusive('share', async () => await this.pull(session))
    }
  }

  /** Before the records are published: the projects of a shared treasury carry their public keys */
  prepareRecords = async (): Promise<void> => {
    const session = this.context.requireSession()
    // Another installation may have shared the treasury since
    await this.refresh()
    const { links, public: open } = session.workspace.sharing

    if (links.length > 0 || open?.enabled === true) {
      await this.platform.pull()
      this.addAccountKeys(session.workspace)
      await this.context.persist(session)
    }
  }

  /** Finishes what was interrupted. Does nothing when every link is as it should be */
  synchronize = async (): Promise<void> => {
    const session = this.context.requireSession()
    const { links, public: open } = session.workspace.sharing

    if (session.signer != null && (links.some(({ state }) => state !== 'active') || open?.dirty === true)) {
      await this.reconcile(session, session.signer)
    }
  }

  /** The same with a password, when signing is locked */
  retry = async (password: string): Promise<void> => {
    const session = this.requirePublished()

    await this.authorized(session, password, async signer => {
      // Closing does not wait for records that can not be published
      await this.reconcile(session, signer, true)
      await this.publishRecords(session)
      await this.reconcile(session, signer)
    })
  }

  /** The self-contained link: long, but it needs no document of its own */
  viewLink = async (password: string): Promise<string> => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    this.assertMasterPassword(password)

    // The viewer is a preview, see docs/SECURITY.md
    if (workspace.network !== 'testnet') {
      throw new Error('View links work only on testnet for now')
    }

    const { identity, contractId, network, treasuryId, metadataKey, xpubs } = workspace

    if (identity == null || contractId == null || !this.isPublished(workspace)) {
      throw new Error('Publish the records first, the viewer reads them from Platform')
    }

    await this.context.withSeed(session, password, async () => {})

    // A few more than needed, so the link also shows the next projects
    const last = this.context.highestAccount(workspace) + ACCOUNT_GAP
    const accounts = xpubs.slice(0, last + 1).map((xpub, account) => ({ account, ...this.context.dash.keys.accountPublicKey(xpub, network) }))

    return `${VIEWER_URL}#${encodeViewAccess({ network, identityId: identity.id, contractId, treasuryId, metadataKey, accounts })}`
  }

  /** Signing for one operation. What was locked before is locked again afterwards */
  private async authorized<T> (session: Session, password: string, work: (signer: PlatformSigner) => Promise<T>): Promise<T> {
    const locked = session.signer == null

    await this.context.withSeed(session, password, async seed => this.context.ensureOwnerKeys(session.workspace, seed))

    if (locked) {
      await this.platform.unlock(password)
    }

    try {
      if (session.signer == null) {
        throw new Error('Unlock Platform signing with the master password first')
      }

      return await work(session.signer)
    } finally {
      if (locked && this.context.session === session) {
        this.context.lockPlatform()
      }
    }
  }

  private async publishRecords (session: Session): Promise<void> {
    // The current records first, those of another installation need a key as well
    await this.platform.pull()
    this.addAccountKeys(session.workspace)
    await this.context.persist(session)

    if (this.context.sync.pending(session.workspace.records).length > 0) {
      await this.platform.synchronize()
    }
  }

  /** The records carry the keys of the projects, so money of an account without one would be missing without a word */
  private assertVisible (workspace: Workspace): void {
    const hidden = this.hiddenAccounts(workspace)

    if (hidden.length > 0) {
      throw new Error(`The link would not show all the money: ${hidden.join(', ')}. Send it to the reserve or to a project first`)
    }
  }

  /** The project of such an account may exist and only wait to be loaded */
  private async requireVisible (workspace: Workspace): Promise<void> {
    if (this.hiddenAccounts(workspace).length > 0) {
      await this.platform.pull()
      this.assertVisible(workspace)
    }
  }

  private hiddenAccounts (workspace: Workspace): string[] {
    const owned = this.context.owned(workspace)
    const accounts = this.context.coins(workspace, owned).utxos.map(({ address }) => owned.get(address)?.projectId ?? null).filter(id => unassignedAccount(id) != null)

    return [...new Set(accounts)].map(id => this.context.projectName(workspace, id))
  }

  /** A link without the published keys would hide money, or not open at all */
  private assertKeysPublished (workspace: Workspace): void {
    const treasury = this.context.record(workspace, 'treasury', workspace.treasuryId)
    const incomplete = [...(treasury != null ? [treasury] : []), ...this.context.recordsOf(workspace, 'project')]
      .filter(({ data, documentId, conflict }) => conflict != null || documentId == null || data.accountKey == null)

    if (treasury == null || incomplete.length > 0) {
      throw new Error(`The link is not published yet, it would be incomplete. Resolve the conflicts and publish the changes first: ${incomplete.map(({ data }) => data.name).join(', ')}`)
    }
  }

  private addAccountKeys (workspace: Workspace): void {
    const { keys } = this.context.dash
    const treasury = this.context.record(workspace, 'treasury', workspace.treasuryId)
    const accounts = [
      ...(treasury != null ? [{ record: treasury, account: RESERVE_ACCOUNT }] : []),
      ...this.context.recordsOf(workspace, 'project').map(record => ({ record, account: record.data.accountIndex }))
    ]

    for (const { record, account } of accounts) {
      const xpub = workspace.xpubs[account]
      const accountKey = xpub != null ? keys.accountKey(xpub, workspace.network) : undefined

      // A conflict is decided by the user first
      if (accountKey != null && record.data.accountKey !== accountKey && record.conflict == null) {
        this.context.putRecord(workspace, record.kind, record.id, { ...record.data, accountKey } as never)
      }
    }
  }

  /** Platform first, then only what it lacks: a repeated call never writes twice */
  private async reconcile (session: Session, signer: PlatformSigner, closingOnly: boolean = false): Promise<void> {
    const { sharing } = session.workspace

    await this.context.exclusive('share', async () => {
      try {
        await this.pull(session)
        await this.pushClosed(session, signer)

        if (!closingOnly) {
          await this.pushOpen(session, signer)
        }

        sharing.lastError = null
      } catch (error) {
        sharing.lastError = (error as Error).message
        throw error
      } finally {
        await this.context.persist(session)
      }
    })
  }

  private async pull (session: Session): Promise<void> {
    const { workspace } = session
    const { sharing } = workspace
    const place = this.place(workspace)

    if (place == null || sharing.key == null) {
      return
    }

    const [privateDocuments, publicDocuments] = await Promise.all((['privateAccess', 'publicAccess'] as const)
      .map(async documentType => await place.source.shareDocuments(place.shareContractId, { ownerId: place.ownerId, documentType })))

    for (const document of privateDocuments) {
      this.adoptLink(workspace, place, document)
    }

    const open = publicDocuments.find(({ properties }) => toHex(properties.treasuryId) === workspace.treasuryId)

    // A node behind the network, the local state is newer
    const outdated = open != null && sharing.public?.documentId === open.documentId && open.revision < sharing.public.revision

    if (open != null && !outdated) {
      const enabled = open.properties.payload != null
      const intent = sharing.public?.dirty === true ? sharing.public.enabled : enabled

      // The id of Platform wins, people may already have it
      sharing.public = { publicId: toHex(open.properties.publicId), salt: toHex(open.properties.salt), enabled: intent, dirty: intent !== enabled, documentId: open.documentId, revision: open.revision }
    }

    sharing.lastSync = Date.now()
    await this.context.persist(session)
  }

  private adoptLink (workspace: Workspace, place: Place, document: ShareDocument): void {
    const { sharing } = workspace
    const { documentId, revision, properties: { lookupId, payload, ownerNote } } = document
    const known = sharing.links.find(link => this.linkId(link) === toHex(lookupId))

    if (payload == null) {
      // Closed here or by another installation
      sharing.links = sharing.links.filter(link => link !== known)

      // A node behind the network may still show it as open
      if (sharing.closed?.includes(toHex(lookupId)) !== true) {
        sharing.closed = [...sharing.closed ?? [], toHex(lookupId)]
      }

      return
    }

    // Closed for good, or a node behind the network
    if (sharing.closed?.includes(toHex(lookupId)) === true || (known != null && revision < known.revision)) {
      return
    }

    if (known != null) {
      Object.assign(known, { documentId, revision, state: known.state === 'closing' ? 'closing' : 'active' })
      return
    }

    const note = ownerNote != null ? this.context.share.openNote(fromHex(sharing.key ?? ''), place, workspace.treasuryId, lookupId, ownerNote) : null

    if (note != null && toHex(this.context.share.derive(note.secret).lookupId) === toHex(lookupId)) {
      sharing.links.push({ secret: toHex(note.secret), label: note.label, createdAt: note.createdAt, state: 'active', documentId, revision })
    }
  }

  /** Before anything is published: taking access away never waits for something else */
  private async pushClosed (session: Session, signer: PlatformSigner): Promise<void> {
    const { workspace } = session
    const { sharing } = workspace
    const { share } = this.context
    const place = this.requirePlace(workspace)

    if (sharing.public?.enabled === false) {
      await this.pushPublic(session, signer, place)
    }

    for (const link of sharing.links.filter(({ state }) => state === 'closing')) {
      if (link.documentId != null) {
        // The emptied document keeps its id. After a deletion a former viewer could put
        // another treasury under the same link
        await this.write(place, { documentType: 'privateAccess', properties: { lookupId: share.derive(fromHex(link.secret)).lookupId }, documentId: link.documentId, revision: link.revision + 1 }, signer)
        sharing.closed = [...sharing.closed ?? [], this.linkId(link)]
      }

      sharing.links = sharing.links.filter(item => item !== link)
      await this.context.persist(session)
    }
  }

  private async pushOpen (session: Session, signer: PlatformSigner): Promise<void> {
    const { workspace } = session
    const { sharing } = workspace
    const { share } = this.context
    const place = this.requirePlace(workspace)
    const body = this.body(workspace)

    if (sharing.links.some(({ state }) => state === 'publishing') || (sharing.public?.dirty === true && sharing.public.enabled)) {
      this.assertKeysPublished(workspace)
      this.assertVisible(workspace)
    }

    for (const link of sharing.links.filter(({ state }) => state === 'publishing')) {
      const { documentId } = await this.claim(place, signer, () => {
        const secret = fromHex(link.secret)

        return {
          lookupId: share.derive(secret).lookupId,
          payload: share.sealAccess(secret, place, body),
          ownerNote: share.sealNote(fromHex(sharing.key ?? ''), place, workspace.treasuryId, { secret, label: link.label, createdAt: link.createdAt })
        }
      }, async () => {
        link.secret = toHex(share.newSecret())
        await this.context.persist(session)
      })

      Object.assign(link, { documentId, revision: 1, state: 'active' })
      await this.context.persist(session)
    }

    await this.pushPublic(session, signer, place)
  }

  private async pushPublic (session: Session, signer: PlatformSigner, place: Place): Promise<void> {
    const { workspace } = session
    const { sharing } = workspace
    const { share } = this.context
    const open = sharing.public

    if (open?.dirty !== true) {
      return
    }

    const properties = (): Record<string, Uint8Array> => ({
      publicId: fromHex(open.publicId),
      treasuryId: fromHex(workspace.treasuryId),
      salt: fromHex(open.salt),
      ...(open.enabled ? { payload: share.encodeBody(this.body(workspace)) } : {})
    })

    if (open.documentId != null) {
      await this.write(place, { documentType: 'publicAccess', properties: properties(), documentId: open.documentId, revision: open.revision + 1 }, signer)
      open.revision++
    } else if (open.enabled) {
      open.documentId = (await this.claim(place, signer, properties, async () => {
        const salt = share.newSalt()
        open.salt = toHex(salt)
        open.publicId = this.publicId(session, salt)
        await this.context.persist(session)
      })).documentId
    } else {
      sharing.public = null
    }

    open.dirty = false
    await this.context.persist(session)
  }

  /** Creates a document under a unique id. A foreign document there means another id, our own one a lost answer */
  private async claim (place: Place, signer: PlatformSigner, properties: () => Record<string, Uint8Array>, renew: () => Promise<void>): Promise<{ documentId: string }> {
    for (let attempt = 1; ; attempt++) {
      const values = properties()
      const isPrivate = values.lookupId != null

      try {
        return await this.write(place, { documentType: isPrivate ? 'privateAccess' : 'publicAccess', properties: values, documentId: null, revision: 1 }, signer)
      } catch (error) {
        const [taken] = await place.source.shareDocuments(place.shareContractId, isPrivate ? { lookupId: values.lookupId } : { publicId: values.publicId }).catch(() => [])

        if (taken?.ownerId === place.ownerId) {
          return taken
        }

        if (taken == null || attempt === ID_ATTEMPTS) {
          throw error
        }

        await renew()
      }
    }
  }

  private async write (place: Place, write: ShareWrite, signer: PlatformSigner): Promise<{ documentId: string }> {
    const nonce = await place.source.contractNonce(place.ownerId, place.shareContractId)

    return await place.source.writeShare(place.shareContractId, place.ownerId, write, nonce + 1n, signer)
  }

  private body ({ contractId, treasuryId, metadataKey }: Workspace): ShareBody {
    if (contractId == null) {
      throw new Error('The Data Contract is not set')
    }

    return { contractId, treasuryId, metadataKey }
  }

  private place ({ network, identity }: Workspace): Place | null {
    const shareContractId = this.context.shareContracts[network]

    return identity != null && shareContractId != null ? { network, shareContractId, ownerId: identity.id, source: this.context.platformSource(network) } : null
  }

  private requirePlace (workspace: Workspace): Place {
    const place = this.place(workspace)

    if (place == null) {
      throw new Error(`Short links are not available on ${workspace.network} yet`)
    }

    return place
  }

  private publicId ({ workspace }: Session, salt: Uint8Array): string {
    return toHex(this.context.share.publicId(this.requirePlace(workspace), workspace.treasuryId, salt))
  }

  private linkId ({ secret }: StoredLink): string {
    return toHex(this.context.share.derive(fromHex(secret)).lookupId)
  }

  private find (workspace: Workspace, id: string): StoredLink {
    const link = workspace.sharing.links.find(link => this.linkId(link) === id)

    if (link == null) {
      throw new Error('Link not found')
    }

    return link
  }

  private requirePublished (): Session {
    const session = this.context.requireRecovered()
    this.requirePlace(session.workspace)

    if (!this.isPublished(session.workspace)) {
      throw new Error('Publish the records first, the viewer reads them from Platform')
    }

    return session
  }

  private isPublished (workspace: Workspace): boolean {
    return this.context.record(workspace, 'treasury', workspace.treasuryId)?.documentId != null
  }

  private assertMasterPassword (password: string): void {
    if (isPin(password)) {
      throw new Error('This needs the master password, not the PIN')
    }
  }
}
