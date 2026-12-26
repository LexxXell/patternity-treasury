import { Transaction, TransactionType } from 'dash-core-sdk'
import { DASH } from '../../../shared/assets'
import type { Branch, Network, Utxo } from '../../../shared/types'
import type { BlockchainAdapter, ChangeFor, Draft, ScanRequest, ScanResult, SignedTransaction } from '../BlockchainAdapter'
import { CoreService, DashscanCoreSource, type CoreSource } from './CoreService'
import { DashKeyService } from './DashKeyService'
import { TransactionService, type BuiltTransaction } from './TransactionService'

const EXPLORER_TX: Record<Network, string> = {
  mainnet: 'https://dashscan.io/transactions/',
  testnet: 'https://testnet.dashscan.io/transactions/'
}

interface DashDraft extends Draft {
  transaction: Transaction
}

/** Dash Core. Besides the treasury it serves Dash Platform, which is paid with asset locks of the same coins */
export class DashAdapter implements BlockchainAdapter {
  readonly asset = DASH
  readonly keys = new DashKeyService()
  readonly core = new CoreService()

  private readonly transactions = new TransactionService(this.keys)
  private readonly sources = new Map<Network, CoreSource>()

  constructor (private readonly createSource: (network: Network) => CoreSource = network => new DashscanCoreSource(network)) {}

  source (network: Network): CoreSource {
    const source = this.sources.get(network) ?? this.createSource(network)
    this.sources.set(network, source)

    return source
  }

  explorerUrl (network: Network, txid: string): string {
    return `${EXPLORER_TX[network]}${encodeURIComponent(txid)}`
  }

  accountPath (network: Network, account: number): string {
    return this.keys.accountPath(network, account)
  }

  addressPath (network: Network, account: number, branch: Branch, index: number): string {
    return this.keys.addressPath(network, account, branch, index)
  }

  accountXpub (seed: Uint8Array, network: Network, account: number): string {
    return this.keys.accountXpub(seed, network, account)
  }

  deriveAddress (xpub: string, network: Network, branch: Branch, index: number): string {
    return this.keys.deriveAddress(xpub, network, branch, index)
  }

  privateKey (seed: Uint8Array, network: Network, account: number, branch: Branch, index: number): Uint8Array {
    return this.keys.privateKey(seed, network, this.addressPath(network, account, branch, index))
  }

  assertAddress (address: string, network: Network): void {
    this.keys.classifyAddress(address, network)
  }

  async scan (network: Network, request: ScanRequest): Promise<ScanResult> {
    const result = await this.core.scan(this.source(network), request)

    return { ...result, warning: this.core.verify(result) }
  }

  draftPayment (network: Network, payment: { recipient: string, amount: bigint }, coins: Utxo[], changeFor: ChangeFor): Draft {
    return this.draft(this.transactions.build(coins, this.transactions.paymentOutputs(payment.recipient, payment.amount, network), changeFor))
  }

  /** Burns the amount and lets the key of the address claim it as Platform credits */
  draftAssetLock (creditAddress: string, amount: bigint, coins: Utxo[], changeFor: ChangeFor): Draft {
    return this.draft(this.transactions.build(coins, this.transactions.assetLockOutputs(creditAddress, amount), changeFor))
  }

  async verifyInputs (network: Network, inputs: Utxo[]): Promise<void> {
    await this.transactions.verifyInputs(this.source(network), inputs)
  }

  sign (network: Network, draft: Draft, privateKeys: Uint8Array[]): SignedTransaction {
    const { transaction } = draft as DashDraft
    this.transactions.sign(transaction, privateKeys, network)

    const txid = transaction.hash()

    return {
      txid,
      hex: transaction.hex(),
      entry: {
        txid,
        type: transaction.type === TransactionType.TRANSACTION_ASSET_LOCK ? 'ASSET_LOCK' : 'CLASSIC',
        height: null,
        time: null,
        instantLocked: false,
        chainLocked: false,
        inputs: draft.inputs.map(({ address, amount }) => ({ address, amount })),
        outputs: transaction.outputs.map((output, index) => ({ address: output.getAddress(network) ?? null, amount: output.satoshis, index }))
      }
    }
  }

  async broadcast (network: Network, hex: string): Promise<void> {
    await this.source(network).broadcast(Transaction.fromHex(hex))
  }

  async isKnown (network: Network, txid: string): Promise<boolean> {
    const source = this.source(network)

    return await source.status(txid) != null || await source.rawTransaction(txid) != null
  }

  private draft ({ transaction, inputs, fee, change, changeAddress }: BuiltTransaction): DashDraft {
    return { transaction, inputs, fee, change, changeAddress, unsignedHex: transaction.hex() }
  }
}
