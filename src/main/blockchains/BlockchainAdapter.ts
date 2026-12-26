import type { Asset } from '../../shared/assets'
import type { Branch, CoreTx, Network, Utxo } from '../../shared/types'
import type { AddressSnapshot } from '../services/WorkspaceStore'

export interface ScanRequest {
  xpubs: string[]
  /** Accounts of known projects, they are always scanned */
  accounts: number[]
  /** Highest index known from metadata per "account/branch", may be beyond the gap limit */
  knownIndexes: Record<string, number>
  derive: (account: number, branch: Branch, index: number) => string
  /** Addresses whose history is read even when the source reports nothing for them */
  watch: string[]
  previous: { addresses: Record<string, AddressSnapshot>, txs: CoreTx[] }
}

export interface ScanResult {
  tip: number
  addresses: Record<string, AddressSnapshot>
  txs: CoreTx[]
  utxos: Utxo[]
  /** Highest used index per "account/branch" */
  lastUsed: Record<string, number>
  accounts: number[]
  /** Set when the history and the balances of the data source do not agree */
  warning: string | null
}

/** A transaction that is not signed yet */
export interface Draft {
  inputs: Utxo[]
  fee: bigint
  change: bigint
  changeAddress: string
  unsignedHex: string
}

export interface SignedTransaction {
  txid: string
  hex: string
  /** The same transaction as the history will show it, before any data source knows it */
  entry: CoreTx
}

/** The address of the change may depend on the chosen coins */
export type ChangeFor = (inputs: Utxo[]) => string

/**
 * Everything the treasury asks of a blockchain: keys, addresses, state and payments.
 * Projects, funding sources, accounting, storage and sharing know nothing below this line.
 * Dash Platform is not a part of it: it keeps the records whatever the money is held in,
 * and its controllers use the Dash adapter directly.
 */
export interface BlockchainAdapter {
  readonly asset: Asset

  explorerUrl: (network: Network, txid: string) => string

  accountPath: (network: Network, account: number) => string
  addressPath: (network: Network, account: number, branch: Branch, index: number) => string
  accountXpub: (seed: Uint8Array, network: Network, account: number) => string
  /** Public derivation, no secret is involved */
  deriveAddress: (xpub: string, network: Network, branch: Branch, index: number) => string
  privateKey: (seed: Uint8Array, network: Network, account: number, branch: Branch, index: number) => Uint8Array
  /** Throws when the address is malformed or belongs to another network */
  assertAddress: (address: string, network: Network) => void

  scan: (network: Network, request: ScanRequest) => Promise<ScanResult>
  draftPayment: (network: Network, payment: { recipient: string, amount: bigint }, coins: Utxo[], changeFor: ChangeFor) => Draft
  /** Compares the coins with their raw transactions, so a lying data source can not change what is signed */
  verifyInputs: (network: Network, inputs: Utxo[]) => Promise<void>
  /** One key per input, in the same order */
  sign: (network: Network, draft: Draft, privateKeys: Uint8Array[]) => SignedTransaction
  broadcast: (network: Network, hex: string) => Promise<void>
  /** Whether the network has seen the transaction, in a block or not */
  isKnown: (network: Network, txid: string) => Promise<boolean>
}
