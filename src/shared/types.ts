import type { Asset } from './assets'
import type { FundingType } from './funding'

export type Network = 'mainnet' | 'testnet'

/** Branch of a BIP44 account: 0 receives payments, 1 receives change */
export type Branch = 0 | 1

export type RecordKind = 'treasury' | 'project' | 'address' | 'proposal' | 'txNote' | 'contact'

export interface TreasuryData {
  name: string
  description: string
  website: string
  derivationScheme: number
  ndkConfigVersion: number
  createdAt: number
  /** Public key and chain code of the reserve, see ProjectData */
  accountKey?: string
}

export interface ProjectData {
  name: string
  description: string
  website: string
  /** BIP44 account that holds every key of the project, never changes */
  accountIndex: number
  archived: boolean
  createdAt: number
  /** Change goes back to the address that paid. Absent means a new address for every change */
  changeToSource?: boolean
  /**
   * Public key and chain code of the account in base64url, added when the treasury is
   * shared. The holders of a link derive the addresses from it, the renderer never gets it
   */
  accountKey?: string
}

export interface AddressData {
  /** null is the treasury reserve, BIP44 account 0 */
  projectId: string | null
  accountIndex: number
  branch: Branch
  index: number
  address: string
  label: string
  purpose: string
  description: string
  archived: boolean
  createdAt: number
}

/**
 * A funding source. Its records keep the kind `proposal` and all its fields: that is what the
 * published ones have, and what earlier versions and open viewers can read.
 */
export interface FundingSourceData {
  projectId: string | null
  /** The address that receives the funding */
  addressId: string | null
  /** Absent in the records of versions that knew only proposals, see fundingType */
  type?: string
  name: string
  /** Only of a Dash DAO proposal, otherwise empty */
  proposalHash: string
  /** Dash Central for a proposal, any page for the others */
  url: string
  description: string
  archived: boolean
  createdAt: number
}

export interface TxNoteData {
  txid: string
  note: string
  category: string
  projectId: string | null
}

/** Somebody who is paid. Encrypted with a key of its own, so no link shows it */
export interface ContactData {
  address: string
  name: string
  note: string
  createdAt: number
  /** A document is emptied, not deleted: another installation would publish it again */
  deleted?: boolean
}

export interface RecordDataMap {
  treasury: TreasuryData
  project: ProjectData
  address: AddressData
  proposal: FundingSourceData
  txNote: TxNoteData
  contact: ContactData
}

export type RecordData = RecordDataMap[RecordKind]

export interface RemoteVersion {
  kind: RecordKind
  data: RecordData
  documentId: string
  revision: number
}

export interface LocalRecord<K extends RecordKind = RecordKind> {
  /** 32 bytes hex, stable for the whole life of the record */
  id: string
  kind: K
  data: RecordDataMap[K]
  /** Platform document, null until the first successful synchronization */
  documentId: string | null
  /** Platform revision the local data is based on */
  revision: number | null
  dirty: boolean
  conflict: RemoteVersion | null
  updatedAt: number
}

export interface TxInput {
  address: string | null
  amount: bigint | null
  /** The output it spends, "txid:vout". Absent in a history stored by an earlier version */
  outpoint?: string
}

export interface TxOutput {
  address: string | null
  amount: bigint
  index: number
}

export interface CoreTx {
  txid: string
  type: string
  /** null while the transaction is not in a block */
  height: number | null
  time: number | null
  instantLocked: boolean
  chainLocked: boolean
  inputs: TxInput[]
  outputs: TxOutput[]
}

export interface Utxo {
  txid: string
  vout: number
  address: string
  amount: bigint
  height: number | null
}

export type Direction = 'incoming' | 'outgoing' | 'internal' | 'mixed'

/** The other side of a payment. The address is null for an output without one, the amount for a sender */
export interface Counterparty {
  address: string | null
  amount: bigint | null
}

/** One transaction seen from the organization or from a single project */
export interface LedgerEntry {
  txid: string
  type: string
  direction: Direction
  /** Value that crossed the border of the scope, without the fee */
  amount: bigint
  /** null when it can not be determined reliably */
  fee: bigint | null
  height: number | null
  time: number | null
  confirmations: number
  instantLocked: boolean
  chainLocked: boolean
  projectIds: Array<string | null>
  addresses: string[]
  /** Who was paid, or for an incoming payment whose coins were spent */
  counterparties: Counterparty[]
  /** Reason why the amounts are not exact, null when they are */
  uncertainty: string | null
  /** Tiny coins from a stranger, kept out of balances and payments */
  dust: boolean
  /** Set for incoming payments */
  source: FundingType | null
  note: string
  category: string
}

export interface ScopeTotals {
  /** Everything that can be spent, so without dust */
  balance: bigint
  dust: bigint
  confirmed: bigint
  unconfirmed: bigint
  received: bigint
  receivedBy: Record<FundingType, bigint>
  sent: bigint
  transfersIn: bigint
  transfersOut: bigint
  fees: bigint
}

export interface AddressView extends AddressData {
  id: string
  path: string
  balance: bigint
  available: bigint
  dust: bigint
  used: boolean
  dirty: boolean
  conflict: boolean
}

export type NameRequestStatus = 'registering' | 'voting' | 'lost' | 'locked'

/** A name that was asked for and is not owned yet */
export interface NameRequest {
  label: string
  status: NameRequestStatus
  votes: number
  contenders: number
  lockVotes: number
}

/** Identity that owns the DPNS names of one project */
export interface ProjectIdentity {
  identityId: string
  names: string[]
  requests: NameRequest[]
  credits: bigint | null
  checkedAt: number | null
}

export interface NameCheck {
  label: string
  normalized: string
  contested: boolean
  /** Reason why the name can not be registered, null when it can */
  problem: string | null
  /** Identities that already take part in the vote */
  contenders: number
  /** DASH to convert to credits, in duffs */
  funding: bigint
}

export interface ProjectView extends Omit<ProjectData, 'accountKey'> {
  id: string
  totals: ScopeTotals
  addressCount: number
  dpns: ProjectIdentity | null
  dirty: boolean
  conflict: boolean
}

export interface FundingSourceView extends FundingSourceData {
  id: string
  type: FundingType
  /** What arrived at its address, null without one or when several sources share it */
  received: bigint | null
  dirty: boolean
  conflict: boolean
}

/** The part of a wallet that belongs to one project, or to the reserve */
export interface AccountView {
  projectId: string | null
  path: string
  balance: bigint
  /** What a payment can take now: without coins that wait for a confirmation or are reserved */
  available: bigint
  addressCount: number
}

export interface WalletView {
  network: Network
  /** False when there is only the right to look */
  canSpend: boolean
  asset: Asset
  balance: bigint
  accounts: AccountView[]
}

export interface ContactView extends Omit<ContactData, 'deleted'> {
  id: string
  dirty: boolean
  conflict: boolean
}

export interface PendingView {
  id: string
  kind: RecordKind
  title: string
  action: 'create' | 'update'
  conflict: { local: RecordData, remote: RecordData } | null
}

export interface SendView {
  id: string
  txid: string
  recipient: string
  amount: bigint
  fee: bigint
  status: SendStatus
  createdAt: number
  error: string | null
}

export type SendStatus = 'broadcasting' | 'unknown' | 'sent' | 'discarded'

export type AssetLockStatus = 'signed' | 'broadcast' | 'proved' | 'done' | 'discarded'

export interface AssetLockView {
  id: string
  kind: 'register' | 'topUp'
  /** null when the funding belongs to the identity of the treasury */
  projectId: string | null
  amount: bigint
  txid: string
  status: AssetLockStatus
  error: string | null
  createdAt: number
  /** Never sent, or its coins are gone in another transaction */
  discardable: boolean
}

export interface Settings {
  autoLockMinutes: number
  /** Close the whole treasury on lock instead of keeping the watch-only view */
  hideOnLock: boolean
  /** Coins from strangers below this amount are set aside, in duffs. 0 turns the filter off */
  dustLimit: bigint
  /** Ask CoinGecko for the price of the coin */
  showPrice: boolean
}

export interface Price {
  usd: number
  /** Percent in 24 hours */
  change: number | null
  time: number
}

export interface PinView {
  enabled: boolean
  /** The master password was typed in this session, so the PIN works */
  ready: boolean
  /** Duffs the PIN may spend between two entries of the master password, null is no limit */
  limit: bigint | null
  /** What is left of the limit, null is no limit */
  left: bigint | null
}

/** publishing and closing wait for Platform */
export type LinkState = 'publishing' | 'active' | 'closing'

export interface LinkView {
  id: string
  label: string
  createdAt: number
  state: LinkState
}

/** Own look of the picture with the QR code */
export interface CardDesign {
  html: string
  css: string
}

export interface SharingView {
  /** false when the network has no contract for links */
  available: boolean
  links: LinkView[]
  /** null until the public mode was used. The address stays the same after it is turned off and on */
  public: { url: string, state: LinkState | 'off' } | null
  /** null is the design of Patternity */
  card: CardDesign | null
  lastSync: number | null
  lastError: string | null
}

export interface TreasuryView {
  /** The coin all amounts of the view are in */
  asset: Asset
  network: Network
  fingerprint: string
  treasury: TreasuryData
  treasuryId: string
  /** The viewer: nothing can be changed or paid */
  readOnly: boolean
  /** Platform signing key is in memory */
  platformUnlocked: boolean
  pin: PinView
  recovery: { complete: boolean, message: string | null }
  keyringEnabled: boolean
  keyringAvailable: boolean
  totals: ScopeTotals
  reserve: ScopeTotals
  projects: ProjectView[]
  /** Accounts with money that no project describes, e.g. when a record could not be read */
  unassigned: Array<{ id: string, accountIndex: number, totals: ScopeTotals }>
  addresses: AddressView[]
  /** One per blockchain */
  wallets: WalletView[]
  fundingSources: FundingSourceView[]
  contacts: ContactView[]
  /** Contacts of other installations wait for the key, which needs the password once */
  contactsLocked: boolean
  /** null when it is turned off or not known */
  price: Price | null
  transactions: LedgerEntry[]
  projectTransactions: Record<string, LedgerEntry[]>
  sends: SendView[]
  assetLocks: AssetLockView[]
  core: { lastSync: number | null, lastError: string | null, tip: number | null, warning: string | null, /** A recent payment is not in the data source yet */ settling: boolean }
  platform: {
    identityId: string | null
    identityIndex: number | null
    contractId: string | null
    credits: bigint | null
    lastSync: number | null
    lastPull: number | null
    lastError: string | null
    lastResult: string | null
    /** Documents on Platform that could not be read, so something may be missing here */
    unread: number
    initialized: boolean
    pending: PendingView[]
    estimatedFee: bigint
  }
  sharing: SharingView
  settings: Settings
}

export interface TreasuryListItem {
  id: string
  network: Network
  createdAt: number
  keyring: boolean
  /** Name for the sign-in screen, stored unencrypted. Empty until the user sets one */
  label: string
  openedAt: number | null
}

export interface AppState {
  treasuries: TreasuryListItem[]
  open: TreasuryView | null
}

export interface IdentityCandidate {
  identityId: string
  index: number
  hasTreasury: boolean
}

/** unsaved: a node was asked to send it, but the result could not be written to the disk */
export type SendResult = SendStatus | 'unsaved'

export interface SendPreview {
  id: string
  recipient: string
  amount: bigint
  fee: bigint
  change: bigint
  changeAddress: string | null
  /** Who gets the change, always one of those who pay */
  changeProject: string | null
  /** The change goes back to an address that pays, see ProjectData.changeToSource */
  changeToSource: boolean
  inputs: Array<{ txid: string, vout: number, address: string, amount: bigint, project: string }>
  mixesProjects: boolean
  unsignedHex: string
}

export interface RecoveryDescriptor {
  format: 'patternity-treasury-recovery'
  version: 1
  network: Network
  walletFingerprint: string
  identityId: string | null
  identityIndex: number | null
  contractId: string | null
  treasuryId: string
  derivationScheme: number
  ndkConfigVersion: number
}
