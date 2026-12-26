import { randomUUID } from 'node:crypto'
import type { CoinSource } from '../../shared/api'
import type { SendPreview, SendResult, Utxo } from '../../shared/types'
import { uncoveredProjects } from '../../shared/viewLink'
import type { ChangeFor, Draft, SignedTransaction } from '../blockchains/BlockchainAdapter'
import { SEND_VISIBLE_MS } from '../constants'
import { outpoint } from '../services/LedgerService'
import type { StoredSend, Workspace } from '../services/WorkspaceStore'
import type { Session, TreasuryContext } from '../TreasuryContext'

const NOT_SHOWN = 'The network does not show this payment'
const REPLACED = 'Another transaction has spent the same coins, this payment can not happen any more'
const ORPHAN = 'It spends the change of an earlier payment that the network does not show. Resend that one first'

interface PreparedSend extends Draft {
  /** Who pays and who gets the change, as the user has seen it */
  parties: string
  sessionId: string
  recipient: string
  amount: bigint
  issued: IssuedChange | null
  note: string
  category: string
}

/** A change address that was not used before, its index is taken once the payment is signed */
export interface IssuedChange {
  key: string
  index: number
}

/** Balances, history and payments */
export class CoreController {
  private readonly prepared = new Map<string, PreparedSend>()

  constructor (private readonly context: TreasuryContext) {}

  refresh = async (): Promise<void> => {
    await this.context.exclusive('core', async () => {
      const session = this.context.requireSession()
      const { workspace } = session

      try {
        const result = await this.context.chain.scan(workspace.network, {
          xpubs: workspace.xpubs,
          accounts: [0, ...this.context.recordsOf(workspace, 'project').map(({ data }) => data.accountIndex)],
          knownIndexes: this.knownIndexes(workspace),
          derive: (account, branch, index) => this.context.derive(workspace, account, branch, index),
          watch: this.context.watched(workspace),
          previous: workspace.core
        })

        const uncovered = uncoveredProjects(account => workspace.xpubs[account] != null, this.context.recordsOf(workspace, 'project').map(({ data }) => data), this.context.readOnly)

        workspace.core = {
          lastSync: Date.now(),
          lastError: null,
          warning: [result.warning, uncovered].filter(text => text != null).join('. ') || null,
          tip: result.tip,
          addresses: result.addresses,
          txs: result.txs,
          utxos: result.utxos
        }

        for (const [key, index] of Object.entries(result.lastUsed)) {
          workspace.nextIndex[key] = Math.max(workspace.nextIndex[key] ?? 0, index + 1)
        }

        if (this.context.needsAccounts(workspace)) {
          workspace.core.warning = [workspace.core.warning, `Only the first ${workspace.xpubs.length} accounts were checked and the last of them are in use, so more money may exist. Enter the master password once in Settings, Dash Platform, then refresh`].filter(text => text != null).join('. ')
        }

        const seen = new Set(result.txs.map(tx => tx.txid))
        // Released here, yet it happened: it has to be finished
        workspace.assetLocks.filter(lock => (lock.status === 'signed' || lock.status === 'discarded') && seen.has(lock.txid)).forEach(lock => {
          lock.status = 'broadcast'
          lock.error = null
        })
        workspace.sends.filter(send => seen.has(send.txid)).forEach(send => {
          send.status = 'sent'
          send.error = null
        })
        // Accepted by a node and dropped later: otherwise its coins would stay reserved without a word
        workspace.sends.filter(send => send.status === 'sent' && !seen.has(send.txid) && Date.now() - (send.broadcastAt ?? send.createdAt) > SEND_VISIBLE_MS).forEach(send => {
          send.status = 'unknown'
          send.error = NOT_SHOWN
        })
        this.explain(workspace, seen)
      } catch (error) {
        // The last known state stays as it is, only its age is visible
        workspace.core.lastError = (error as Error).message
        throw error
      } finally {
        if (this.context.session === session) {
          await this.context.persist(session)
        }
      }
    })
  }

  /** Told anew every time: the transaction that took the coins may disappear as well */
  private explain (workspace: Workspace, seen: Set<string>): void {
    const replaced = this.context.replaced(workspace)

    for (const send of workspace.sends.filter(({ status, txid }) => status !== 'discarded' && !seen.has(txid))) {
      const parents = workspace.sends.filter(other => other.status !== 'sent' && !seen.has(other.txid) && send.inputs.some(input => input.startsWith(`${other.txid}:`)))

      if (replaced.has(send.txid)) {
        send.status = 'unknown'
        send.error = REPLACED
      } else if (parents.length > 0) {
        send.status = 'unknown'
        send.error = ORPHAN
      } else if (send.error === REPLACED || send.error === ORPHAN) {
        send.error = NOT_SHOWN
      }
    }
  }

  /** The coins of the chosen projects, or only of the chosen addresses, that may be spent now */
  spendable (workspace: Workspace, source: CoinSource): Utxo[] {
    const owned = this.context.owned(workspace)
    // The same ids that the list of addresses shows, also for those that nobody described
    const byId = new Map([...owned.values()].map(({ address, accountIndex, branch, index }) => [this.context.recordId(workspace, `address:${accountIndex}/${branch}/${index}`), address]))
    const wanted = new Set(source.addressIds.map(id => {
      const address = this.context.record(workspace, 'address', id)?.data.address ?? byId.get(id)

      if (address == null) {
        throw new Error('A selected address is not known, choose the coins again')
      }

      return address
    }))

    return this.context.available(workspace, owned).filter(({ address }) =>
      source.projectIds.includes(owned.get(address)?.projectId ?? null) && (wanted.size === 0 || wanted.has(address)))
  }

  /**
   * The change stays with those who pay: it belongs to the first chosen project that pays.
   * It goes to a new address of its change branch, or to the address that paid most when
   * the project is set so.
   */
  build (workspace: Workspace, source: CoinSource, draft: (coins: Utxo[], changeFor: ChangeFor) => Draft): Draft & { issued: IssuedChange | null } {
    const owned = this.context.owned(workspace)
    const fresh = new Map<string, IssuedChange>()

    const built = draft(this.spendable(workspace, source), inputs => {
      const projectId = source.projectIds.find(id => inputs.some(({ address }) => (owned.get(address)?.projectId ?? null) === id))
      const own = inputs.filter(({ address }) => projectId !== undefined && (owned.get(address)?.projectId ?? null) === projectId)
      const account = own.length > 0 ? owned.get(own[0].address)?.accountIndex : undefined

      if (account == null) {
        throw new Error('Select a project to pay from')
      }

      if (projectId != null && this.context.record(workspace, 'project', projectId)?.data.changeToSource === true) {
        return this.largestSource(own)
      }

      const key = `${account}/1`
      const index = workspace.nextIndex[key] ?? 0
      const address = this.context.derive(workspace, account, 1, index)
      fresh.set(address, { key, index })

      return address
    })

    return { ...built, issued: built.change > 0n ? fresh.get(built.changeAddress) ?? null : null }
  }

  private largestSource (inputs: Utxo[]): string {
    const paid = new Map<string, bigint>()
    inputs.forEach(({ address, amount }) => paid.set(address, (paid.get(address) ?? 0n) + amount))

    return [...paid].sort(([, a], [, b]) => a < b ? 1 : a > b ? -1 : 0)[0][0]
  }

  /** An index is never offered again, also when a refresh moved it further */
  takeChange (workspace: Workspace, issued: IssuedChange | null): void {
    if (issued != null) {
      workspace.nextIndex[issued.key] = Math.max(workspace.nextIndex[issued.key] ?? 0, issued.index + 1)
    }
  }

  sign (workspace: Workspace, seed: Uint8Array, draft: Draft): SignedTransaction {
    const keys = this.signingKeys(workspace, seed, draft.inputs)

    try {
      return this.context.chain.sign(workspace.network, draft, keys)
    } finally {
      keys.forEach(key => key.fill(0))
    }
  }

  private signingKeys (workspace: Workspace, seed: Uint8Array, inputs: Utxo[]): Uint8Array[] {
    const owned = this.context.owned(workspace)

    return inputs.map(input => {
      const own = owned.get(input.address)

      if (own == null) {
        throw new Error('A selected coin does not belong to this wallet')
      }

      return this.context.chain.privateKey(seed, workspace.network, own.accountIndex, own.branch, own.index)
    })
  }

  prepareSend = async (input: { source: CoinSource, recipient: string, amount: bigint, allowMixing: boolean, note: string, category: string }): Promise<SendPreview> => {
    const session = this.context.requireRecovered()
    const { workspace } = session

    if (workspace.core.lastSync == null) {
      throw new Error('Load the balance first')
    }

    // The note is stored after the signature, too late for a refusal
    this.context.cipher.assertFits('txNote', { txid: '0'.repeat(64), note: input.note, category: input.category, projectId: null })

    const recipient = input.recipient.trim()
    const built = this.build(workspace, input.source, (coins, changeFor) => this.context.chain.draftPayment(workspace.network, { recipient, amount: input.amount }, coins, changeFor))
    const owned = this.context.owned(workspace)
    const projects = new Set(built.inputs.map(({ address }) => owned.get(address)?.projectId ?? null))
    const changeOwner = owned.get(built.changeAddress)?.projectId ?? null

    if (projects.size > 1 && !input.allowMixing) {
      throw new Error('The payment would combine coins of several projects. Allow it explicitly or select one project')
    }

    const id = randomUUID()
    this.prepared.clear()
    this.prepared.set(id, { ...built, parties: this.parties(workspace, built), sessionId: session.id, recipient, amount: input.amount, note: input.note, category: input.category })

    return {
      id,
      recipient,
      amount: input.amount,
      fee: built.fee,
      change: built.change,
      changeAddress: built.change > 0n ? built.changeAddress : null,
      changeProject: built.change > 0n ? this.context.projectName(workspace, changeOwner) : null,
      changeToSource: built.change > 0n && built.issued == null,
      inputs: built.inputs.map(({ txid, vout, address, amount }) => ({ txid, vout, address, amount, project: this.context.projectName(workspace, owned.get(address)?.projectId ?? null) })),
      mixesProjects: projects.size > 1,
      unsignedHex: built.unsignedHex
    }
  }

  /** The names of the accounts behind the coins. A synchronization may bring the project of one */
  private parties (workspace: Workspace, { inputs, change, changeAddress }: Draft): string {
    const owned = this.context.owned(workspace)
    const nameOf = (address: string): string => this.context.projectName(workspace, owned.get(address)?.projectId ?? null)

    return JSON.stringify([inputs.map(({ address }) => nameOf(address)), change > 0n ? nameOf(changeAddress) : null])
  }

  confirmSend = async (id: string, password: string): Promise<SendResult> => await this.context.exclusive('spend', async generation => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    const prepared = this.prepared.get(id)

    if (prepared == null || prepared.sessionId !== session.id) {
      throw new Error('This payment was already processed or replaced, prepare it again')
    }

    const available = new Set(this.context.available(workspace).map(outpoint))

    if (prepared.inputs.some(utxo => !available.has(outpoint(utxo)))) {
      this.prepared.delete(id)
      throw new Error('The selected coins are not available any more, prepare the payment again')
    }

    if (this.parties(workspace, prepared) !== prepared.parties) {
      this.prepared.delete(id)
      throw new Error('The projects have changed since the review, go back and check the payment again')
    }

    await this.context.chain.verifyInputs(workspace.network, prepared.inputs)
    this.context.assertUnlocked(session, generation)
    const spend = prepared.amount + prepared.fee
    const signed = await this.context.withSeed(session, password, async seed => this.sign(workspace, seed, prepared), spend)
    const { quick } = session

    // A prepared payment is signed once
    this.prepared.delete(id)

    const send: StoredSend = {
      id,
      txid: signed.txid,
      txHex: signed.hex,
      entry: signed.entry,
      inputs: prepared.inputs.map(outpoint),
      recipient: prepared.recipient,
      amount: prepared.amount,
      fee: prepared.fee,
      status: 'broadcasting',
      createdAt: Date.now(),
      error: null
    }
    workspace.sends.push(send)

    this.takeChange(workspace, prepared.issued)

    const noteId = this.context.recordId(workspace, `tx:${send.txid}`)

    if (prepared.note !== '' || prepared.category !== '') {
      this.context.putRecord(workspace, 'txNote', noteId,
        { txid: send.txid, note: prepared.note, category: prepared.category, projectId: null })
    }

    // Saved before the broadcast: after a crash the same bytes are sent again, never a new payment
    try {
      await this.context.persist(session)
    } catch (error) {
      // Nothing left this computer, so the payment does not exist. Only its change address stays taken
      workspace.sends = workspace.sends.filter(other => other !== send)
      workspace.records = workspace.records.filter(record => record.id !== noteId)
      this.context.refundPin(quick, password, spend)
      throw error
    }

    try {
      await this.broadcast(session, send)
    } catch {
      // The money may be gone: this must never look like a payment that failed
      return 'unsaved'
    }

    return send.status
  })

  /** Sends exactly the same signed bytes again, the network accepts them only once */
  retrySend = async (id: string): Promise<void> => {
    await this.context.exclusive('spend', async () => {
      const session = this.context.requireSession()
      const send = this.findSend(session, id)

      if (send.status !== 'sent') {
        await this.broadcast(session, send)
      }
    })
  }

  /** Releases the coins of a payment the network does not know */
  discardSend = async (id: string): Promise<void> => {
    await this.context.exclusive('spend', async () => {
      const session = this.context.requireSession()
      const send = this.findSend(session, id)

      if (await this.isKnown(session.workspace, send.txid)) {
        send.status = 'sent'
        await this.context.persist(session)
        throw new Error('The network already has this payment, it can not be discarded')
      }

      send.status = 'discarded'
      await this.context.persist(session)
    })
  }

  private async broadcast (session: Session, send: StoredSend): Promise<void> {
    try {
      await this.context.chain.broadcast(session.workspace.network, send.txHex)
      send.status = 'sent'
      send.broadcastAt = Date.now()
      send.error = null
    } catch (error) {
      // An error is not a proof of failure: the node may have relayed the payment
      const known = await this.isKnown(session.workspace, send.txid).catch(() => false)
      send.status = known ? 'sent' : 'unknown'
      send.broadcastAt = known ? Date.now() : send.broadcastAt
      send.error = known ? null : (error as Error).message
    }

    await this.context.persist(session)
  }

  private async isKnown (workspace: Workspace, txid: string): Promise<boolean> {
    return await this.context.chain.isKnown(workspace.network, txid)
  }

  private findSend (session: Session, id: string): StoredSend {
    const send = session.workspace.sends.find(send => send.id === id)

    if (send == null || send.status === 'discarded') {
      throw new Error('Payment not found')
    }

    return send
  }

  private knownIndexes (workspace: Workspace): Record<string, number> {
    const known: Record<string, number> = {}

    for (const [key, next] of Object.entries(workspace.nextIndex)) {
      known[key] = next - 1
    }

    for (const { data } of this.context.recordsOf(workspace, 'address')) {
      const key = `${data.accountIndex}/${data.branch}`
      known[key] = Math.max(known[key] ?? -1, data.index)
    }

    return known
  }
}
