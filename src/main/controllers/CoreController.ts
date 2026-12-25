import { randomUUID } from 'node:crypto'
import { Transaction } from 'dash-core-sdk'
import type { CoinSource } from '../../shared/api'
import type { Branch, SendPreview, Utxo } from '../../shared/types'
import { uncoveredProjects } from '../../shared/viewLink'
import { SEND_VISIBLE_MS } from '../constants'
import { outpoint } from '../services/LedgerService'
import type { BuiltTransaction, OutputFactory } from '../services/TransactionService'
import type { StoredSend, Workspace } from '../services/WorkspaceStore'
import type { Session, TreasuryContext } from '../TreasuryContext'

interface PreparedSend extends BuiltTransaction {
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
      const source = this.context.coreSource(workspace.network)

      try {
        const result = await this.context.core.scan(source, {
          xpubs: workspace.xpubs,
          accounts: [0, ...this.context.recordsOf(workspace, 'project').map(({ data }) => data.accountIndex)],
          knownIndexes: this.knownIndexes(workspace),
          derive: (account, branch, index) => this.context.derive(workspace, account, branch, index),
          previous: workspace.core
        })

        const uncovered = uncoveredProjects(account => workspace.xpubs[account] != null, this.context.recordsOf(workspace, 'project').map(({ data }) => data), this.context.readOnly)

        workspace.core = {
          lastSync: Date.now(),
          lastError: null,
          warning: [this.context.core.verify(result), uncovered].filter(text => text != null).join(' ') || null,
          tip: result.tip,
          addresses: result.addresses,
          txs: result.txs,
          utxos: result.utxos
        }

        for (const [key, index] of Object.entries(result.lastUsed)) {
          workspace.nextIndex[key] = Math.max(workspace.nextIndex[key] ?? 0, index + 1)
        }

        const seen = new Set(result.txs.map(tx => tx.txid))
        workspace.sends.filter(send => seen.has(send.txid)).forEach(send => {
          send.status = 'sent'
          send.error = null
        })
        // Accepted by a node and dropped later: otherwise its coins would stay reserved without a word
        workspace.sends.filter(send => send.status === 'sent' && !seen.has(send.txid) && Date.now() - send.createdAt > SEND_VISIBLE_MS).forEach(send => {
          send.status = 'unknown'
          send.error = 'The network does not show this payment'
        })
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

  /** Coins that may be spent now. Dust and coins of a payment that may still confirm are never offered */
  spendable (workspace: Workspace, source: CoinSource): Utxo[] {
    const owned = this.context.owned(workspace)
    const wanted = new Set(source.addressIds.map(id => this.context.record(workspace, 'address', id)?.data.address))
    const reserved = new Set([
      ...workspace.sends.filter(send => send.status !== 'discarded').flatMap(send => send.inputs),
      ...workspace.assetLocks.flatMap(lock => lock.inputs)
    ])
    const dust = this.context.dust(workspace, owned)
    const locked = new Set(workspace.core.txs.filter(tx => tx.instantLocked).map(tx => tx.txid))

    return workspace.core.utxos.filter(utxo => {
      const own = owned.get(utxo.address)

      return own != null && source.projectIds.includes(own.projectId) &&
        (wanted.size === 0 || wanted.has(utxo.address)) &&
        !reserved.has(outpoint(utxo)) && !dust.has(outpoint(utxo)) &&
        (utxo.height != null || locked.has(utxo.txid))
    })
  }

  /**
   * The change belongs to the first project of the source: a new address of its change
   * branch, or the address that paid most when the project is set so.
   */
  build (workspace: Workspace, source: CoinSource, outputs: OutputFactory): BuiltTransaction & { issued: IssuedChange | null, changeAddress: string } {
    const [projectId] = source.projectIds
    const project = projectId != null ? this.context.record(workspace, 'project', projectId)?.data : undefined
    const account = projectId == null ? 0 : project?.accountIndex

    if (account == null) {
      throw new Error('Select a project to pay from')
    }

    const key = `${account}/1`
    const index = workspace.nextIndex[key] ?? 0
    const fresh = this.context.derive(workspace, account, 1, index)
    const owned = this.context.owned(workspace)
    const built = this.context.transactions.build(this.spendable(workspace, source), outputs, inputs =>
      (project?.changeToSource === true ? this.largestSource(inputs.filter(({ address }) => owned.get(address)?.accountIndex === account)) : null) ?? fresh)

    return { ...built, issued: built.change > 0n && built.changeAddress === fresh ? { key, index } : null }
  }

  /** null when the project itself pays nothing, its coins may be left out of a combined payment */
  private largestSource (inputs: Utxo[]): string | null {
    const paid = new Map<string, bigint>()
    inputs.forEach(({ address, amount }) => paid.set(address, (paid.get(address) ?? 0n) + amount))

    return [...paid].sort(([, a], [, b]) => a < b ? 1 : a > b ? -1 : 0)[0]?.[0] ?? null
  }

  /** An index is never offered again, also when a refresh moved it further */
  takeChange (workspace: Workspace, issued: IssuedChange | null): void {
    if (issued != null) {
      workspace.nextIndex[issued.key] = Math.max(workspace.nextIndex[issued.key] ?? 0, issued.index + 1)
    }
  }

  signingKeys (workspace: Workspace, seed: Uint8Array, inputs: Utxo[]): Uint8Array[] {
    const owned = this.context.owned(workspace)

    return inputs.map(input => {
      const own = owned.get(input.address)

      if (own == null) {
        throw new Error('A selected coin does not belong to this wallet')
      }

      return this.context.keys.privateKey(seed, workspace.network, this.context.keys.addressPath(workspace.network, own.accountIndex, own.branch as Branch, own.index))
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
    const outputs = this.context.transactions.paymentOutputs(recipient, input.amount, workspace.network)
    const built = this.build(workspace, input.source, outputs)
    const owned = this.context.owned(workspace)
    const projects = new Set(built.inputs.map(({ address }) => owned.get(address)?.projectId ?? null))

    if (projects.size > 1 && !input.allowMixing) {
      throw new Error('The payment would combine coins of several projects. Allow it explicitly or select one project')
    }

    const id = randomUUID()
    this.prepared.clear()
    this.prepared.set(id, { ...built, sessionId: session.id, recipient, amount: input.amount, note: input.note, category: input.category })

    return {
      id,
      recipient,
      amount: input.amount,
      fee: built.fee,
      change: built.change,
      changeAddress: built.change > 0n ? built.changeAddress : null,
      changeToSource: built.change > 0n && built.issued == null,
      inputs: built.inputs.map(({ txid, vout, address, amount }) => ({ txid, vout, address, amount, project: this.projectName(workspace, owned.get(address)?.projectId ?? null) })),
      mixesProjects: projects.size > 1,
      unsignedHex: built.transaction.hex()
    }
  }

  confirmSend = async (id: string, password: string): Promise<string> => await this.context.exclusive('spend', async () => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    const prepared = this.prepared.get(id)

    if (prepared == null || prepared.sessionId !== session.id) {
      throw new Error('This payment was already processed or replaced, prepare it again')
    }

    const available = new Set(this.spendable(workspace, { projectIds: this.allProjects(workspace), addressIds: [] }).map(utxo => `${utxo.txid}:${utxo.vout}`))

    if (prepared.inputs.some(utxo => !available.has(`${utxo.txid}:${utxo.vout}`))) {
      this.prepared.delete(id)
      throw new Error('The selected coins are not available any more, prepare the payment again')
    }

    const source = this.context.coreSource(workspace.network)
    await this.context.transactions.verifyInputs(source, prepared.inputs)
    await this.context.withSeed(session, password, async seed => {
      const keys = this.signingKeys(workspace, seed, prepared.inputs)
      this.context.transactions.sign(prepared.transaction, keys, workspace.network)
      keys.forEach(key => key.fill(0))
    }, prepared.amount + prepared.fee)

    // A prepared payment is signed once
    this.prepared.delete(id)

    const send: StoredSend = {
      id,
      txid: prepared.transaction.hash(),
      txHex: prepared.transaction.hex(),
      inputs: prepared.inputs.map(utxo => `${utxo.txid}:${utxo.vout}`),
      recipient: prepared.recipient,
      amount: prepared.amount,
      fee: prepared.fee,
      status: 'broadcasting',
      createdAt: Date.now(),
      error: null
    }
    workspace.sends.push(send)

    this.takeChange(workspace, prepared.issued)

    if (prepared.note !== '' || prepared.category !== '') {
      this.context.putRecord(workspace, 'txNote', this.context.recordId(workspace, `tx:${send.txid}`),
        { txid: send.txid, note: prepared.note, category: prepared.category, projectId: null })
    }

    // Saved before the broadcast: after a crash the same bytes are sent again, never a new payment
    await this.context.persist(session)
    await this.broadcast(session, send)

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
    const source = this.context.coreSource(session.workspace.network)

    try {
      await source.broadcast(Transaction.fromHex(send.txHex))
      send.status = 'sent'
      send.error = null
    } catch (error) {
      // An error is not a proof of failure: the node may have relayed the payment
      const known = await this.isKnown(session.workspace, send.txid).catch(() => false)
      send.status = known ? 'sent' : 'unknown'
      send.error = known ? null : (error as Error).message
    }

    await this.context.persist(session)
  }

  private async isKnown (workspace: Workspace, txid: string): Promise<boolean> {
    const source = this.context.coreSource(workspace.network)

    return await source.status(txid) != null || await source.rawTransaction(txid) != null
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

  private allProjects (workspace: Workspace): Array<string | null> {
    return [null, ...this.context.recordsOf(workspace, 'project').map(({ id }) => id)]
  }

  private projectName (workspace: Workspace, id: string | null): string {
    return id == null ? 'Treasury reserve' : this.context.record(workspace, 'project', id)?.data.name ?? 'Unknown project'
  }
}
