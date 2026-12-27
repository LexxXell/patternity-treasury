import { CONTRACT_REGISTRY, DONATION_REGISTRY, PIN_ATTEMPTS, RESERVE_ACCOUNT, SHARE_CONTRACT_REGISTRY, VIEWER_URL } from '../shared/constants'
import type { AddressData, AddressView, AppState, Branch, FundingSourceView, LocalRecord, Network, PinView, Price, RecordData, RecordDataMap, RecordKind, SharingView, TreasuryData, TreasuryView, Utxo } from '../shared/types'
import type { DonationConfig } from '../shared/donation'
import { unassignedAccount, unassignedId, unknownProject } from '../shared/accounts'
import { fundingType, PURPOSE_FUNDING, type FundingType } from '../shared/funding'
import { encodePublicLink } from '../shared/viewLink'
import { ACCOUNT_GAP, FINAL_CONFIRMATIONS, GAP_LIMIT, SEND_VISIBLE_MS, XPUB_POOL } from './constants'
import type { BlockchainAdapter } from './blockchains/BlockchainAdapter'
import type { CoreSource } from './blockchains/dash/CoreService'
import { DashAdapter } from './blockchains/dash/DashAdapter'
import { ExportService } from './services/ExportService'
import { KeyService } from './services/KeyService'
import { LedgerService, outpoint, type Coins, type OwnedMap, type OwnTransaction, type TxAnnotation } from './services/LedgerService'
import { MetadataCipher, type PayloadContext } from './services/MetadataCipher'
import { NdkService, type NdkPurpose } from './services/NdkService'
import { PlatformService, SdkPlatformSource, type PlatformSigner, type PlatformSource } from './services/PlatformService'
import { coinGeckoPrice, type PriceSource } from './services/PriceService'
import { ShareService } from './services/ShareService'
import { SyncService } from './services/SyncService'
import { isPin, VaultService, type VaultFile } from './services/VaultService'
import { WorkspaceStore, type Workspace } from './services/WorkspaceStore'

/** OS keyring, absent when the system has no secure backend */
export interface Keyring {
  available: () => boolean
  encrypt: (data: string) => Buffer
  decrypt: (data: Buffer) => string
}

export interface ContextOptions {
  root: string
  kdfCost?: number
  keyring?: Keyring
  coreSource?: (network: Network) => CoreSource
  platformSource?: (network: Network) => PlatformSource
  priceSource?: PriceSource
  contractRegistry?: Record<Network, string | null>
  shareContracts?: Record<Network, string | null>
  donations?: Record<Network, DonationConfig | null>
  onChange?: () => void
  /** The viewer keeps nothing, so it brings an empty store */
  store?: WorkspaceStore
  readOnly?: boolean
}

export interface Session {
  id: string
  vault: VaultFile
  workspaceKey: Uint8Array
  workspace: Workspace
  keyringEnabled: boolean
  /** Present only while Platform signing is unlocked */
  signer: PlatformSigner | null
  /** Present only with a PIN, after the master password was typed and until the lock */
  quick: QuickAccess | null
}

export interface QuickAccess {
  seed: Uint8Array
  failures: number
  spent: bigint
}

const EMPTY_TREASURY: TreasuryData = { name: 'Treasury', description: '', website: '', derivationScheme: 1, ndkConfigVersion: 1, createdAt: 0 }

/** Services and the state of the open treasury, shared by the controllers */
export class TreasuryContext {
  readonly store: WorkspaceStore
  readonly vault: VaultService
  readonly keys = new KeyService()
  readonly ndk = new NdkService()
  readonly cipher = new MetadataCipher()
  readonly ledger = new LedgerService()
  readonly platform = new PlatformService()
  readonly sync = new SyncService()
  readonly share = new ShareService()
  readonly exporter = new ExportService()
  readonly keyring: Keyring | null
  /** For Dash Platform: its identities, asset locks and account keys in links are a matter of Dash */
  readonly dash: DashAdapter
  /** Holds the money. The treasury has one blockchain; a second one turns this into a choice by the id of its asset */
  readonly chain: BlockchainAdapter
  readonly contractRegistry: Record<Network, string | null>
  readonly shareContracts: Record<Network, string | null>
  readonly donations: Record<Network, DonationConfig | null>
  priceSource: PriceSource
  /** Public, the same for every treasury, so it is not stored */
  price: Price | null = null
  session: Session | null = null

  /** Grows with every lock, so work that started before one can not leave a secret behind */
  generation = 0

  private readonly platformSources = new Map<Network, PlatformSource>()
  private readonly lanes = new Map<string, Promise<unknown>>()
  private running = 0

  constructor (private readonly options: ContextOptions) {
    this.dash = new DashAdapter(options.coreSource)
    this.chain = this.dash
    this.store = options.store ?? new WorkspaceStore(options.root)
    this.vault = new VaultService(options.kdfCost)
    this.keyring = options.keyring ?? null
    this.priceSource = options.priceSource ?? coinGeckoPrice
    this.contractRegistry = options.contractRegistry ?? CONTRACT_REGISTRY
    this.shareContracts = options.shareContracts ?? SHARE_CONTRACT_REGISTRY
    this.donations = options.donations ?? DONATION_REGISTRY
  }

  platformSource (network: Network): PlatformSource {
    const source = this.platformSources.get(network) ?? this.options.platformSource?.(network) ?? new SdkPlatformSource(network)
    this.platformSources.set(network, source)

    return source
  }

  get readOnly (): boolean {
    return this.options.readOnly === true
  }

  requireSession (): Session {
    if (this.session == null) {
      throw new Error('Treasury is closed')
    }

    return this.session
  }

  /** Metadata may change only when it is known what Platform already holds */
  requireRecovered (): Session {
    const session = this.requireSession()

    if (!session.workspace.recovery.complete) {
      throw new Error('Finish the recovery in Settings, Dash Platform before changing the treasury')
    }

    return session
  }

  async persist (session: Session): Promise<void> {
    // The key of a closed session is wiped, nothing may be written with it
    if (this.session !== session) {
      throw new Error('The treasury was closed during the operation, open it and check the result')
    }

    await this.store.writeWorkspace(session.id, session.workspaceKey, session.workspace)
    this.options.onChange?.()
  }

  /** Operations of one lane run one after another, e.g. two synchronizations. The work gets the generation of the moment it was asked for */
  async exclusive<T> (lane: string, work: (generation: number) => Promise<T>): Promise<T> {
    const previous = this.lanes.get(lane) ?? Promise.resolve()
    const { generation } = this
    const run = previous.catch(() => {}).then(async () => await work(generation))
    this.lanes.set(lane, run.catch(() => {}))
    this.running++

    try {
      return await run
    } finally {
      this.running--
    }
  }

  /** A payment or a synchronization is in progress */
  get busy (): boolean {
    return this.running > 0
  }

  /**
   * The only way to the seed: the master password, or the PIN of this session.
   * `spend` is what the work takes from the wallet, it counts against the limit of the PIN.
   */
  async withSeed<T> (session: Session, secret: string, work: (seed: Uint8Array) => Promise<T>, spend: bigint = 0n): Promise<T> {
    const byPin = isPin(secret)
    const { generation } = this
    const seed = byPin ? this.seedByPin(session, secret, spend) : await this.seedByPassword(session, secret)
    const { quick } = session

    try {
      this.assertUnlocked(session, generation)
      // Whenever the seed is at hand: the accounts beyond the known ones can be scanned from now on
      this.extendAccounts(session.workspace, seed)

      return await work(seed)
    } catch (error) {
      // Nothing was signed, so nothing is taken from the limit
      if (byPin && quick != null) {
        quick.spent -= spend
      }

      throw error
    } finally {
      seed.fill(0)
    }
  }

  /** After a wait: whoever locked the treasury in the meantime does not expect anything to be signed */
  assertUnlocked (session: Session, generation: number): void {
    if (this.session !== session || this.generation !== generation) {
      throw new Error('The treasury was locked in the meantime, enter the password again')
    }
  }

  /**
   * Checks the master password. With a PIN set, the PIN works from now on with a fresh limit.
   * `generation` is the one of the moment when the user typed the password.
   */
  async seedByPassword (session: Session, password: string, generation: number = this.generation): Promise<Uint8Array> {
    const { mnemonic, passphrase } = await this.vault.openSecrets(session.vault, password)
    const seed = this.keys.mnemonicToSeed(mnemonic, passphrase)

    // The treasury could be locked or closed in the meantime, nothing would wipe the seed then
    if (session.workspace.pin != null && this.session === session && this.generation === generation) {
      this.forgetSeed()
      session.quick = { seed: Uint8Array.from(seed), failures: 0, spent: 0n }
    }

    return seed
  }

  private seedByPin (session: Session, pin: string, spend: bigint): Uint8Array {
    const { quick, workspace } = session

    if (workspace.pin == null || quick == null) {
      throw new Error('Enter the master password, the PIN works only after it')
    }

    if (!this.vault.matchesPin(pin, workspace.pin)) {
      quick.failures++
      const left = PIN_ATTEMPTS - quick.failures

      if (left <= 0) {
        this.forgetSeed()
        this.options.onChange?.()
        throw new Error('The PIN was wrong too many times. Enter the master password')
      }

      throw new Error(`The PIN is wrong, ${left} ${left === 1 ? 'attempt' : 'attempts'} left`)
    }

    quick.failures = 0

    if (workspace.pin.limit != null && quick.spent + spend > workspace.pin.limit) {
      throw new Error('This is above the limit of the PIN. Enter the master password')
    }

    quick.spent += spend

    return Uint8Array.from(quick.seed)
  }

  /** Counts a cost that is known only when the seed is already open, before anything is signed */
  chargePin (session: Session, secret: string, cost: bigint): void {
    const { quick, workspace: { pin } } = session

    if (!isPin(secret) || quick == null) {
      return
    }

    if (pin?.limit != null && quick.spent + cost > pin.limit) {
      throw new Error('With the network fee this is above the limit of the PIN. Enter the master password')
    }

    quick.spent += cost
  }

  /** What was signed never left this computer, so it takes nothing from the limit */
  refundPin (quick: QuickAccess | null, secret: string, amount: bigint): void {
    if (isPin(secret) && quick != null) {
      quick.spent -= amount
    }
  }

  /** The last account that a project has or that was used on the chain */
  highestAccount (workspace: Workspace): number {
    return Math.max(0, ...this.recordsOf(workspace, 'project').map(({ data }) => data.accountIndex),
      ...Object.entries(workspace.nextIndex).filter(([, next]) => next > 0).map(([key]) => Number(key.split('/')[0])))
  }

  /** The scan ended because the prepared public keys did, not because the accounts are unused */
  needsAccounts (workspace: Workspace): boolean {
    return !this.readOnly && this.highestAccount(workspace) + ACCOUNT_GAP >= workspace.xpubs.length
  }

  extendAccounts (workspace: Workspace, seed: Uint8Array, highest: number = this.highestAccount(workspace)): void {
    for (let account = workspace.xpubs.length; account < highest + XPUB_POOL; account++) {
      workspace.xpubs.push(this.chain.accountXpub(seed, workspace.network, account))
    }
  }

  /** A workspace of an earlier version lacks the keys that no link holds */
  ensureOwnerKeys (workspace: Workspace, seed: Uint8Array): void {
    const derive = (purpose: NdkPurpose): string => Buffer.from(this.ndk.deriveKey(seed, purpose, workspace.network)).toString('hex')

    workspace.sharing.key ??= derive('share-management')
    workspace.contactKey ??= derive('contact-encryption')
  }

  forgetSeed (): void {
    if (this.session?.quick != null) {
      this.session.quick.seed.fill(0)
      this.session.quick = null
    }
  }

  /** Nothing can be signed without the master password after this */
  lock (): void {
    this.generation++
    this.lockPlatform()
    this.forgetSeed()
  }

  lockPlatform (): void {
    if (this.session?.signer != null) {
      this.session.signer.privateKey.fill(0)
      this.session.signer = null
    }
  }

  close (): void {
    this.lock()
    this.session?.workspaceKey.fill(0)
    this.session = null
  }

  record<K extends RecordKind> (workspace: Workspace, kind: K, id: string): LocalRecord<K> | undefined {
    return workspace.records.find(record => record.id === id && record.kind === kind) as LocalRecord<K> | undefined
  }

  recordsOf<K extends RecordKind> (workspace: Workspace, kind: K): Array<LocalRecord<K>> {
    return workspace.records.filter(record => record.kind === kind) as Array<LocalRecord<K>>
  }

  /** Creates or updates a record and queues it for the synchronization */
  putRecord<K extends RecordKind> (workspace: Workspace, kind: K, id: string, data: RecordDataMap[K]): void {
    const current = this.record(workspace, kind, id)
    this.cipher.assertFits(kind, data)

    if (current?.conflict != null) {
      throw new Error('Resolve the conflict of this record first')
    }

    if (current != null) {
      current.data = data
      current.dirty = true
      current.updatedAt = Date.now()
      return
    }

    workspace.records.push({ id, kind, data, documentId: null, revision: null, dirty: true, conflict: null, updatedAt: Date.now() } as LocalRecord)
  }

  recordId (workspace: Workspace, name: string): string {
    return this.cipher.recordId(Buffer.from(workspace.indexKey, 'hex'), name)
  }

  isUnread (workspace: Workspace, name: string): boolean {
    return workspace.platform.unread?.ids.includes(this.recordId(workspace, name)) === true
  }

  payloadContext (workspace: Workspace, recordId: string): PayloadContext {
    if (workspace.identity == null || workspace.contractId == null) {
      throw new Error('Platform identity or Data Contract is not set')
    }

    return {
      network: workspace.network,
      contractId: workspace.contractId,
      ownerId: workspace.identity.id,
      treasuryId: workspace.treasuryId,
      recordId,
      documentType: recordId === workspace.treasuryId ? 'treasury' : 'record'
    }
  }

  derive (workspace: Workspace, account: number, branch: Branch, index: number): string {
    const xpub = workspace.xpubs[account]

    if (xpub == null) {
      throw new Error('No public key is prepared for this account, unlock the treasury once to extend them')
    }

    return this.chain.deriveAddress(xpub, workspace.network, branch, index)
  }

  /** Everything this installation has signed, also what the network does not have */
  private ownTransactions (workspace: Workspace): Array<OwnTransaction & { sentAt: number }> {
    const accepted = ['sent', 'broadcast', 'proved', 'done']

    return [...workspace.sends, ...workspace.assetLocks]
      .flatMap(({ entry, inputs, createdAt, broadcastAt, status }) => entry != null ? [{ entry, inputs, sentAt: broadcastAt ?? createdAt, accepted: accepted.includes(status) }] : [])
  }

  /** The last state of the data source together with the own payments it does not show yet */
  coins (workspace: Workspace, owned: OwnedMap = this.owned(workspace)): Coins {
    return this.ledger.withOwn(workspace.core, this.ownTransactions(workspace), address => owned.has(address))
  }

  /** The data source has not caught up with a recent payment. An old one is not waited for */
  private settling (workspace: Workspace, waiting: Set<string>): boolean {
    return this.ownTransactions(workspace).some(({ entry: { txid }, sentAt }) => waiting.has(txid) && Date.now() - sentAt < SEND_VISIBLE_MS)
  }

  /** Addresses of payments that are not in a block yet, the source is asked about them in any case: it counts only blocks */
  watched (workspace: Workspace): string[] {
    const owned = this.owned(workspace)
    const heights = new Map(workspace.core.txs.map(({ txid, height }) => [txid, height]))
    const { waiting } = this.coins(workspace, owned)

    const own = this.ownTransactions(workspace)
      .filter(({ entry: { txid }, accepted }) => accepted && (waiting.has(txid) || heights.get(txid) == null))
      .map(({ entry }) => entry)

    return [...new Set([...own, ...workspace.core.txs.filter(({ height }) => height == null)]
      .flatMap(({ inputs, outputs }) => [...inputs, ...outputs])
      .flatMap(({ address }) => address != null && owned.has(address) ? [address] : []))]
  }

  /**
   * Transactions of this installation whose coins another transaction has taken for good.
   * A block without a chain lock may still be replaced, so on its own it proves nothing.
   */
  replaced (workspace: Workspace): Set<string> {
    const { txs, tip } = workspace.core
    const final = txs.filter(({ height, chainLocked }) => height != null && tip != null && height <= tip && (chainLocked || tip - height + 1 >= FINAL_CONFIRMATIONS))

    return this.ledger.replaced(final, this.ownTransactions(workspace))
  }

  /** Coins that may be spent now. Dust and coins of a payment that may still confirm are never offered */
  available (workspace: Workspace, owned: OwnedMap = this.owned(workspace)): Utxo[] {
    const reserved = new Set([
      ...workspace.sends.filter(send => send.status !== 'discarded').flatMap(send => send.inputs),
      ...workspace.assetLocks.filter(lock => lock.status !== 'discarded').flatMap(lock => lock.inputs)
    ])
    // Only what the source lists itself, without the coins that a known transaction has spent
    const listed = new Set(workspace.core.utxos.map(outpoint))
    const dust = this.dust(workspace, owned)
    const locked = new Set(workspace.core.txs.filter(tx => tx.instantLocked).map(tx => tx.txid))

    return this.coins(workspace, owned).utxos.filter(utxo => listed.has(outpoint(utxo)) && owned.has(utxo.address) &&
      !reserved.has(outpoint(utxo)) && !dust.has(outpoint(utxo)) &&
      (utxo.height != null || locked.has(utxo.txid)))
  }

  /** The reserve is the first account and nothing else. An account that no record describes stands for itself */
  projectOf (workspace: Workspace, accountIndex: number): string | null {
    return accountIndex === RESERVE_ACCOUNT ? null : this.recordsOf(workspace, 'project').find(({ data }) => data.accountIndex === accountIndex)?.id ?? unassignedId(accountIndex)
  }

  projectName (workspace: Workspace, id: string | null): string {
    return id == null ? 'Treasury reserve' : this.record(workspace, 'project', id)?.data.name ?? unknownProject(id)
  }

  dust (workspace: Workspace, owned: OwnedMap): Set<string> {
    const { txs, utxos } = this.coins(workspace, owned)

    return this.ledger.dust(utxos, txs, owned, workspace.settings.dustLimit)
  }

  /** Every address the wallet controls inside of the scanned window */
  owned (workspace: Workspace): OwnedMap {
    const owned: OwnedMap = new Map()
    const projects = new Set(this.recordsOf(workspace, 'project').map(({ data }) => data.accountIndex))
    const funding = this.fundingOfAddresses(workspace)

    workspace.xpubs.forEach((_, accountIndex) => {
      const active = accountIndex === RESERVE_ACCOUNT || projects.has(accountIndex) ||
        workspace.nextIndex[`${accountIndex}/0`] != null || workspace.nextIndex[`${accountIndex}/1`] != null

      if (!active) {
        return
      }

      const projectId = this.projectOf(workspace, accountIndex)

      for (const branch of [0, 1] as Branch[]) {
        const end = (workspace.nextIndex[`${accountIndex}/${branch}`] ?? 0) + GAP_LIMIT

        for (let index = 0; index < end; index++) {
          const address = this.derive(workspace, accountIndex, branch, index)
          owned.set(address, { address, projectId, accountIndex, branch, index, funding: funding.get(address) ?? null })
        }
      }
    })

    return owned
  }

  /** A funding source tells more than the purpose of its address. Internal funding never comes from outside */
  private fundingOfAddresses (workspace: Workspace): Map<string, FundingType> {
    const types = new Map<string, Set<FundingType>>()

    for (const { data } of this.recordsOf(workspace, 'proposal')) {
      const type = fundingType(data.type)

      if (data.addressId != null && type !== 'internal') {
        types.set(data.addressId, (types.get(data.addressId) ?? new Set()).add(type))
      }
    }

    return new Map(this.recordsOf(workspace, 'address').flatMap(({ id, data }): Array<[string, FundingType]> => {
      const [type, ...others] = types.get(id) ?? []
      const funding = type != null && others.length === 0 ? type : type != null ? 'other' : PURPOSE_FUNDING.get(data.purpose)

      return funding != null ? [[data.address, funding]] : []
    }))
  }

  private fundingViews (workspace: Workspace, owned: OwnedMap, dust: Set<string>): FundingSourceView[] {
    const records = this.recordsOf(workspace, 'proposal')
    const { txs } = this.coins(workspace, owned)

    return records.map(({ id, data, dirty, conflict }) => {
      const type = fundingType(data.type)
      const address = data.addressId != null ? this.record(workspace, 'address', data.addressId)?.data.address : undefined
      const shared = records.filter(record => record.data.addressId === data.addressId).length > 1

      return { ...data, id, type, received: address == null || shared ? null : this.ledger.receivedAt(address, txs, owned, type === 'internal', dust), dirty, conflict: conflict != null }
    }).sort((a, b) => b.createdAt - a.createdAt)
  }

  async state (): Promise<AppState> {
    const ids = await this.store.list()
    const treasuries = await Promise.all(ids.map(async id => {
      const vault = this.vault.parse(await this.store.readVault(id))

      return { id, network: vault.network, createdAt: vault.createdAt, ...await this.store.readInfo(id), keyring: ((await this.store.readKeyring(id))?.length ?? 0) > 0 && this.keyring?.available() === true }
    }))

    treasuries.sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0) || b.createdAt - a.createdAt)

    return { treasuries, open: this.session != null ? this.view(this.session) : null }
  }

  /** The only data the renderer receives: no key, seed or xpub is included */
  view (session: Session): TreasuryView {
    const { workspace } = session
    const { core, platform } = workspace
    const owned = this.owned(workspace)
    const { txs, utxos, waiting, doubt } = this.coins(workspace, owned)
    const dust = this.dust(workspace, owned)
    const annotations = new Map<string, TxAnnotation>(this.recordsOf(workspace, 'txNote').map(({ data }) => [data.txid, data]))
    const scoped = (scope: { all: true } | { projectId: string | null }) => {
      const entries = this.ledger.entries(txs, owned, core.tip, scope, annotations, dust)

      return { entries, totals: this.ledger.totals(entries, utxos, owned, scope, dust) }
    }
    const all = scoped({ all: true })
    const reserve = scoped({ projectId: null })
    const available = this.available(workspace, owned)
    const addresses = this.addressViews(workspace, owned, available)
    const projects = this.recordsOf(workspace, 'project').sort((a, b) => a.data.accountIndex - b.data.accountIndex).map(({ id, data, dirty, conflict }) => ({
      ...this.withoutKey(data), id, dirty, conflict: conflict != null, ...scoped({ projectId: id }), addressCount: addresses.filter(address => address.projectId === id && address.branch === 0).length, dpns: workspace.projectIdentities[id] ?? null
    }))
    const unassigned = [...new Set([...owned.values()].map(({ accountIndex }) => accountIndex))]
      .filter(accountIndex => unassignedAccount(this.projectOf(workspace, accountIndex)) != null)
      .map(accountIndex => ({ id: unassignedId(accountIndex), accountIndex, ...scoped({ projectId: unassignedId(accountIndex) }) }))
      .filter(({ entries, totals }) => entries.length > 0 || totals.balance > 0n || totals.dust > 0n)
    const replaced = this.replaced(workspace)
    const pending = this.sync.pending(workspace.records)

    return {
      asset: this.chain.asset,
      network: workspace.network,
      fingerprint: workspace.fingerprint,
      treasury: this.withoutKey(this.record(workspace, 'treasury', workspace.treasuryId)?.data ?? EMPTY_TREASURY),
      treasuryId: workspace.treasuryId,
      readOnly: this.readOnly,
      platformUnlocked: session.signer != null,
      pin: this.pinView(session),
      recovery: workspace.recovery,
      keyringEnabled: session.keyringEnabled,
      keyringAvailable: this.keyring?.available() === true,
      totals: all.totals,
      reserve: reserve.totals,
      projects: projects.map(({ entries: _, ...project }) => project),
      unassigned: unassigned.map(({ entries: _, ...account }) => account),
      addresses,
      wallets: [{
        network: workspace.network,
        canSpend: !this.readOnly,
        asset: this.chain.asset,
        balance: all.totals.balance,
        accounts: [{ id: null, accountIndex: RESERVE_ACCOUNT, totals: reserve.totals }, ...projects, ...unassigned].map(({ id, accountIndex, totals }) => ({
          projectId: id, path: this.chain.accountPath(workspace.network, accountIndex), balance: totals.balance,
          available: available.filter(({ address }) => owned.get(address)?.projectId === id).reduce((sum, { amount }) => sum + amount, 0n),
          addressCount: addresses.filter(address => address.projectId === id && address.branch === 0).length
        }))
      }],
      fundingSources: this.fundingViews(workspace, owned, dust),
      contacts: this.recordsOf(workspace, 'contact').filter(({ data }) => data.deleted !== true)
        .map(({ id, data: { address, name, note, createdAt }, dirty, conflict }) => ({ id, address, name, note, createdAt, dirty, conflict: conflict != null }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en')),
      contactsLocked: !this.readOnly && workspace.contactKey == null,
      price: workspace.settings.showPrice ? this.price : null,
      transactions: all.entries,
      projectTransactions: Object.fromEntries([['', reserve.entries], ...[...projects, ...unassigned].map(({ id, entries }) => [id, entries])]),
      sends: workspace.sends.map(({ id, txid, recipient, amount, fee, status, createdAt, error }) => ({ id, txid, recipient, amount, fee, status, createdAt, error })),
      assetLocks: workspace.assetLocks.map(({ id, kind, projectId, amount, txid, status, error, createdAt }) => ({ id, kind, projectId: projectId ?? null, amount, txid, status, error, createdAt, discardable: status === 'signed' || (status === 'broadcast' && replaced.has(txid)) })),
      core: { lastSync: core.lastSync, lastError: core.lastError, tip: core.tip, warning: [core.warning, doubt].filter(text => text != null).join('. ') || null, settling: this.settling(workspace, waiting) },
      platform: {
        ...platform,
        lastError: platform.lastError ?? (platform.unread != null ? `${platform.unread.ids.length} document(s) could not be read: ${platform.unread.message}` : null),
        unread: platform.unread?.ids.length ?? 0,
        identityId: workspace.identity?.id ?? null,
        identityIndex: workspace.identity?.index ?? null,
        contractId: workspace.contractId,
        initialized: this.record(workspace, 'treasury', workspace.treasuryId)?.documentId != null,
        pending: pending.map(record => ({
          id: record.id,
          kind: record.kind,
          title: this.title(record.kind, record.data),
          action: record.documentId == null ? 'create' : 'update',
          conflict: record.conflict != null ? { local: this.withoutKey(record.data), remote: this.withoutKey(record.conflict.data) } : null
        })),
        estimatedFee: pending.reduce((total, record) => total + this.sync.estimateFee(record), 0n)
      },
      sharing: this.sharingView(workspace),
      settings: workspace.settings
    }
  }

  private withoutKey<T extends object> (data: T): T {
    const { accountKey: _, ...rest } = data as T & { accountKey?: string }

    return rest as T
  }

  private sharingView ({ sharing, network }: Workspace): SharingView {
    const { public: open } = sharing

    return {
      available: this.shareContracts[network] != null,
      // The lookup id is what Platform shows, the secret stays here until it is asked for
      links: sharing.links.map(({ secret, label, createdAt, state }) => ({
        id: Buffer.from(this.share.derive(Uint8Array.from(Buffer.from(secret, 'hex'))).lookupId).toString('hex'), label, createdAt, state
      })),
      public: open != null
        ? { url: `${VIEWER_URL}#${encodePublicLink(Uint8Array.from(Buffer.from(open.publicId, 'hex')))}`, state: open.enabled ? open.dirty ? 'publishing' : 'active' : open.dirty ? 'closing' : 'off' }
        : null,
      card: sharing.card,
      lastSync: sharing.lastSync,
      lastError: sharing.lastError
    }
  }

  private pinView ({ workspace: { pin }, quick }: Session): PinView {
    const limit = pin?.limit ?? null

    return { enabled: pin != null, ready: pin != null && quick != null, limit, left: limit != null ? limit - (quick?.spent ?? 0n) : null }
  }

  private addressViews (workspace: Workspace, owned: OwnedMap, available: Utxo[]): AddressView[] {
    const balances = new Map<string, bigint>()
    const setAside = new Map<string, bigint>()
    const dust = this.dust(workspace, owned)

    for (const utxo of this.coins(workspace, owned).utxos) {
      const target = dust.has(outpoint(utxo)) ? setAside : balances
      target.set(utxo.address, (target.get(utxo.address) ?? 0n) + utxo.amount)
    }

    const used = (address: string): boolean => workspace.core.addresses[address] != null || balances.has(address)
    const toView = (id: string, data: AddressData, dirty: boolean, conflict: boolean): AddressView => ({
      ...data,
      projectId: this.projectOf(workspace, data.accountIndex),
      id,
      dirty,
      conflict,
      path: this.chain.addressPath(workspace.network, data.accountIndex, data.branch, data.index),
      balance: balances.get(data.address) ?? 0n,
      available: available.filter(({ address }) => address === data.address).reduce((sum, { amount }) => sum + amount, 0n),
      dust: setAside.get(data.address) ?? 0n,
      used: used(data.address)
    })

    const known = this.recordsOf(workspace, 'address')
      // Checked again here: when a record arrives, the keys of its account may not be known yet
      .filter(({ data }) => workspace.xpubs[data.accountIndex] == null || this.derive(workspace, data.accountIndex, data.branch, data.index) === data.address)
      .map(({ id, data, dirty, conflict }) => toView(id, data, dirty, conflict != null))
    const described = new Set(known.map(({ address }) => address))

    // Used on the chain, but nobody described them
    const discovered = [...owned.values()]
      .filter(({ address }) => used(address) && !described.has(address))
      .map(({ address, projectId, accountIndex, branch, index }) => toView(this.recordId(workspace, `address:${accountIndex}/${branch}/${index}`), {
        projectId, accountIndex, branch, index, address, label: branch === 1 ? 'Change' : 'Discovered on chain', purpose: branch === 1 ? 'Change' : 'Other', description: '', archived: false, createdAt: 0
      }, false, false))

    return [...known, ...discovered].sort((a, b) => a.accountIndex - b.accountIndex || a.branch - b.branch || a.index - b.index)
  }

  private title (kind: RecordKind, data: RecordData): string {
    switch (kind) {
      case 'address':
        return (data as RecordDataMap['address']).label
      case 'txNote':
        return `Note for ${(data as RecordDataMap['txNote']).txid.slice(0, 12)}…`
      case 'contact':
        return (data as RecordDataMap['contact']).deleted === true ? 'Removed contact' : (data as RecordDataMap['contact']).name
      default:
        return (data as RecordDataMap['project']).name
    }
  }
}
