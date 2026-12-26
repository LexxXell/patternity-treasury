import { CATEGORY_FUNDING, FUNDING_TYPES, type FundingType } from '../../shared/funding'
import type { Branch, CoreTx, Counterparty, LedgerEntry, ScopeTotals, Utxo } from '../../shared/types'

export interface OwnedAddress {
  address: string
  projectId: string | null
  accountIndex: number
  branch: Branch
  index: number
  /** What an external payment to the address is, null when nothing tells it */
  funding: FundingType | null
}

export type OwnedMap = Map<string, OwnedAddress>

export interface TxAnnotation {
  note: string
  category: string
}

type Scope = { all: true } | { projectId: string | null }

const NOT_EXACT = {
  mixed: 'Some inputs belong to other wallets, only the net change is known',
  inputs: 'The source did not report the value of every input',
  shared: 'Paid by several projects, the split between them is not known exactly'
}

export const outpoint = ({ txid, vout }: Pick<Utxo, 'txid' | 'vout'>): string => `${txid}:${vout}`

const sum = (values: bigint[]): bigint => values.reduce((total, value) => total + value, 0n)

/** A transaction signed here and accepted by the network, with the coins it spends */
export interface OwnTransaction {
  entry: CoreTx
  inputs: string[]
}

/** Pure accounting over transactions with inputs and outputs, every amount is an integer of the smallest unit */
export class LedgerService {
  /**
   * A data source needs some seconds to show a payment, and may show it for the recipient
   * first. What was signed here is known exactly, so it does not wait for the source.
   */
  withOwn ({ txs, utxos }: { txs: CoreTx[], utxos: Utxo[] }, own: OwnTransaction[]): { txs: CoreTx[], utxos: Utxo[] } {
    const spent = new Set(own.flatMap(({ inputs }) => inputs))
    const seen = new Map(txs.map(tx => [tx.txid, tx]))
    const listed = new Set(utxos.map(outpoint))
    // Once it is in a block the source knows better, somebody may have spent the output since
    const recent = own.map(({ entry }) => entry).filter(({ txid }) => seen.get(txid)?.height == null)
    const outputs = recent.flatMap(({ txid, outputs }) => outputs.flatMap(({ address, amount, index }) => address != null ? [{ txid, vout: index, address, amount, height: null }] : []))

    return {
      txs: [...txs, ...recent.filter(({ txid }) => !seen.has(txid))],
      utxos: [...utxos, ...outputs.filter(output => !listed.has(outpoint(output)))].filter(utxo => !spent.has(outpoint(utxo)))
    }
  }

  /**
   * Unspent coins below the limit that strangers sent. Spending one together with
   * others would link the addresses of the organization, which is what dust is sent for.
   * A coin of an own transaction is never dust, whatever its size.
   */
  dust (utxos: Utxo[], txs: CoreTx[], owned: OwnedMap, limit: bigint): Set<string> {
    const small = utxos.filter(({ amount }) => amount < limit)
    const paidByUs = new Set(txs.filter(tx => tx.inputs.some(({ address }) => address != null && owned.has(address))).map(({ txid }) => txid))

    return new Set(small.filter(({ txid }) => !paidByUs.has(txid)).map(outpoint))
  }

  entry (tx: CoreTx, owned: OwnedMap, tip: number | null, scope: Scope, annotation?: TxAnnotation, dust: Set<string> = new Set()): (LedgerEntry & { transferIn: bigint, transferOut: bigint }) | null {
    const inScope = (address: string | null): boolean => {
      const own = address != null ? owned.get(address) : undefined

      return own != null && ('all' in scope || own.projectId === scope.projectId)
    }
    const isOwn = (address: string | null): boolean => address != null && owned.has(address)

    const scopeInputs = tx.inputs.filter(input => inScope(input.address))
    const scopeOutputs = tx.outputs.filter(output => inScope(output.address))

    if (scopeInputs.length === 0 && scopeOutputs.length === 0) {
      return null
    }

    const spent = sum(scopeInputs.map(input => input.amount ?? 0n))
    const gained = sum(scopeOutputs.map(output => output.amount))
    const inputsKnown = tx.inputs.every(input => input.amount != null)
    const ownInputs = tx.inputs.filter(input => isOwn(input.address))
    const paidByUs = ownInputs.length > 0
    const paidOnlyByUs = paidByUs && ownInputs.length === tx.inputs.length
    const paidOnlyByScope = scopeInputs.length > 0 && scopeInputs.length === tx.inputs.length

    const base = {
      txid: tx.txid,
      type: tx.type,
      height: tx.height,
      time: tx.time,
      confirmations: tx.height != null && tip != null && tip >= tx.height ? tip - tx.height + 1 : 0,
      instantLocked: tx.instantLocked,
      chainLocked: tx.chainLocked,
      note: annotation?.note ?? '',
      category: annotation?.category ?? '',
      ...this.related(tx, owned, scope),
      transferIn: 0n,
      transferOut: 0n,
      dust: false,
      counterparties: this.counterparties(tx, owned),
      source: null
    }

    if (scopeInputs.length === 0) {
      // Received by the scope: either from outside or from another project
      if (paidByUs) {
        return {
          ...base,
          direction: 'internal',
          amount: gained,
          transferIn: gained,
          fee: null,
          uncertainty: paidOnlyByUs ? null : NOT_EXACT.mixed
        }
      }

      return {
        ...base,
        direction: 'incoming',
        amount: gained,
        fee: null,
        uncertainty: null,
        dust: scopeOutputs.every(output => dust.has(outpoint({ txid: tx.txid, vout: output.index }))),
        source: this.source(scopeOutputs.map(output => owned.get(output.address as string)?.funding ?? null), annotation)
      }
    }

    if (!paidOnlyByScope || !inputsKnown) {
      const net = gained - spent

      return {
        ...base,
        direction: 'mixed',
        amount: net,
        fee: null,
        uncertainty: !inputsKnown ? NOT_EXACT.inputs : paidOnlyByUs ? NOT_EXACT.shared : NOT_EXACT.mixed
      }
    }

    const fee = spent - sum(tx.outputs.map(output => output.amount))
    const external = sum(tx.outputs.filter(output => !isOwn(output.address)).map(output => output.amount))
    const transferOut = sum(tx.outputs.filter(output => isOwn(output.address) && !inScope(output.address)).map(output => output.amount))

    if (external === 0n) {
      const moved = sum(this.withoutChange(tx, scopeOutputs, owned).map(output => output.amount))

      return { ...base, direction: 'internal', amount: transferOut > 0n ? transferOut : moved, transferOut, fee, uncertainty: null }
    }

    return { ...base, direction: 'outgoing', amount: external, transferOut, fee, uncertainty: null }
  }

  /** Newest first, transactions without a block on top. A transaction appears once however many addresses it touches */
  entries (txs: CoreTx[], owned: OwnedMap, tip: number | null, scope: Scope, annotations: Map<string, TxAnnotation>, dust: Set<string> = new Set()): Array<LedgerEntry & { transferIn: bigint, transferOut: bigint }> {
    const unique = new Map(txs.map(tx => [tx.txid, tx]))

    return [...unique.values()]
      .map(tx => this.entry(tx, owned, tip, scope, annotations.get(tx.txid), dust))
      .filter(entry => entry != null)
      .sort((a, b) => (b.height ?? Infinity) === (a.height ?? Infinity)
        // One block has one time, the id keeps the order the same everywhere
        ? (b.time ?? 0) - (a.time ?? 0) || (a.txid < b.txid ? -1 : 1)
        : (b.height ?? Infinity) - (a.height ?? Infinity))
  }

  totals (entries: Array<LedgerEntry & { transferIn: bigint, transferOut: bigint }>, utxos: Utxo[], owned: OwnedMap, scope: Scope, dust: Set<string> = new Set()): ScopeTotals {
    const totals: ScopeTotals = {
      balance: 0n, dust: 0n, confirmed: 0n, unconfirmed: 0n, received: 0n, receivedBy: this.nothing(), sent: 0n, transfersIn: 0n, transfersOut: 0n, fees: 0n
    }

    for (const utxo of utxos) {
      const own = owned.get(utxo.address)

      if (own == null || (!('all' in scope) && own.projectId !== scope.projectId)) {
        continue
      }

      if (dust.has(outpoint(utxo))) {
        totals.dust += utxo.amount
        continue
      }

      totals.balance += utxo.amount

      if (utxo.height != null) {
        totals.confirmed += utxo.amount
      } else {
        totals.unconfirmed += utxo.amount
      }
    }

    for (const entry of entries.filter(({ dust }) => !dust)) {
      totals.fees += entry.fee ?? 0n
      totals.transfersIn += entry.transferIn
      totals.transfersOut += entry.transferOut

      if (entry.direction === 'incoming') {
        totals.received += entry.amount

        totals.receivedBy[entry.source ?? 'other'] += entry.amount
      } else if (entry.direction === 'outgoing') {
        totals.sent += entry.amount
      } else if (entry.direction === 'mixed') {
        if (entry.amount >= 0n) {
          totals.received += entry.amount
        } else {
          totals.sent -= entry.amount
        }
      }
    }

    return totals
  }

  /**
   * Change is not a movement of funds: an output on the change branch, or one that goes
   * back to an address that paid. When nothing else is left, the address paid itself.
   */
  private withoutChange (tx: CoreTx, outputs: CoreTx['outputs'], owned: OwnedMap): CoreTx['outputs'] {
    const received = outputs.filter(({ address }) => address != null && owned.get(address)?.branch === 0)
    const paying = new Set(tx.inputs.map(({ address }) => address))
    const moved = received.filter(({ address }) => !paying.has(address))

    return moved.length > 0 ? moved : received
  }

  private counterparties (tx: CoreTx, owned: OwnedMap): Counterparty[] {
    const own = (address: string | null): OwnedAddress | undefined => address != null ? owned.get(address) : undefined
    const ownInputs = tx.inputs.filter(input => own(input.address) != null).length

    if (ownInputs === 0) {
      return [...new Set(tx.inputs.map(({ address }) => address).filter(address => address != null))].map(address => ({ address, amount: null }))
    }

    // Outputs of a joint transaction may be payments of somebody else
    if (ownInputs < tx.inputs.length) {
      return []
    }

    const external = tx.outputs.filter(output => own(output.address) == null)
    const paid = external.length > 0 ? external : this.withoutChange(tx, tx.outputs, owned)

    return paid.map(({ address, amount }) => ({ address, amount }))
  }

  private related (tx: CoreTx, owned: OwnedMap, scope: Scope): { projectIds: Array<string | null>, addresses: string[] } {
    const touched = [...tx.inputs, ...tx.outputs]
      .map(side => side.address != null ? owned.get(side.address) : undefined)
      .filter(own => own != null)
      .filter(own => 'all' in scope || own.projectId === scope.projectId)

    return {
      projectIds: [...new Set(touched.map(own => own.projectId))],
      addresses: [...new Set(touched.map(own => own.address))]
    }
  }

  /**
   * What an address got from outside, without dust. For internal funding what the other
   * projects moved there counts instead.
   */
  receivedAt (address: string, txs: CoreTx[], owned: OwnedMap, internal: boolean, dust: Set<string>): bigint {
    const projectId = owned.get(address)?.projectId ?? null

    return sum(txs.filter(tx => {
      const payers = tx.inputs.map(input => input.address != null ? owned.get(input.address) : undefined).filter(own => own != null)

      return internal ? payers.length > 0 && payers.every(own => own.projectId !== projectId) : payers.length === 0
    }).flatMap(tx => tx.outputs.filter(output => output.address === address && !dust.has(outpoint({ txid: tx.txid, vout: output.index }))).map(({ amount }) => amount)))
  }

  private nothing (): Record<FundingType, bigint> {
    return Object.fromEntries(Object.keys(FUNDING_TYPES).map(type => [type, 0n])) as Record<FundingType, bigint>
  }

  // A category set by the user wins over what the address stands for
  private source (funding: Array<FundingType | null>, annotation?: TxAnnotation): FundingType {
    if (annotation?.category != null && annotation.category !== '') {
      return CATEGORY_FUNDING.get(annotation.category) ?? 'other'
    }

    const [first] = funding

    return first != null && funding.every(type => type === first) ? first : 'other'
  }
}
