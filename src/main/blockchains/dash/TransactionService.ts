import { Input, Output, PrivateKey, Script, Transaction, TransactionType } from 'dash-core-sdk'
import { AssetLockTx } from 'dash-core-sdk/src/types/ExtraPayload/AssetLockTx.js'
import type { Network, Utxo } from '../../../shared/types'
import { DUST_THRESHOLD, FEE_PER_BYTE, MAX_FEE } from '../../constants'
import type { CoreSource } from './CoreService'
import type { ChangeFor } from '../BlockchainAdapter'
import type { DashKeyService } from './DashKeyService'

const SEQUENCE_FINAL = 0xffffffff

export interface BuiltTransaction {
  transaction: Transaction
  inputs: Utxo[]
  fee: bigint
  change: bigint
  changeAddress: string
}

export type OutputFactory = () => { outputs: Output[], assetLock?: AssetLockTx }

export class TransactionService {
  constructor (private readonly keys: DashKeyService) {}

  paymentOutputs (address: string, amount: bigint, network: Network): OutputFactory {
    const type = this.keys.classifyAddress(address, network)

    if (amount < DUST_THRESHOLD) {
      throw new Error('Amount is below the dust limit of 546 duffs')
    }

    return () => ({ outputs: [type === 'p2pkh' ? Output.createP2PKH(amount, address) : new Output(amount, this.p2shScript(address))] })
  }

  // The lock burns the amount and names the key that may claim the credits
  assetLockOutputs (creditAddress: string, amount: bigint): OutputFactory {
    return () => {
      const burn = new Script()
      burn.pushOpCode('OP_RETURN')
      burn.pushOpCode('OP_0')

      return { outputs: [new Output(amount, burn)], assetLock: new AssetLockTx(1, 1, [Output.createP2PKH(amount, creditAddress)]) }
    }
  }

  /**
   * Largest coins first, as in the Dash Desktop Wallet. The fee follows the real
   * signed size; change below the dust limit is added to the fee. The address of the
   * change may depend on the chosen coins.
   */
  build (utxos: Utxo[], factory: OutputFactory, changeFor: ChangeFor): BuiltTransaction {
    const sorted = [...utxos].sort((a, b) => a.amount < b.amount ? 1 : a.amount > b.amount ? -1 : 0)
    const inputs: Utxo[] = []

    for (const utxo of sorted) {
      inputs.push(utxo)
      const total = inputs.reduce((sum, input) => sum + input.amount, 0n)

      const changeAddress = changeFor(inputs)
      const withChange = this.assemble(inputs, factory, changeAddress, DUST_THRESHOLD)
      const target = withChange.outputs.slice(0, -1).reduce((sum, output) => sum + output.satoshis, 0n)
      const fee = this.size(withChange) * FEE_PER_BYTE
      const change = total - target - fee

      if (change >= DUST_THRESHOLD) {
        return this.checked({ transaction: this.assemble(inputs, factory, changeAddress, change), inputs, fee, change }, changeAddress)
      }

      const exact = this.assemble(inputs, factory)
      const rest = total - target

      if (rest >= this.size(exact) * FEE_PER_BYTE) {
        return this.checked({ transaction: exact, inputs, fee: rest, change: 0n }, changeAddress)
      }
    }

    throw new Error('Insufficient funds to cover the amount and the network fee')
  }

  /**
   * Dash signatures do not cover input values, so a lying source could turn
   * funds into a fee. Every spent output is compared with the raw transaction.
   */
  async verifyInputs (source: CoreSource, inputs: Utxo[]): Promise<void> {
    await Promise.all(inputs.map(async input => {
      const previous = await source.rawTransaction(input.txid)
      const output = previous?.outputs[input.vout]

      if (output == null) {
        throw new Error(`Could not verify the coin ${input.txid}:${input.vout}, try again later`)
      }

      if (output.satoshis !== input.amount || output.script.hex() !== this.p2pkhScript(input.address).hex()) {
        throw new Error('Core data source reported a wrong value of a coin, the transaction is not signed')
      }
    }))
  }

  sign (transaction: Transaction, privateKeys: Uint8Array[], network: Network): void {
    transaction.sign(privateKeys.map(key => PrivateKey.fromBytes(key, network, true)))
  }

  private assemble (inputs: Utxo[], factory: OutputFactory, changeAddress?: string, change?: bigint): Transaction {
    const { outputs, assetLock } = factory()
    const transaction = assetLock != null
      ? new Transaction([], [], 0, 3, TransactionType.TRANSACTION_ASSET_LOCK, assetLock)
      : new Transaction([], [], 0)

    for (const input of inputs) {
      transaction.addInput(new Input(input.txid, input.vout, this.p2pkhScript(input.address), SEQUENCE_FINAL))
    }

    outputs.forEach(output => transaction.addOutput(output))

    if (changeAddress != null && change != null) {
      transaction.addOutput(Output.createP2PKH(change, changeAddress))
    }

    return transaction
  }

  // The unsigned inputs carry 25 byte scripts, a P2PKH signature takes up to 108
  private size (transaction: Transaction): bigint {
    return BigInt(transaction.bytes().length + transaction.inputs.length * (108 - 25))
  }

  private checked (built: Omit<BuiltTransaction, 'changeAddress'>, changeAddress: string): BuiltTransaction {
    if (built.fee > MAX_FEE) {
      throw new Error('Network fee is unreasonably high, combine fewer coins')
    }

    return { ...built, changeAddress }
  }

  private p2pkhScript (address: string): Script {
    return Output.createP2PKH(0n, address).script
  }

  private p2shScript (address: string): Script {
    const script = new Script()
    script.pushOpCode('OP_HASH160')
    script.pushOpCode('OP_PUSHBYTES_20', this.keys.publicKeyHash(address))
    script.pushOpCode('OP_EQUAL')

    return script
  }
}
