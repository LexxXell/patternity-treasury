import { randomUUID } from 'node:crypto'
import type { CoinSource } from '../../shared/api'
import type { IdentityCandidate } from '../../shared/types'
import { LOCK_POLL_MS, LOCK_TIMEOUT_MS, MAX_COVER_PASSES, MIN_LOCK } from '../constants'
import { mapLimit } from '../blockchains/dash/CoreService'
import { outpoint } from '../services/LedgerService'
import { isOwnerKind } from '../services/MetadataCipher'
import { IDENTITY_KEYS, type PlatformDocument } from '../services/PlatformService'
import type { RemoteRecord } from '../services/SyncService'
import type { StoredAssetLock, StoredProof, Workspace } from '../services/WorkspaceStore'
import type { Session, TreasuryContext } from '../TreasuryContext'
import type { CoreController } from './CoreController'

/** Identity, credits and the synchronization of metadata */
export class PlatformController {
  constructor (
    private readonly context: TreasuryContext,
    private readonly core: CoreController,
    private readonly lockTiming: { timeout: number, poll: number } = { timeout: LOCK_TIMEOUT_MS, poll: LOCK_POLL_MS }
  ) {}

  /**
   * Finds the identities of the seed and their treasuries. Any failed request
   * fails the whole discovery: silence must not be read as "there is nothing".
   */
  discover = async (password: string): Promise<IdentityCandidate[]> => {
    const session = this.context.requireSession()
    const { workspace } = session
    const { network } = workspace
    const source = this.context.platformSource(network)

    try {
      const identities = await this.scanIdentities(session, password)
      const candidates = await Promise.all(identities.map(async ({ id, index }): Promise<IdentityCandidate> => ({
        identityId: id,
        index,
        hasTreasury: workspace.contractId != null && (await source.treasuries(workspace.contractId, id)).some(document => document.treasuryId === workspace.treasuryId)
      })))
      const withTreasury = candidates.filter(candidate => candidate.hasTreasury)

      if (withTreasury.length > 1) {
        workspace.recovery = { complete: false, message: 'Several identities hold a treasury of this wallet, select one' }
      } else if (withTreasury.length === 1) {
        workspace.identity = { id: withTreasury[0].identityId, index: withTreasury[0].index }
        await this.pull()
        await this.prepareAccounts(session, password)
        workspace.recovery = { complete: true, message: null }
        await this.findProjectIdentities(session, password)
      } else if (workspace.contractId == null && candidates.length > 0 && !workspace.recovery.complete) {
        workspace.recovery = { complete: false, message: 'An identity exists, but the Data Contract is not known. Enter its id or load the recovery descriptor' }
      } else if (!workspace.recovery.complete) {
        workspace.recovery = { complete: false, message: 'No treasury was found on Platform. Import a backup, or confirm that you want to start with empty metadata' }
      }

      return candidates
    } catch (error) {
      if (!workspace.recovery.complete) {
        workspace.recovery = { complete: false, message: `Platform discovery failed: ${(error as Error).message}` }
      }

      throw error
    } finally {
      await this.context.persist(session)
    }
  }

  /** Explicit decision of the user that nothing has to be recovered */
  startEmpty = async (name: string): Promise<void> => {
    const session = this.context.requireSession()
    const { workspace } = session

    if (workspace.recovery.complete) {
      throw new Error('The treasury is already recovered')
    }

    workspace.recovery = { complete: true, message: null }
    this.context.putRecord(workspace, 'treasury', workspace.treasuryId, { name, description: '', website: '', derivationScheme: 1, ndkConfigVersion: 1, createdAt: Date.now() })
    await this.context.persist(session)
  }

  selectIdentity = async (identityId: string, password: string): Promise<void> => {
    const session = this.context.requireSession()
    const { workspace } = session
    const identity = (await this.scanIdentities(session, password)).find(({ id }) => id === identityId)

    if (identity == null) {
      throw new Error('The identity does not belong to this recovery phrase')
    }

    if (this.isPublished(workspace) && workspace.identity?.id !== identityId) {
      throw new Error('The treasury is already published by another identity')
    }

    this.context.lockPlatform()
    workspace.identity = identity

    if (workspace.contractId != null) {
      const hasTreasury = (await this.context.platformSource(workspace.network).treasuries(workspace.contractId, identityId))
        .some(document => document.treasuryId === workspace.treasuryId)
      await this.pull()

      await this.prepareAccounts(session, password)

      if (hasTreasury) {
        workspace.recovery = { complete: true, message: null }
      }
    }

    await this.context.persist(session)
  }

  setContract = async (contractId: string): Promise<void> => {
    const session = this.context.requireSession()
    const { workspace } = session

    if (this.isPublished(workspace) && workspace.contractId !== contractId) {
      throw new Error('The treasury is already published in another Data Contract')
    }

    await this.context.platformSource(workspace.network).checkContract(contractId)
    workspace.contractId = contractId
    await this.context.persist(session)
  }

  /** Loads the key that signs documents. Payment keys stay encrypted */
  unlock = async (password: string): Promise<void> => {
    const session = this.context.requireSession()
    const { workspace } = session
    const { identity, network } = workspace
    const { generation } = this.context

    await this.context.withSeed(session, password, async seed => {
      this.context.ensureOwnerKeys(workspace, seed)

      if (identity != null) {
        const signer = await this.context.platform.findSigner(this.context.platformSource(network), identity.id,
          keyIndex => this.context.dash.keys.identityKey(seed, network, identity.index, keyIndex), network)

        if (this.context.session !== session || this.context.generation !== generation) {
          signer.privateKey.fill(0)
          throw new Error('The treasury was locked in the meantime, enter the password again')
        }

        session.signer = signer
      }
    })
    await this.context.persist(session)

    await this.findProjectIdentities(session, password)

    if (identity == null) {
      throw new Error('There is no identity to unlock yet, create or find one in Settings, Dash Platform')
    }
  }

  /** Public keys for the projects that came from Platform, their money would be missing without them */
  private async prepareAccounts (session: Session, password: string): Promise<void> {
    if (this.context.needsAccounts(session.workspace)) {
      await this.context.withSeed(session, password, async () => {})
    }
  }

  /** Balances of every account in use. Needs the password only when more public keys have to be derived */
  coverAccounts = async (password: string): Promise<void> => {
    const session = this.context.requireSession()

    // What is still missing after that stays a warning of the balance, the next attempt goes on from there
    for (let pass = 0; pass < MAX_COVER_PASSES && this.context.session === session; pass++) {
      await this.prepareAccounts(session, password)
      await this.core.refresh()

      if (!this.context.needsAccounts(session.workspace)) {
        return
      }
    }
  }

  /**
   * Looks for the identities that own the names of the projects. The identity
   * index is the account of the project, so the phrase and the project are enough.
   */
  async findProjectIdentities (session: Session, password: string, projectIds?: string[]): Promise<void> {
    const { workspace } = session
    const { network } = workspace
    const source = this.context.platformSource(network)
    const wanted = this.context.recordsOf(workspace, 'project').filter(({ id, data }) =>
      workspace.projectIdentities[id] == null && data.accountIndex !== workspace.identity?.index && (projectIds?.includes(id) ?? true))

    if (wanted.length === 0) {
      return
    }

    const hashes = await this.context.withSeed(session, password, async seed => wanted.map(({ data }) =>
      this.context.platform.publicKeyHash(this.context.dash.keys.identityKey(seed, network, data.accountIndex, 0), network)))

    await mapLimit(wanted, 4, async ({ id }) => {
      const identityId = await source.findIdentity(hashes[wanted.findIndex(project => project.id === id)])

      if (identityId != null) {
        const [names, credits] = await Promise.all([source.namesOf(identityId), source.balance(identityId)])
        workspace.projectIdentities[id] = { identityId, names, credits, requests: [], checkedAt: Date.now() }
      }
    })
    await this.context.persist(session)
  }

  /** Creates the identity from Core funds. Runs a fresh discovery first */
  register = async (input: { password: string, amount: bigint, source: CoinSource }): Promise<string> => await this.context.exclusive('spend', async generation => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    this.assertLockable(workspace, input.amount)

    if (workspace.identity != null) {
      throw new Error('The treasury already has an identity')
    }

    const existing = await this.scanIdentities(session, input.password)

    if (existing.length > 0) {
      throw new Error(`This recovery phrase already has the identity ${existing[0].id}, select it instead of creating a new one`)
    }

    this.context.assertUnlocked(session, generation)
    const lock = await this.createLock(session, input, 'register', 0, null)

    return await this.runLock(session, lock, input.password)
  })

  topUp = async (input: { password: string, amount: bigint, source: CoinSource }): Promise<string> => await this.context.exclusive('spend', async generation => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    this.assertLockable(workspace, input.amount)

    if (workspace.identity == null) {
      throw new Error('Create or select an identity first')
    }

    this.context.assertUnlocked(session, generation)
    const lock = await this.createLock(session, input, 'topUp', workspace.assetLocks.filter(({ kind }) => kind === 'topUp').length, workspace.identity.id)

    return await this.runLock(session, lock, input.password)
  })

  /** Continues an interrupted registration or top up with the same Core transaction */
  resumeLock = async (id: string, password: string): Promise<string> => await this.context.exclusive('spend', async () => {
    const session = this.context.requireSession()
    const lock = session.workspace.assetLocks.find(lock => lock.id === id)

    if (lock == null || lock.status === 'done' || lock.status === 'discarded') {
      throw new Error('There is nothing to continue')
    }

    return await this.runLock(session, lock, password)
  })

  /** Releases the coins of a funding that will not happen. The record stays: if it happens after all, it can be continued */
  discardLock = async (id: string): Promise<void> => await this.context.exclusive('spend', async () => {
    const session = this.context.requireSession()
    const { workspace } = session
    const lock = workspace.assetLocks.find(lock => lock.id === id)

    // The answer of the source may be old by now
    if (lock?.status === 'broadcast') {
      await this.core.refresh()
    }

    // After it was sent only a proof releases the coins: a block with another transaction that took them
    if (lock == null || !(lock.status === 'signed' || (lock.status === 'broadcast' && this.context.replaced(workspace).has(lock.txid)))) {
      throw new Error('Only a funding that was not sent, or that can not happen any more, can be discarded')
    }

    if (await this.context.dash.isKnown(workspace.network, lock.txid)) {
      throw new Error('The network already has this transaction, continue the operation instead')
    }

    lock.status = 'discarded'
    lock.error = null
    await this.context.persist(session)
  })

  registerContract = async (): Promise<string> => {
    const session = this.context.requireRecovered()
    const { workspace } = session

    if (workspace.contractId != null) {
      throw new Error('A Data Contract is already set')
    }

    const { identityId, signer } = this.requireSigner(session)
    const contractId = await this.context.platformSource(workspace.network).registerContract(identityId, signer)
    workspace.contractId = contractId
    await this.context.persist(session)

    return contractId
  }

  /** Reads documents of the treasury. Free of charge, needs no signing key */
  pull = async (): Promise<string> => await this.context.exclusive('sync', async () => await this.pullOnly(this.context.requireSession()))

  /**
   * Publishes pending changes, one transition per record as the protocol
   * demands. Always starts with a pull, so a change whose confirmation was lost
   * is recognized instead of being published twice.
   */
  synchronize = async (): Promise<string> => await this.context.exclusive('sync', async () => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    const { identityId, signer } = this.requireSigner(session)

    if (workspace.contractId == null) {
      throw new Error('The Data Contract is not set')
    }

    const { contractId, network } = workspace
    const source = this.context.platformSource(network)
    let published = 0

    try {
      await this.pullOnly(session)
      const pending = this.context.sync.pending(workspace.records)
      const queue = this.context.sync.ready(pending, workspace.records)
      const waiting = pending.filter(record => record.conflict == null && !queue.includes(record))
      const orphans = waiting.filter(record => this.context.sync.lacksParent(record, workspace.records)).length
      let nonce = await source.contractNonce(identityId, contractId)

      for (const record of queue) {
        const payloadContext = this.context.payloadContext(workspace, record.id)
        const { data } = record
        const revision = (record.revision ?? 0) + 1
        const { documentId } = await source.writeDocument(contractId, identityId, {
          documentType: payloadContext.documentType,
          treasuryId: workspace.treasuryId,
          recordId: record.id,
          payload: this.context.cipher.encrypt(this.recordKey(workspace, isOwnerKind(record.kind)), payloadContext, record.kind, data),
          documentId: record.documentId,
          revision
        }, ++nonce, signer)

        const current = workspace.records.find(({ id }) => id === record.id)

        if (current != null) {
          current.documentId = documentId
          current.revision = revision
          // Edited during the transition: the newer text waits for the next synchronization
          current.dirty = current.data !== data
        }

        published++
        await this.context.persist(session)
      }

      workspace.platform.lastSync = Date.now()
      workspace.platform.lastError = null
      workspace.platform.lastResult = `Published ${published} change(s)` + (waiting.length > orphans ? `, ${waiting.length - orphans} wait for a conflict to be resolved` : '') +
        (orphans > 0 ? `, ${orphans} wait for a project or an address that was not loaded` : '')
    } catch (error) {
      workspace.platform.lastError = `${published} change(s) published, then: ${(error as Error).message}`
      throw error
    } finally {
      workspace.platform.credits = await source.balance(identityId).catch(() => workspace.platform.credits)
      await this.context.persist(session)
    }

    return workspace.platform.lastResult
  })

  private async pullOnly (session: Session): Promise<string> {
    const { workspace } = session
    const { identity, contractId, network } = workspace

    if (identity == null || contractId == null) {
      return 'Platform is not set up'
    }

    const source = this.context.platformSource(network)

    try {
      const [treasuries, records, credits] = await Promise.all([
        source.treasuries(contractId, identity.id),
        source.records(contractId, identity.id, workspace.treasuryId),
        source.balance(identity.id)
      ])
      const { remote, failed } = this.decrypt(workspace, [...treasuries.filter(({ treasuryId }) => treasuryId === workspace.treasuryId), ...records])
      const merged = this.context.sync.merge(workspace.records, remote, Date.now())

      workspace.records = merged.records
      workspace.platform.credits = credits
      workspace.platform.lastPull = Date.now()
      workspace.platform.lastError = null
      // Forgotten only when it was read: an answer without the document proves nothing
      const known = new Set(remote.map(({ id }) => id))
      const unread = new Set([...workspace.platform.unread?.ids ?? [], ...failed.map(({ id }) => id)].filter(id => !known.has(id)))
      workspace.platform.unread = unread.size > 0 ? { ids: [...unread], message: failed[0]?.message ?? workspace.platform.unread?.message ?? '' } : null
      workspace.platform.lastResult = `Loaded ${remote.length} record(s): ${merged.added} new, ${merged.updated} changed, ${merged.conflicts} in conflict` +
        (merged.missing > 0 ? `, ${merged.missing} not returned by Platform` : '')

      return workspace.platform.lastResult
    } catch (error) {
      workspace.platform.lastError = (error as Error).message
      throw error
    } finally {
      await this.context.persist(session)
    }
  }

  private recordKey ({ metadataKey, contactKey }: Workspace, isOwner: boolean): Uint8Array {
    if (isOwner && contactKey == null) {
      throw new Error('Unlock publishing with the password first, the contacts have a key of their own')
    }

    return Uint8Array.from(Buffer.from(isOwner ? contactKey as string : metadataKey, 'hex'))
  }

  private decrypt (workspace: Workspace, documents: PlatformDocument[]): { remote: RemoteRecord[], failed: Array<{ id: string, message: string }> } {
    const remote: RemoteRecord[] = []
    const failed: Array<{ id: string, message: string }> = []

    for (const { recordId, documentId, revision, payload } of documents) {
      const isOwner = this.context.cipher.isOwnerPayload(payload)

      // Not an error: a link has no key for it, an older installation gets one with the next password
      if (isOwner && workspace.contactKey == null) {
        continue
      }

      try {
        const { kind, data } = this.context.cipher.decrypt(this.recordKey(workspace, isOwner), this.context.payloadContext(workspace, recordId), payload)

        // The registry must describe addresses of this very wallet
        if (kind === 'address') {
          const { accountIndex, branch, index, address } = data as { accountIndex: number, branch: 0 | 1, index: number, address: string }

          if (workspace.xpubs[accountIndex] != null && this.context.derive(workspace, accountIndex, branch, index) !== address) {
            throw new Error('Address record does not belong to this wallet')
          }
        }

        remote.push({ id: recordId, kind, data, documentId, revision })
      } catch (error) {
        failed.push({ id: recordId, message: (error as Error).message })
      }
    }

    return { remote, failed }
  }

  private async scanIdentities (session: Session, password: string): Promise<Array<{ id: string, index: number }>> {
    const { network } = session.workspace

    return await this.context.withSeed(session, password, async seed =>
      await this.context.platform.discoverIdentities(this.context.platformSource(network), index =>
        this.context.platform.publicKeyHash(this.context.dash.keys.identityKey(seed, network, index, 0), network)))
  }

  async createLock (session: Session, input: { password: string, amount: bigint, source: CoinSource }, kind: StoredAssetLock['kind'], index: number, identityId: string | null, projectId: string | null = null): Promise<StoredAssetLock> {
    const { workspace } = session
    const { network } = workspace
    const fundingPath = this.context.dash.keys.fundingPath(network, kind === 'register' ? 1 : 2, index)

    let spent = 0n

    const lock = await this.context.withSeed(session, input.password, async (seed): Promise<StoredAssetLock> => {
      const { PrivateKeyWASM } = await import('pshenmic-dpp')
      const publicKey = PrivateKeyWASM.fromBytes(this.context.dash.keys.privateKey(seed, network, fundingPath), network).getPublicKey().bytes()
      const creditAddress = this.context.dash.keys.publicKeyAddress(publicKey, network)
      const built = this.core.build(workspace, input.source, (coins, changeFor) => this.context.dash.draftAssetLock(creditAddress, input.amount, coins, changeFor))

      const { generation } = this.context
      await this.context.dash.verifyInputs(network, built.inputs)
      this.context.assertUnlocked(session, generation)
      this.context.chargePin(session, input.password, built.fee)
      spent = input.amount + built.fee
      const signed = this.core.sign(workspace, seed, built)

      this.core.takeChange(workspace, built.issued)

      return {
        id: randomUUID(),
        kind,
        identityIndex: index,
        fundingPath,
        identityId,
        projectId,
        amount: input.amount,
        txid: signed.txid,
        txHex: signed.hex,
        entry: signed.entry,
        inputs: built.inputs.map(outpoint),
        status: 'signed',
        proof: null,
        error: null,
        createdAt: Date.now()
      }
    }, input.amount)

    // On the disk before the broadcast, otherwise a crash would lose the locked coins
    const { quick } = session
    workspace.assetLocks.push(lock)

    try {
      await this.context.persist(session)
    } catch (error) {
      workspace.assetLocks = workspace.assetLocks.filter(other => other !== lock)
      this.context.refundPin(quick, input.password, spent)
      throw error
    }

    return lock
  }

  async runLock (session: Session, lock: StoredAssetLock, password: string): Promise<string> {
    const { workspace } = session
    const { network } = workspace
    const platform = this.context.platformSource(network)
    // A rejected instant lock is replaced by a chain lock on the next attempt
    const chainOnly = lock.proof?.type === 'instantLock' && lock.error != null

    try {
      // A node may have dropped it since: the same bytes are sent again, never a new transaction
      if (lock.status === 'signed' || (lock.status === 'broadcast' && lock.proof == null && !await this.context.dash.isKnown(network, lock.txid))) {
        await this.broadcastLock(workspace, lock)
        lock.status = 'broadcast'
        lock.broadcastAt = Date.now()
        await this.context.persist(session)
      }

      if (lock.proof == null || chainOnly) {
        lock.proof = await this.waitForProof(workspace, lock, chainOnly)
        lock.status = 'proved'
        await this.context.persist(session)
      }

      const { proof } = lock
      const identityId = await this.context.withSeed(session, password, async seed => {
        const fundingKey = this.context.dash.keys.privateKey(seed, network, lock.fundingPath)

        if (lock.kind === 'topUp' && lock.identityId != null) {
          try {
            await platform.topUpIdentity(lock.identityId, fundingKey, proof, lock.txid)
          } catch (error) {
            // The earlier attempt succeeded, only its response was lost
            if (!/already completely used|already consumed/i.test((error as Error).message)) {
              throw error
            }
          }

          return lock.identityId
        }

        const keys = IDENTITY_KEYS.map(({ id }) => this.context.dash.keys.identityKey(seed, network, lock.identityIndex, id))
        // An earlier attempt may have succeeded without a response
        const registered = await platform.findIdentity(this.context.platform.publicKeyHash(keys[0], network))

        return registered ?? await platform.registerIdentity(keys, fundingKey, proof, lock.txid)
      })

      lock.status = 'done'
      lock.error = null
      lock.identityId = identityId

      if (lock.projectId != null) {
        const known = workspace.projectIdentities[lock.projectId]
        workspace.projectIdentities[lock.projectId] = known ?? { identityId, names: [], credits: null, requests: [], checkedAt: null }

        return identityId
      }

      if (lock.kind === 'register') {
        workspace.identity = { id: identityId, index: lock.identityIndex }
      }

      workspace.platform.credits = await platform.balance(identityId).catch(() => workspace.platform.credits)

      return identityId
    } catch (error) {
      lock.error = (error as Error).message
      throw error
    } finally {
      await this.context.persist(session)
    }
  }

  private async broadcastLock (workspace: Workspace, lock: StoredAssetLock): Promise<void> {
    try {
      await this.context.dash.broadcast(workspace.network, lock.txHex)
    } catch (error) {
      if (!await this.context.dash.isKnown(workspace.network, lock.txid)) {
        throw error
      }
    }
  }

  private async waitForProof (workspace: Workspace, lock: StoredAssetLock, chainOnly: boolean): Promise<StoredProof> {
    const source = this.context.dash.source(workspace.network)
    const deadline = Date.now() + this.lockTiming.timeout

    while (Date.now() < deadline) {
      const status = await source.status(lock.txid).catch(() => null)

      if (!chainOnly && status?.instantLock != null && this.context.dash.core.parseInstantLock(status.instantLock, lock.txid) != null) {
        return { type: 'instantLock', instantLock: status.instantLock, transaction: lock.txHex }
      }

      if (status?.chainLocked === true && status.height != null) {
        const height = await this.context.platformSource(workspace.network).coreChainLockedHeight().catch(() => 0)

        if (height >= status.height) {
          return { type: 'chainLock', coreChainLockedHeight: height }
        }
      }

      await new Promise(resolve => setTimeout(resolve, this.lockTiming.poll))
    }

    throw new Error('The network did not lock the funding transaction in time. The funds are safe, continue the operation later')
  }

  assertLockable (workspace: Workspace, amount: bigint): void {
    if (amount < MIN_LOCK) {
      throw new Error('At least 0.01 DASH is required')
    }

    if (workspace.assetLocks.some(({ status }) => status !== 'done' && status !== 'discarded')) {
      throw new Error('A previous funding is not finished, continue it first')
    }
  }

  private requireSigner (session: Session): { identityId: string, signer: NonNullable<Session['signer']> } {
    if (session.workspace.identity == null) {
      throw new Error('Create or select an identity first')
    }

    if (session.signer == null) {
      throw new Error('Unlock Platform signing with the master password first')
    }

    return { identityId: session.workspace.identity.id, signer: session.signer }
  }

  private isPublished (workspace: Workspace): boolean {
    return workspace.records.some(({ documentId }) => documentId != null)
  }
}
