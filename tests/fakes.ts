import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { base58 } from '@scure/base'
import { Transaction, Output } from 'dash-core-sdk'
import { CoreController } from '../src/main/controllers/CoreController'
import { ExportController } from '../src/main/controllers/ExportController'
import { MetadataController } from '../src/main/controllers/MetadataController'
import { NameController } from '../src/main/controllers/NameController'
import { PlatformController } from '../src/main/controllers/PlatformController'
import { ShareController } from '../src/main/controllers/ShareController'
import { TreasuryController } from '../src/main/controllers/TreasuryController'
import type { AddressInfo, CoreSource, TxStatus } from '../src/main/blockchains/dash/CoreService'
import { IDENTITY_KEYS, PlatformService, type NameState, type DocumentWrite, type PlatformDocument, type PlatformSigner, type PlatformSource, type ShareDocument, type ShareQuery, type ShareWrite } from '../src/main/services/PlatformService'
import { TreasuryContext, type ContextOptions } from '../src/main/TreasuryContext'
import { CONTEST_FEE_CREDITS, isContested, normalizeLabel } from '../src/shared/dpns'
import { DPNS_CONTRACT_ID } from '../src/main/constants'
import type { CoreTx, Utxo } from '../src/shared/types'

/** Published BIP39 test vector, never use it for real funds */
export const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
export const PASSWORD = 'correct horse battery'
export const SHARE_CONTRACT = 'GWSSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec'
export const CONTRACT = '9K8UFDaARiFn61Fn4mdy8LhJdTvqvWBMcESXJgbvLCv'
const FOREIGN = 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U'

/** Blockchain in memory: real transactions, no signature check */
export class FakeChain implements CoreSource {
  height = 1000
  offline = false
  txs: CoreTx[] = []
  raw = new Map<string, Transaction>()
  broadcasts: string[] = []
  /** 'accept' relays, 'lost' relays but the response fails, 'reject' does not relay */
  mode: 'accept' | 'lost' | 'reject' = 'accept'
  requests = 0
  /** The source has not indexed the transaction for the address yet */
  lagging: (txid: string, address: string) => boolean = () => false

  fund (address: string, amount: bigint, confirmed: boolean = true): string {
    const transaction = new Transaction([], [Output.createP2PKH(amount, address)], this.height + this.txs.length)

    return this.add(transaction, [{ address: FOREIGN, amount: amount + 226n, outpoint: `${(this.txs.length + 1).toString(16).padStart(64, '0')}:0` }], confirmed)
  }

  add (transaction: Transaction, inputs: CoreTx['inputs'], confirmed: boolean, type: string = 'CLASSIC'): string {
    const txid = transaction.hash()
    this.raw.set(txid, transaction)
    this.txs.push({
      txid,
      type,
      height: confirmed ? this.height : null,
      time: confirmed ? 1_790_000_000_000 : null,
      instantLocked: true,
      chainLocked: confirmed,
      inputs,
      outputs: transaction.outputs.map((output, index) => ({ address: output.getAddress('testnet') ?? null, amount: output.satoshis, index }))
    })

    return txid
  }

  mine (blocks: number = 1): void {
    this.height += blocks
    this.txs = this.txs.map(tx => tx.height == null ? { ...tx, height: this.height, time: 1_790_000_100_000, chainLocked: true } : tx)
  }

  async tip (): Promise<number> {
    this.check()

    return this.height
  }

  async addressInfos (addresses: string[]): Promise<AddressInfo[]> {
    this.check()

    return addresses.map(address => ({
      address,
      balance: this.unspent().filter(utxo => utxo.address === address).reduce((sum, utxo) => sum + utxo.amount, 0n),
      txCount: this.history(address).filter(tx => tx.height != null).length
    }))
  }

  async utxos (addresses: string[]): Promise<Utxo[]> {
    this.check()

    return this.unspent().filter(utxo => addresses.includes(utxo.address))
  }

  async transactions (address: string): Promise<CoreTx[]> {
    this.check()
    this.requests++

    return this.history(address)
  }

  async status (txid: string): Promise<TxStatus | null> {
    this.check()
    const tx = this.txs.find(tx => tx.txid === txid)

    // Asset locks settle by the chain lock here
    return tx != null ? { height: tx.height, instantLock: null, chainLocked: tx.chainLocked } : null
  }

  async rawTransaction (txid: string): Promise<Transaction | null> {
    this.check()

    return this.raw.get(txid) ?? null
  }

  async broadcast (transaction: Transaction): Promise<void> {
    this.check()
    const txid = transaction.hash()

    if (this.mode === 'reject') {
      throw new Error('rejected by the node')
    }

    this.broadcasts.push(txid)

    if (!this.raw.has(txid)) {
      const inputs = transaction.inputs.map(input => {
        const output = this.raw.get(input.txId)?.outputs[input.vOut]

        return { address: output?.getAddress('testnet') ?? null, amount: output?.satoshis ?? null, outpoint: `${input.txId}:${input.vOut}` }
      })
      this.add(transaction, inputs, false, transaction.type === 8 ? 'ASSET_LOCK' : 'CLASSIC')
    }

    if (this.mode === 'lost') {
      throw new Error('connection reset')
    }
  }

  private check (): void {
    if (this.offline) {
      throw new Error('Core data source is not available')
    }
  }

  private history (address: string): CoreTx[] {
    return this.txs.filter(tx => !this.lagging(tx.txid, address) && [...tx.inputs, ...tx.outputs].some(side => side.address === address))
  }

  private unspent (): Utxo[] {
    const spenders = new Map([...this.raw].flatMap(([txid, tx]) => tx.inputs.map(input => [`${input.txId}:${input.vOut}`, txid])))
    const spent = (id: string, address: string): boolean => {
      const spender = spenders.get(id)

      return spender != null && !this.lagging(spender, address)
    }

    return this.txs.flatMap(tx => tx.outputs
      .filter(output => output.address != null && !spent(`${tx.txid}:${output.index}`, output.address) && !this.lagging(tx.txid, output.address))
      .map(output => ({ txid: tx.txid, vout: output.index, address: output.address as string, amount: output.amount, height: tx.height })))
  }
}

/** Platform in memory with the rules that matter: ownership, nonce, revision and the unique index */
export class FakePlatform implements PlatformSource {
  offline = false
  /** Fails after the write is applied, like a lost response */
  loseResponses = false
  writes = 0
  registrations = 0
  documents: Array<PlatformDocument & { contractId: string, documentType: string }> = []
  shares: ShareDocument[] = []
  shareWrites = 0
  /** Called before a write is checked, e.g. to be faster than the owner */
  beforeShareWrite: ((write: ShareWrite) => void) | null = null
  identities = new Map<string, { hashes: string[], credits: bigint, nonce: bigint }>()
  names = new Map<string, { label: string, ownerId: string }>()
  contests = new Map<string, NonNullable<NameState['contest']>>()
  tombstones = new Set<string>()
  preorders = new Set<string>()
  private readonly nonces = new Map<string, bigint>()
  private readonly service = new PlatformService()

  async findIdentity (publicKeyHash: string): Promise<string | null> {
    this.check()

    return [...this.identities].find(([, identity]) => identity.hashes[0] === publicKeyHash)?.[0] ?? null
  }

  async identityKeys (identityId: string): ReturnType<PlatformSource['identityKeys']> {
    this.check()

    return this.identity(identityId).hashes.map((publicKeyHash, index) => ({
      keyId: index, publicKeyHash, purpose: IDENTITY_KEYS[index].purpose, securityLevel: IDENTITY_KEYS[index].securityLevel, disabled: false
    }))
  }

  async balance (identityId: string): Promise<bigint> {
    this.check()

    return this.identity(identityId).credits
  }

  async checkContract (contractId: string): Promise<void> {
    this.check()

    if (contractId !== CONTRACT) {
      throw new Error('Data Contract not found')
    }
  }

  async treasuries (contractId: string, ownerId: string): Promise<PlatformDocument[]> {
    this.check()

    return this.documents.filter(doc => doc.contractId === contractId && doc.ownerId === ownerId && doc.documentType === 'treasury')
  }

  async records (contractId: string, ownerId: string, treasuryId: string): Promise<PlatformDocument[]> {
    this.check()

    return this.documents.filter(doc => doc.contractId === contractId && doc.ownerId === ownerId && doc.treasuryId === treasuryId && doc.documentType === 'record')
  }

  async contractNonce (identityId: string, contractId: string): Promise<bigint> {
    this.check()

    if (contractId === DPNS_CONTRACT_ID) {
      return this.nonces.get(`${identityId}/dpns`) ?? 0n
    }

    if (contractId === SHARE_CONTRACT) {
      return this.nonces.get(`${identityId}/${contractId}`) ?? 0n
    }

    return this.identity(identityId).nonce
  }

  async writeDocument (contractId: string, ownerId: string, write: DocumentWrite, nonce: bigint, signer: PlatformSigner): Promise<{ documentId: string }> {
    this.check()
    const identity = this.identity(ownerId)

    if (identity.hashes[signer.keyId] !== this.service.publicKeyHash(signer.privateKey, 'testnet')) {
      throw new Error('invalid signature')
    }

    if (nonce !== identity.nonce + 1n) {
      throw new Error('invalid nonce')
    }

    const same = this.documents.find(doc => doc.ownerId === ownerId && doc.documentType === write.documentType && doc.treasuryId === write.treasuryId && doc.recordId === write.recordId)

    if (write.documentId == null) {
      if (same != null) {
        throw new Error('duplicate unique properties')
      }

      this.documents.push({ ...write, documentId: randomBytes(32).toString('hex'), ownerId, contractId })
    } else {
      const target = this.documents.find(doc => doc.documentId === write.documentId)

      if (target == null || target.ownerId !== ownerId) {
        throw new Error('document is not owned by the identity')
      }

      if (write.revision !== target.revision + 1) {
        throw new Error('invalid document revision')
      }

      target.revision = write.revision
      target.payload = write.payload
    }

    identity.nonce = nonce
    identity.credits -= 1_000_000n
    this.writes++

    if (this.loseResponses) {
      throw new Error('response was lost')
    }

    return { documentId: this.documents.find(doc => doc.documentType === write.documentType && doc.ownerId === ownerId && doc.recordId === write.recordId)?.documentId as string }
  }

  async shareDocuments (contractId: string, query: ShareQuery): Promise<ShareDocument[]> {
    this.check()

    if (contractId !== SHARE_CONTRACT) {
      throw new Error('Data Contract not found')
    }

    const equal = (a: Uint8Array | undefined, b: Uint8Array): boolean => a != null && Buffer.from(a).equals(b)

    return structuredClone(this.shares.filter(({ documentType, ownerId, properties }) => 'ownerId' in query
      ? documentType === query.documentType && ownerId === query.ownerId
      : 'lookupId' in query ? equal(properties.lookupId, query.lookupId) : equal(properties.publicId, query.publicId)))
  }

  async writeShare (contractId: string, ownerId: string, write: ShareWrite, nonce: bigint, signer: PlatformSigner): Promise<{ documentId: string }> {
    this.beforeShareWrite?.(write)
    this.authorize(ownerId, nonce, signer, contractId)
    const { documentType, properties, documentId, revision } = write
    const text = (field: string, source: Record<string, Uint8Array>): string => Buffer.from(source[field]).toString('hex')
    const [unique, second] = documentType === 'privateAccess' ? ['lookupId', 'lookupId'] : ['publicId', 'treasuryId']

    if (this.shares.some(other => other.documentType === documentType && other.documentId !== documentId &&
      (text(unique, other.properties) === text(unique, properties) || (other.ownerId === ownerId && text(second, other.properties) === text(second, properties))))) {
      throw new Error('duplicate unique properties')
    }

    const target = this.shares.find(document => document.documentId === documentId)

    if (documentId != null && (target?.ownerId !== ownerId || revision !== target.revision + 1)) {
      throw new Error('document is not owned by the identity or has another revision')
    }

    const saved: ShareDocument = structuredClone({ documentType, properties, ownerId, revision, documentId: documentId ?? randomBytes(32).toString('hex') })
    this.shares = [...this.shares.filter(document => document !== target), saved]
    this.identity(ownerId).credits -= 1_000_000n
    this.shareWrites++
    this.lose()

    return { documentId: saved.documentId }
  }

  async registerIdentity (keys: Uint8Array[]): Promise<string> {
    this.check()
    this.registrations++
    const id = base58.encode(randomBytes(32))
    this.identities.set(id, { hashes: keys.map(key => this.service.publicKeyHash(key, 'testnet')), credits: 15_000_000_000n, nonce: 0n })

    return id
  }

  async topUpIdentity (identityId: string): Promise<void> {
    this.identity(identityId).credits += 5_000_000_000n
  }

  async registerContract (): Promise<string> {
    return CONTRACT
  }

  async coreChainLockedHeight (): Promise<number> {
    return 1_000_000
  }

  async nameState (label: string): Promise<NameState> {
    this.check()
    const name = normalizeLabel(label)

    return { ownerId: this.names.get(name)?.ownerId ?? null, tombstoned: this.tombstones.has(name), contest: this.contests.get(name) ?? null }
  }

  async namesOf (identityId: string): Promise<string[]> {
    this.check()

    return [...this.names.values()].filter(({ ownerId }) => ownerId === identityId).map(({ label }) => label)
  }

  async hasPreorder (label: string, ownerId: string): Promise<boolean> {
    return this.preorders.has(`${ownerId}/${normalizeLabel(label)}`)
  }

  async createPreorder (label: string, ownerId: string, nonce: bigint, signer: PlatformSigner): Promise<void> {
    this.authorize(ownerId, nonce, signer, 'dpns')

    if (await this.hasPreorder(label, ownerId)) {
      throw new Error('duplicate unique properties')
    }

    this.preorders.add(`${ownerId}/${normalizeLabel(label)}`)
    this.lose()
  }

  async createName (label: string, ownerId: string, nonce: bigint, signer: PlatformSigner): Promise<void> {
    this.authorize(ownerId, nonce, signer, 'dpns')
    const name = normalizeLabel(label)

    if (!await this.hasPreorder(label, ownerId) || this.names.has(name)) {
      throw new Error('name is not available')
    }

    if (isContested(label)) {
      const contest = this.contests.get(name) ?? { contenders: [], lockVotes: 0, finished: null, winnerId: null }
      contest.contenders.push({ identityId: ownerId, votes: 0 })
      this.contests.set(name, contest)
      this.identity(ownerId).credits -= CONTEST_FEE_CREDITS
    } else {
      this.names.set(name, { label, ownerId })
    }

    this.lose()
  }

  private lose (): void {
    if (this.loseResponses) {
      throw new Error('response was lost')
    }
  }

  private authorize (ownerId: string, nonce: bigint, signer: PlatformSigner, contract: string): void {
    this.check()
    const key = `${ownerId}/${contract}`

    if (this.identity(ownerId).hashes[signer.keyId] !== this.service.publicKeyHash(signer.privateKey, 'testnet') || nonce !== (this.nonces.get(key) ?? 0n) + 1n) {
      throw new Error('invalid signature or nonce')
    }

    this.nonces.set(key, nonce)
  }

  private identity (id: string): { hashes: string[], credits: bigint, nonce: bigint } {
    const identity = this.identities.get(id)

    if (identity == null) {
      throw new Error('identity not found')
    }

    return identity
  }

  private check (): void {
    if (this.offline) {
      throw new Error('Platform is not available')
    }
  }
}

export function createApp (chain: FakeChain, platformSource: FakePlatform, options: Partial<ContextOptions> = {}) {
  const context = new TreasuryContext({
    // Tests ask no real service
    priceSource: async () => { throw new Error('offline') },
    root: mkdtempSync(join(tmpdir(), 'patternity-treasury-test-')),
    kdfCost: 2 ** 10,
    coreSource: () => chain,
    platformSource: () => platformSource,
    contractRegistry: { mainnet: null, testnet: CONTRACT },
    shareContracts: { mainnet: null, testnet: SHARE_CONTRACT },
    donations: { mainnet: null, testnet: null },
    ...options
  })
  const core = new CoreController(context)
  const platform = new PlatformController(context, core, { timeout: 200, poll: 5 })

  return {
    context,
    core,
    treasury: new TreasuryController(context),
    metadata: new MetadataController(context),
    platform,
    names: new NameController(context, platform),
    share: new ShareController(context, platform),
    exports: new ExportController(context),
    get workspace () { return context.requireSession().workspace },
    get view () { return context.view(context.requireSession()) }
  }
}

export type App = ReturnType<typeof createApp>

export async function restore (app: App, mnemonic: string = MNEMONIC, passphrase: string = ''): Promise<void> {
  await app.treasury.restore({ network: 'testnet', mnemonic, passphrase, password: PASSWORD, descriptor: null })
}

/** Restored wallet without anything on Platform, ready for work */
export async function freshApp (chain = new FakeChain(), platform = new FakePlatform()) {
  const app = createApp(chain, platform)
  await restore(app)
  await app.platform.discover(PASSWORD)
  await app.platform.startEmpty('Test Treasury')
  await app.core.refresh()

  return { app, chain, platform }
}

export async function fundReserve (app: App, chain: FakeChain, amount: bigint = 100_000_000n): Promise<void> {
  chain.fund(app.context.derive(app.workspace, 0, 0, 0), amount)
  await app.core.refresh()
}

export async function registeredApp () {
  const setup = await freshApp()
  await fundReserve(setup.app, setup.chain)
  const registering = setup.app.platform.register({ password: PASSWORD, amount: 10_000_000n, source: { projectIds: [null], addressIds: [] } })
  const timer = setInterval(() => setup.chain.mine(), 10)
  await registering.finally(() => clearInterval(timer))
  await setup.app.platform.unlock(PASSWORD)
  await setup.app.core.refresh()

  return setup
}
