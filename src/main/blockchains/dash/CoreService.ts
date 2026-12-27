import { InstantLock, Transaction, DashCoreSDK } from 'dash-core-sdk'
import type { Branch, CoreTx, Network, Utxo } from '../../../shared/types'
import { ACCOUNT_GAP, ADDRESS_CHUNK, DASHSCAN_URLS, FINAL_CONFIRMATIONS, GAP_LIMIT, MAX_NEW_ADDRESSES, MAX_PAGES, PAGE_LIMIT, REQUEST_TIMEOUT_MS, RETRY_DELAYS_MS } from '../../constants'
import type { AddressSnapshot } from '../../services/WorkspaceStore'
import type { ScanRequest, ScanResult } from '../BlockchainAdapter'

interface DashscanTx {
  hash: string
  type: string | null
  blockHeight: number | null
  timestamp: string | null
  instantLock: string | null
  chainLocked: boolean
  vIn: Array<{ address: string | null, amount: string | null, prevTxHash: string | null, vOutIndex: number | null }> | null
  vOut: Array<{ address: string | null, addresses: string[] | null, value: number | string | null, number: number | null }> | null
}

export interface AddressInfo {
  address: string
  balance: bigint
  txCount: number
}

export interface TxStatus {
  height: number | null
  instantLock: string | null
  chainLocked: boolean
}

/** Public blockchain data source, replaced by a fake in tests */
export interface CoreSource {
  tip: () => Promise<number>
  addressInfos: (addresses: string[]) => Promise<AddressInfo[]>
  utxos: (addresses: string[]) => Promise<Utxo[]>
  transactions: (address: string) => Promise<CoreTx[]>
  /** null when the source does not know the transaction */
  status: (txid: string) => Promise<TxStatus | null>
  /** Raw previous transaction, verified against its hash */
  rawTransaction: (txid: string) => Promise<Transaction | null>
  broadcast: (transaction: Transaction) => Promise<void>
}

const TXID = /^[0-9a-f]{64}$/

const duffs = (value: string | number | null): bigint => {
  const text = String(value)

  if (!/^\d+$/.test(text)) {
    throw new Error('Core data source returned an invalid amount')
  }

  return BigInt(text)
}

function chunks<T> (items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))
}

export async function mapLimit<T, R> (items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index])
    }
  }))

  return results
}

/**
 * Dashscan of pshenmic for reads, DAPI for broadcast and raw transactions.
 * Only plain addresses are requested, an xpub never leaves the application.
 */
export class DashscanCoreSource implements CoreSource {
  private sdk: DashCoreSDK | null = null

  constructor (private readonly network: Network) {}

  async tip (): Promise<number> {
    const { resultSet } = await this.request<{ resultSet: Array<{ height: number }> }>('/blocks?limit=1&order=desc')

    if (!Number.isInteger(resultSet?.[0]?.height)) {
      throw new Error('Core data source returned no chain tip')
    }

    return resultSet[0].height
  }

  async addressInfos (addresses: string[]): Promise<AddressInfo[]> {
    const pages = await mapLimit(chunks(addresses, ADDRESS_CHUNK), 4, async chunk => {
      const infos = await this.request<Array<{ address: string, balance: string, txCount: number }>>(`/addresses/info?addresses=${chunk.join(',')}`)
      const byAddress = new Map(infos.map(info => [info.address, info]))

      // A missing address is an incomplete answer, not a zero balance
      return chunk.map(address => {
        const info = byAddress.get(address)

        if (info == null) {
          throw new Error('Core data source returned an incomplete address list')
        }

        return { address, balance: duffs(info.balance), txCount: Number(info.txCount) }
      })
    })

    return pages.flat()
  }

  async utxos (addresses: string[]): Promise<Utxo[]> {
    const requested = new Set(addresses)
    const pages = await mapLimit(chunks(addresses, ADDRESS_CHUNK), 4, async chunk =>
      await this.request<Array<{ prevTxHash: string, vOutIndex: number, address: string, amount: string, blockHeight: number | null }>>(`/addresses/utxo?addresses=${chunk.join(',')}`))

    return pages.flat().map(utxo => {
      if (!requested.has(utxo.address) || !TXID.test(utxo.prevTxHash)) {
        throw new Error('Core data source returned an unexpected output')
      }

      if (utxo.blockHeight != null && !(Number.isSafeInteger(utxo.blockHeight) && utxo.blockHeight > 0)) {
        throw new Error('Core data source returned an output with an impossible height')
      }

      return { txid: utxo.prevTxHash, vout: utxo.vOutIndex, address: utxo.address, amount: duffs(utxo.amount), height: utxo.blockHeight }
    })
  }

  async transactions (address: string): Promise<CoreTx[]> {
    const collected: CoreTx[] = []

    // Newest first: only this order includes the transactions of the mempool
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { resultSet, pagination } = await this.request<{ resultSet: DashscanTx[], pagination: { total: number } }>(
        `/address/${address}/transactions?limit=${PAGE_LIMIT}&page=${page}&order=desc`)
      collected.push(...resultSet.map(tx => this.toCoreTx(tx)))

      if (page * PAGE_LIMIT >= pagination.total) {
        return collected
      }
    }

    throw new Error(`Address ${address} has too many transactions for this application`)
  }

  async status (txid: string): Promise<TxStatus | null> {
    try {
      const tx = await this.request<DashscanTx>(`/transaction/${txid}`)

      return { height: tx.blockHeight, instantLock: tx.instantLock, chainLocked: tx.chainLocked }
    } catch (error) {
      if ((error as { status?: number }).status === 404) {
        return null
      }

      throw error
    }
  }

  async rawTransaction (txid: string): Promise<Transaction | null> {
    const response = await this.core().getTransaction(txid).catch((error: Error) => {
      if (/not found|no such|no information/i.test(error.message)) {
        return null
      }

      throw error
    })

    if (response == null) {
      return null
    }

    const transaction = Transaction.fromBytes(response.transaction)

    if (transaction.hash() !== txid) {
      throw new Error('Node returned another transaction')
    }

    return transaction
  }

  async broadcast (transaction: Transaction): Promise<void> {
    await this.core().broadcastTransaction(transaction.bytes())
  }

  private core (): DashCoreSDK {
    this.sdk ??= new DashCoreSDK({ network: this.network })

    return this.sdk
  }

  private toCoreTx (tx: DashscanTx): CoreTx {
    if (!TXID.test(tx.hash)) {
      throw new Error('Core data source returned an invalid transaction')
    }

    return {
      txid: tx.hash,
      type: tx.type ?? 'CLASSIC',
      height: tx.blockHeight,
      time: tx.timestamp != null ? Date.parse(tx.timestamp) : null,
      instantLocked: tx.instantLock != null,
      chainLocked: tx.chainLocked,
      inputs: (tx.vIn ?? []).map(input => ({
        address: input.address,
        amount: input.amount != null ? duffs(input.amount) : null,
        ...(input.prevTxHash != null && input.vOutIndex != null ? { outpoint: `${input.prevTxHash}:${input.vOutIndex}` } : {})
      })),
      outputs: (tx.vOut ?? []).map((output, index) => ({
        address: output.address ?? output.addresses?.[0] ?? null,
        amount: duffs(output.value),
        index: output.number ?? index
      }))
    }
  }

  private async request<T> (path: string): Promise<T> {
    let lastError = new Error('No response')

    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      if (attempt > 0) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS_MS[attempt - 1]))
      }

      let response: Response

      try {
        response = await fetch(`${DASHSCAN_URLS[this.network]}${path}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), redirect: 'error' })
      } catch (error) {
        lastError = new Error(`Core data source is not available: ${(error as Error).message}`)
        continue
      }

      if (response.ok) {
        return await response.json() as T
      }

      lastError = Object.assign(new Error(`Core data source answered with status ${response.status}`), { status: response.status })

      if (response.status < 500 && response.status !== 429) {
        break
      }
    }

    throw lastError
  }
}

/** Primitives that read the state of the wallet from a data source */
export class CoreService {
  /**
   * Walks accounts and branches until the gap limit. Indexes known from the
   * metadata extend the window, so addresses beyond the gap are found as well.
   */
  async discover (source: CoreSource, request: ScanRequest): Promise<{ infos: Map<string, AddressInfo>, utxos: Utxo[], lastUsed: Record<string, number>, accounts: number[] }> {
    const infos = new Map<string, AddressInfo>()
    const utxos: Utxo[] = []
    const lastUsed: Record<string, number> = {}
    const scanned: Record<string, number> = {}
    const usedAccounts = new Set(request.accounts)

    for (;;) {
      const highest = Math.max(0, ...usedAccounts)
      const accounts = request.xpubs.map((_, account) => account)
        .filter(account => usedAccounts.has(account) || account <= highest + ACCOUNT_GAP)
      const batch: Array<{ key: string, account: number, index: number, address: string }> = []

      for (const account of accounts) {
        for (const branch of [0, 1] as Branch[]) {
          const key = `${account}/${branch}`
          const end = Math.max(lastUsed[key] ?? -1, request.knownIndexes[key] ?? -1) + GAP_LIMIT

          for (let index = scanned[key] ?? 0; index <= end; index++) {
            batch.push({ key, account, index, address: request.derive(account, branch, index) })
          }

          scanned[key] = Math.max(scanned[key] ?? 0, end + 1)
        }
      }

      if (batch.length === 0) {
        return { infos, utxos, lastUsed, accounts }
      }

      // One request never names the addresses of two accounts, the source would learn that they belong together
      const answers = await mapLimit(accounts, 3, async account => {
        const addresses = batch.filter(item => item.account === account).map(({ address }) => address)

        return addresses.length > 0 ? await Promise.all([source.addressInfos(addresses), source.utxos(addresses)]) : [[], []] as [AddressInfo[], Utxo[]]
      })
      // The batch is in the order of the accounts, so are the answers
      const batchInfos = answers.flatMap(([infos]) => infos)
      const batchUtxos = answers.flatMap(([, utxos]) => utxos)
      const withOutputs = new Set(batchUtxos.map(utxo => utxo.address))
      utxos.push(...batchUtxos)

      // Over the whole scan: a source may repeat an output under another address
      if (new Set(utxos.map(({ txid, vout }) => `${txid}:${vout}`)).size !== utxos.length) {
        throw new Error('Core data source returned an output twice')
      }

      batchInfos.forEach((info, position) => {
        const { key, account, index } = batch[position]
        infos.set(info.address, info)

        if (info.txCount > 0 || withOutputs.has(info.address)) {
          if (index - Math.max(request.knownIndexes[key] ?? 0, 0) > MAX_NEW_ADDRESSES) {
            throw new Error('Core data source reports too many used addresses, the answer can not be right')
          }

          lastUsed[key] = Math.max(lastUsed[key] ?? -1, index)
          usedAccounts.add(account)
        }
      })
    }
  }

  async scan (source: CoreSource, request: ScanRequest): Promise<Omit<ScanResult, 'warning'>> {
    const before = await source.tip()
    const { infos, utxos, lastUsed, accounts } = await this.discover(source, request)
    const watched = new Set(request.watch)
    const previousTxs = new Map(request.previous.txs.map(tx => [tx.txid, tx]))
    const txs = new Map<string, CoreTx>()

    const snapshots = new Map<string, AddressSnapshot>()

    const read = async (info: AddressInfo, expected: boolean): Promise<void> => {
      const outputs = utxos.filter(utxo => utxo.address === info.address).map(utxo => `${utxo.txid}:${utxo.vout}:${utxo.height ?? ''}`).sort().join(',')

      const empty = info.txCount === 0 && outputs === ''

      if (empty && !expected) {
        return
      }

      const previous = request.previous.addresses[info.address]
      const unchanged = previous != null && previous.txCount === info.txCount && previous.balance === info.balance && previous.utxos === outputs
      // A history that was incomplete once is read again
      const settled = unchanged && previous.txids.length > 0 && previous.txids.length >= info.txCount && previous.txids.every(txid => {
        const height = previousTxs.get(txid)?.height

        return height != null && before - height + 1 >= FINAL_CONFIRMATIONS
      }) && previous.txids.every(txid => this.namesCoins(previousTxs.get(txid) as CoreTx))

      // Recent transactions are always read again: they may be reorganized
      const history = settled ? previous.txids.map(txid => previousTxs.get(txid) as CoreTx) : await source.transactions(info.address)
      history.forEach(tx => txs.set(tx.txid, tx))

      if (empty && history.length === 0) {
        return
      }

      snapshots.set(info.address, { txCount: info.txCount, balance: info.balance, utxos: outputs, txids: [...new Set(history.map(tx => tx.txid))] })
    }

    await mapLimit([...infos.values()], 6, async info => await read(info, watched.has(info.address)))

    // The source counts only transactions in blocks. An address that received and spent before the
    // next block looks unused, only the transaction that spent its coins names it
    const followed = new Set(watched)

    for (;;) {
      const missed = [...new Set([...txs.values()].filter(({ height }) => height == null).flatMap(({ inputs }) => inputs.map(({ address }) => address)))]
        .flatMap(address => address != null && !snapshots.has(address) && !followed.has(address) ? infos.get(address) ?? [] : [])

      if (missed.length === 0) {
        break
      }

      missed.forEach(({ address }) => followed.add(address))
      await mapLimit(missed, 6, async info => await read(info, true))
    }

    const highest = [...utxos, ...txs.values()].reduce((top, { height }) => Math.max(top, height ?? 0), 0)
    // A block may arrive during the scan
    const tip = highest > before ? await source.tip() : before

    if (highest > tip) {
      throw new Error('Core data source returned a transaction above the end of the chain')
    }

    return { tip, addresses: Object.fromEntries(snapshots), txs: [...txs.values()], utxos, lastUsed, accounts }
  }

  /** Histories stored by earlier versions do not tell which coins were spent */
  private namesCoins ({ inputs }: CoreTx): boolean {
    return inputs.every(({ address, outpoint }) => address == null || outpoint != null)
  }

  /** Compares the history with the reported balances, null when they agree */
  verify (result: Omit<ScanResult, 'warning'>): string | null {
    const balances = new Map<string, bigint>()

    for (const tx of result.txs) {
      for (const input of tx.inputs) {
        if (input.address != null && input.amount != null) {
          balances.set(input.address, (balances.get(input.address) ?? 0n) - input.amount)
        }
      }

      for (const output of tx.outputs) {
        if (output.address != null) {
          balances.set(output.address, (balances.get(output.address) ?? 0n) + output.amount)
        }
      }
    }

    const wrong = Object.keys(result.addresses).filter(address => {
      const unspent = result.utxos.filter(utxo => utxo.address === address).reduce((total, utxo) => total + utxo.amount, 0n)

      return unspent !== (balances.get(address) ?? 0n)
    })

    return wrong.length === 0 ? null : `History and unspent outputs do not agree for ${wrong.length} address(es), the source may still be indexing`
  }

  parseInstantLock (hex: string, txid: string): InstantLock | null {
    const lock = InstantLock.fromHex(hex)

    return lock.txId === txid ? lock : null
  }
}
