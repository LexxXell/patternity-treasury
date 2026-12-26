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

/** A transaction signed here, with the coins it spends */
export interface OwnTransaction {
  entry: CoreTx
  inputs: string[]
  /** The network took it, as far as this installation knows */
  accepted: boolean
}

export interface CoreState {
  txs: CoreTx[]
  utxos: Utxo[]
}

export interface Coins extends CoreState {
  /** Own transactions that the source does not show completely */
  waiting: Set<string>
  /** Why the numbers may still change, null when they are certain */
  doubt: string | null
}

const DOUBT = {
  rivals: 'Two transactions spend the same coins and none of them is confirmed. Only one is counted',
  unnamed: 'The source does not say which coins a transaction has spent, so some change is left out of the balance'
}

interface Node {
  tx: CoreTx
  inputs: string[]
  seen: boolean
}

/** Pure accounting over transactions with inputs and outputs, every amount is an integer of the smallest unit */
export class LedgerService {
  /**
   * A data source needs some seconds to show a payment, and may show it for the recipient
   * first. What was signed here is known exactly, so it does not wait for the source.
   * Only transactions that can exist together are counted, and no coin that one of them spends.
   */
  withOwn ({ txs, utxos }: CoreState, own: OwnTransaction[], isOwned: (address: string) => boolean): Coins {
    const { nodes, dropped, rivals } = this.coexisting(txs, own, isOwned)
    const listed = new Set(utxos.map(outpoint))
    const spent = new Set(nodes.flatMap(({ inputs }) => inputs))
    // A spending that does not name its coin: which change it took can only be guessed
    const unnamed = new Set(nodes.flatMap(({ tx, seen }) => seen ? tx.inputs.flatMap(({ address, amount, outpoint }) => outpoint == null && address != null ? [`${address}:${amount}`] : []) : []))
    const accepted = new Set(own.filter(({ accepted }) => accepted).map(({ entry }) => entry.txid))
    const waiting = new Set<string>()
    const outputs: Utxo[] = []
    let guessed = false

    for (const { tx: { txid, height, outputs: created }, inputs, seen } of nodes.filter(({ tx }) => accepted.has(tx.txid))) {
      if (!seen || inputs.some(input => listed.has(input))) {
        waiting.add(txid)
      }

      for (const { address, amount, index } of created) {
        const id = outpoint({ txid, vout: index })

        if (address == null || !isOwned(address) || listed.has(id) || spent.has(id)) {
          continue
        }

        if (unnamed.has(`${address}:${amount}`)) {
          guessed = true
          continue
        }

        waiting.add(txid)
        outputs.push({ txid, vout: index, address, amount, height })
      }
    }

    return {
      txs: nodes.map(({ tx }) => tx),
      // The source may still list a coin whose spending it already shows
      utxos: [...utxos.filter(({ txid }) => !dropped.has(txid)), ...outputs].filter(utxo => !spent.has(outpoint(utxo))),
      waiting,
      doubt: rivals ? DOUBT.rivals : guessed ? DOUBT.unnamed : null
    }
  }

  /**
   * The transactions that can exist together. Of several that spend one coin the most certain
   * stays: in a block, then locked, then shown by the source, then the one that leaves less.
   * Without its parent a transaction can not exist either.
   */
  private coexisting (txs: CoreTx[], own: OwnTransaction[], isOwned: (address: string) => boolean): { nodes: Node[], dropped: Set<string>, rivals: boolean } {
    const shown = new Set(txs.map(({ txid }) => txid))
    const signed = new Map(own.map(({ entry, inputs }) => [entry.txid, inputs]))
    const all: Node[] = [
      ...[...new Map(txs.map(tx => [tx.txid, tx])).values()].map(tx => ({ tx, inputs: signed.get(tx.txid) ?? tx.inputs.flatMap(({ outpoint }) => outpoint ?? []), seen: true })),
      ...own.filter(({ entry, accepted }) => accepted && !shown.has(entry.txid)).map(({ entry, inputs }) => ({ tx: entry, inputs, seen: false }))
    ]
    const certainty = ({ tx, seen }: Node): number => tx.height != null ? 3 : tx.instantLocked && seen ? 2 : seen ? 1 : 0
    const kept = ({ tx }: Node): bigint => sum(tx.outputs.filter(({ address }) => address != null && isOwned(address)).map(({ amount }) => amount))
    const ranked = all.map(node => ({ node, rank: certainty(node), kept: kept(node) }))
      .sort((a, b) => b.rank - a.rank || (a.kept === b.kept ? (a.node.tx.txid < b.node.tx.txid ? -1 : 1) : a.kept < b.kept ? -1 : 1))
    // Signed here, but the network does not have it: its change does not exist
    const absent = own.filter(({ entry, accepted }) => !accepted && !shown.has(entry.txid)).map(({ entry }) => entry.txid)
    const orphans = new Set<string>()

    for (;;) {
      const taken = new Map<string, number>()
      const dropped = new Set([...absent, ...orphans])
      let rivals = false

      for (const { node: { tx, inputs }, rank } of ranked) {
        if (dropped.has(tx.txid)) {
          continue
        }

        const winner = inputs.map(input => taken.get(input)).find(value => value != null)

        if (winner != null && rank < 3) {
          dropped.add(tx.txid)
          rivals ||= winner < 3 && rank > 0
          continue
        }

        inputs.forEach(input => taken.set(input, rank))
      }

      const next = all.filter(({ tx, inputs }) => tx.height == null && !dropped.has(tx.txid) && inputs.some(input => dropped.has(input.split(':')[0])))

      if (next.length === 0) {
        return { nodes: all.filter(({ tx }) => !dropped.has(tx.txid)), dropped, rivals }
      }

      next.forEach(({ tx }) => orphans.add(tx.txid))
    }
  }

  /** Own transactions that can not happen any more: one of the given took their coins, or they spend the output of such a transaction */
  replaced (txs: CoreTx[], own: Array<Pick<OwnTransaction, 'entry' | 'inputs'>>): Set<string> {
    const spenders = new Map(txs.flatMap(({ txid, inputs }) => inputs.flatMap(({ outpoint }) => outpoint != null ? [[outpoint, txid] as const] : [])))
    const happened = new Set(txs.map(({ txid }) => txid))
    const replaced = new Set<string>()

    for (let before = -1; before !== replaced.size;) {
      before = replaced.size

      own.filter(({ entry: { txid }, inputs }) => !happened.has(txid) && inputs.some(input => spenders.has(input) || replaced.has(input.split(':')[0])))
        .forEach(({ entry }) => replaced.add(entry.txid))
    }

    return replaced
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

      const counted = scopeOutputs.filter(output => !dust.has(outpoint({ txid: tx.txid, vout: output.index })))
      const shown = counted.length > 0 ? counted : scopeOutputs

      return {
        ...base,
        direction: 'incoming',
        // Dust next to a real payment is left out here as it is in the balance
        amount: sum(shown.map(output => output.amount)),
        fee: null,
        uncertainty: null,
        dust: counted.length === 0,
        source: this.source(shown.map(output => owned.get(output.address as string)?.funding ?? null), annotation)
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
