import { createHash } from 'node:crypto'
import { DashPlatformSDK } from 'dash-platform-sdk'
import createDocument from 'dash-platform-sdk/src/documents/create.js'
import createDocumentTransition from 'dash-platform-sdk/src/documents/createStateTransition.js'
import { type IdentityWASM, PrivateKeyWASM, IdentifierWASM, DataContractWASM, DocumentWASM, StateTransitionWASM, PrefundedVotingBalanceWASM } from 'pshenmic-dpp'
import stringToIndexValueBytes from 'dash-platform-sdk/src/utils/stringToIndexValueBytes.js'
import { CONTEST_FEE_CREDITS, isContested, normalizeLabel } from '../../shared/dpns'
import shareSchema from '../../shared/shareContract.json'
import treasurySchema from '../../shared/treasuryContract.json'
import type { Network } from '../../shared/types'
import { DPNS_CONTRACT_ID, IDENTITY_GAP, IDENTITY_SCAN_LIMIT } from '../constants'
import type { StoredProof } from './WorkspaceStore'

export type DocumentType = 'treasury' | 'record'
export type ContractKind = 'treasury' | 'share'

const SCHEMAS: Record<ContractKind, object> = { treasury: treasurySchema, share: shareSchema }

export interface PlatformDocument {
  documentId: string
  ownerId: string
  revision: number
  treasuryId: string
  /** Equal to the treasury id for the treasury document */
  recordId: string
  payload: Uint8Array
}

export interface DocumentWrite {
  documentType: DocumentType
  treasuryId: string
  recordId: string
  payload: Uint8Array
  /** null creates a document */
  documentId: string | null
  revision: number
}

export type ShareDocumentType = 'privateAccess' | 'publicAccess'

/** Properties are byte arrays, an optional one is absent */
export interface ShareDocument {
  documentType: ShareDocumentType
  documentId: string
  ownerId: string
  revision: number
  properties: Record<string, Uint8Array>
}

export interface ShareWrite {
  documentType: ShareDocumentType
  properties: Record<string, Uint8Array>
  /** null creates a document */
  documentId: string | null
  revision: number
}

/** At most one document by an id, all of them by their owner */
export type ShareQuery = { lookupId: Uint8Array } | { publicId: Uint8Array } | { ownerId: string, documentType: ShareDocumentType }

export interface PlatformSigner {
  keyId: number
  privateKey: Uint8Array
}

export interface PlatformSource {
  findIdentity: (publicKeyHash: string) => Promise<string | null>
  identityKeys: (identityId: string) => Promise<Array<{ keyId: number, publicKeyHash: string, purpose: string, securityLevel: string, disabled: boolean }>>
  balance: (identityId: string) => Promise<bigint>
  /** Throws when the contract does not exist or has another schema */
  checkContract: (contractId: string, kind?: ContractKind) => Promise<void>
  treasuries: (contractId: string, ownerId: string) => Promise<PlatformDocument[]>
  records: (contractId: string, ownerId: string, treasuryId: string) => Promise<PlatformDocument[]>
  contractNonce: (identityId: string, contractId: string) => Promise<bigint>
  writeDocument: (contractId: string, ownerId: string, write: DocumentWrite, nonce: bigint, signer: PlatformSigner) => Promise<{ documentId: string }>
  shareDocuments: (contractId: string, query: ShareQuery) => Promise<ShareDocument[]>
  writeShare: (contractId: string, ownerId: string, write: ShareWrite, nonce: bigint, signer: PlatformSigner) => Promise<{ documentId: string }>
  registerIdentity: (keys: Uint8Array[], fundingKey: Uint8Array, proof: StoredProof, txid: string) => Promise<string>
  topUpIdentity: (identityId: string, fundingKey: Uint8Array, proof: StoredProof, txid: string) => Promise<void>
  registerContract: (ownerId: string, signer: PlatformSigner, kind?: ContractKind) => Promise<string>
  coreChainLockedHeight: () => Promise<number>
  nameState: (label: string) => Promise<NameState>
  /** Labels as they were typed at the registration */
  namesOf: (identityId: string) => Promise<string[]>
  hasPreorder: (label: string, ownerId: string) => Promise<boolean>
  createPreorder: (label: string, ownerId: string, nonce: bigint, signer: PlatformSigner) => Promise<void>
  createName: (label: string, ownerId: string, nonce: bigint, signer: PlatformSigner) => Promise<void>
}

export interface NameState {
  ownerId: string | null
  tombstoned: boolean
  /** null when nobody has ever asked for this contested name */
  contest: {
    contenders: Array<{ identityId: string, votes: number }>
    lockVotes: number
    finished: 'WonByIdentity' | 'Locked' | 'NoWinner' | null
    winnerId: string | null
  } | null
}

/** Same set as in the Dash Desktop Wallet, so it can use the identity as well */
export const IDENTITY_KEYS = [
  { id: 0, purpose: 'AUTHENTICATION', securityLevel: 'MASTER' },
  { id: 1, purpose: 'AUTHENTICATION', securityLevel: 'CRITICAL' },
  { id: 2, purpose: 'AUTHENTICATION', securityLevel: 'HIGH' },
  { id: 3, purpose: 'ENCRYPTION', securityLevel: 'MEDIUM' },
  { id: 4, purpose: 'DECRYPTION', securityLevel: 'MEDIUM' },
  { id: 5, purpose: 'TRANSFER', securityLevel: 'CRITICAL' }
] as const

const KEY_TYPE = 'ECDSA_SECP256K1'
const QUERY_LIMIT = 100
const CONTESTED_INDEX = 'parentNameAndLabel'
// ContestedStateResultType.VOTE_TALLY
const VOTE_TALLY = 1

/** Identity of the schema, independent from the order of JSON properties */
export function canonical (value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`
  }

  if (value != null && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
  }

  return JSON.stringify(typeof value === 'bigint' ? Number(value) : value)
}

const hexToBytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'))
const isNotFound = (error: unknown): boolean => error instanceof Error && /^Identity with (non unique )?public key hash [0-9a-f]{40} not found$/.test(error.message)

export class SdkPlatformSource implements PlatformSource {
  private readonly sdk: DashPlatformSDK
  private readonly contracts = new Map<string, DataContractWASM>()

  constructor (private readonly network: Network) {
    this.sdk = new DashPlatformSDK({ network })
  }

  // Only a proven absence is an absence. An unreachable node must never look
  // like a free identity index
  async findIdentity (publicKeyHash: string): Promise<string | null> {
    const lookups = [
      async () => await this.sdk.identities.getIdentityByPublicKeyHash(publicKeyHash),
      async () => await this.sdk.identities.getIdentityByNonUniquePublicKeyHash(publicKeyHash)
    ]

    for (const lookup of lookups) {
      try {
        const identity = await lookup() as IdentityWASM

        return identity.id.base58()
      } catch (error) {
        if (!isNotFound(error)) {
          throw error
        }
      }
    }

    return null
  }

  async identityKeys (identityId: string): ReturnType<PlatformSource['identityKeys']> {
    const keys = await this.sdk.identities.getIdentityPublicKeys(identityId)

    return keys.map(key => ({
      keyId: key.keyId,
      publicKeyHash: key.getPublicKeyHash(),
      purpose: String(key.purpose),
      securityLevel: String(key.securityLevel),
      disabled: key.disabledAt != null
    }))
  }

  async balance (identityId: string): Promise<bigint> {
    return await this.sdk.identities.getIdentityBalance(identityId)
  }

  async checkContract (contractId: string, kind?: ContractKind): Promise<void> {
    await this.contract(contractId, kind)
  }

  async treasuries (contractId: string, ownerId: string): Promise<PlatformDocument[]> {
    const documents = await this.sdk.documents.query(await this.contract(contractId), 'treasury',
      [['$ownerId', '==', ownerId]], [['treasuryId', 'asc']], QUERY_LIMIT)

    return documents.map(document => this.toDocument(document, 'treasury'))
  }

  async records (contractId: string, ownerId: string, treasuryId: string): Promise<PlatformDocument[]> {
    const contract = await this.contract(contractId)
    const collected: PlatformDocument[] = []
    let last: IdentifierWASM | undefined

    for (;;) {
      const page: DocumentWASM[] = await this.sdk.documents.query(contract, 'record',
        [['$ownerId', '==', ownerId], ['treasuryId', '==', hexToBytes(treasuryId)]], [['recordId', 'asc']], QUERY_LIMIT, undefined, last)
      collected.push(...page.map(document => this.toDocument(document, 'record')))

      if (page.length < QUERY_LIMIT) {
        return collected
      }

      last = page[page.length - 1].id
    }
  }

  async contractNonce (identityId: string, contractId: string): Promise<bigint> {
    return await this.sdk.identities.getIdentityContractNonce(identityId, contractId)
  }

  async writeDocument (contractId: string, ownerId: string, write: DocumentWrite, nonce: bigint, signer: PlatformSigner): Promise<{ documentId: string }> {
    const properties = write.documentType === 'treasury'
      ? { schemaVersion: 1, treasuryId: hexToBytes(write.treasuryId), payload: write.payload }
      : { treasuryId: hexToBytes(write.treasuryId), recordId: hexToBytes(write.recordId), payload: write.payload }

    return await this.writeAny(contractId, ownerId, write.documentType, properties, write, nonce, signer)
  }

  async shareDocuments (contractId: string, query: ShareQuery): Promise<ShareDocument[]> {
    const contract = await this.contract(contractId, 'share')

    if (!('ownerId' in query)) {
      const [documentType, field, value]: [ShareDocumentType, string, Uint8Array] = 'lookupId' in query ? ['privateAccess', 'lookupId', query.lookupId] : ['publicAccess', 'publicId', query.publicId]
      const found = await this.sdk.documents.query(contract, documentType, [[field, '==', value]], undefined, 1)

      return found.map(document => this.toShareDocument(document, documentType))
    }

    const { documentType, ownerId } = query
    const collected: ShareDocument[] = []
    let last: IdentifierWASM | undefined

    for (;;) {
      const page: DocumentWASM[] = await this.sdk.documents.query(contract, documentType, [['$ownerId', '==', ownerId]],
        [[documentType === 'privateAccess' ? 'lookupId' : 'treasuryId', 'asc']], QUERY_LIMIT, undefined, last)
      collected.push(...page.map(document => this.toShareDocument(document, documentType)))

      if (page.length < QUERY_LIMIT) {
        return collected
      }

      last = page[page.length - 1].id
    }
  }

  async writeShare (contractId: string, ownerId: string, write: ShareWrite, nonce: bigint, signer: PlatformSigner): Promise<{ documentId: string }> {
    return await this.writeAny(contractId, ownerId, write.documentType, write.properties, write, nonce, signer)
  }

  private toShareDocument (document: DocumentWASM, documentType: ShareDocumentType): ShareDocument {
    const properties = Object.entries(document.properties as Record<string, Uint8Array | null | undefined>)
      .flatMap(([name, value]) => value != null ? [[name, Uint8Array.from(value)] as const] : [])

    return { documentType, documentId: document.id.base58(), ownerId: document.ownerId.base58(), revision: Number(document.revision), properties: Object.fromEntries(properties) }
  }

  private async writeAny (contractId: string, ownerId: string, documentType: string, properties: Record<string, unknown>, write: { documentId: string | null, revision: number }, nonce: bigint, signer: PlatformSigner): Promise<{ documentId: string }> {
    // The replace transition increments the revision of the document it is made from
    const baseRevision = write.documentId == null ? write.revision : write.revision - 1
    const document = createDocument(new IdentifierWASM(contractId), documentType, properties as never, new IdentifierWASM(ownerId), nonce,
      BigInt(baseRevision), write.documentId ?? undefined, await this.sdk.node.getProtocolVersion())
    const transition = this.sdk.documents.createStateTransition(document, write.documentId == null ? 'create' : 'replace', { identityContractNonce: nonce })

    this.sign(transition, signer)
    await this.submit(transition)

    return { documentId: document.id.base58() }
  }

  async registerIdentity (keys: Uint8Array[], fundingKey: Uint8Array, proof: StoredProof, txid: string): Promise<string> {
    const privateKeys = keys.map(key => PrivateKeyWASM.fromBytes(key, this.network))
    const assetLockProof = this.proofParams(proof, txid)
    const publicKeys = IDENTITY_KEYS.map((definition, index) => ({
      ...definition,
      keyType: KEY_TYPE,
      readOnly: false,
      data: Uint8Array.from(privateKeys[index].getPublicKey().bytes()),
      signature: undefined as Uint8Array | undefined
    }))

    // Every key proves its possession over the transition without signatures.
    // The signature is copied: the next one overwrites the same memory
    const draft = this.sdk.identities.createStateTransition('create', { publicKeys, assetLockProof } as never)
    privateKeys.forEach((key, index) => {
      draft.signByPrivateKey(key, undefined, KEY_TYPE)
      publicKeys[index].signature = Uint8Array.from(draft.signature as Uint8Array)
    })

    const transition = this.sdk.identities.createStateTransition('create', { publicKeys, assetLockProof } as never)
    transition.signByPrivateKey(PrivateKeyWASM.fromBytes(fundingKey, this.network), undefined, KEY_TYPE)
    const identityId = transition.getOwnerId()?.base58()

    if (identityId == null) {
      throw new Error('Could not determine the identity id')
    }

    await this.submit(transition, true)

    return identityId
  }

  async topUpIdentity (identityId: string, fundingKey: Uint8Array, proof: StoredProof, txid: string): Promise<void> {
    const transition = this.sdk.identities.createStateTransition('topUp', { identityId, assetLockProof: this.proofParams(proof, txid) } as never)
    transition.signByPrivateKey(PrivateKeyWASM.fromBytes(fundingKey, this.network), undefined, KEY_TYPE)

    await this.submit(transition, true)
  }

  async registerContract (ownerId: string, signer: PlatformSigner, kind: ContractKind = 'treasury'): Promise<string> {
    const nonce = await this.sdk.identities.getIdentityNonce(ownerId) + 1n
    const contract = this.sdk.dataContracts.create(ownerId, nonce, SCHEMAS[kind])
    const transition = this.sdk.dataContracts.createStateTransition(contract, 'create', nonce)

    this.sign(transition, signer)
    await this.submit(transition)

    return contract.id.base58()
  }

  async coreChainLockedHeight (): Promise<number> {
    const { chain } = await this.sdk.node.status()

    return Number(chain?.coreChainLockedHeight ?? 0)
  }

  async nameState (label: string): Promise<NameState> {
    const normalized = normalizeLabel(label)
    const contract = await this.dpns()
    const where = [['normalizedParentDomainName', '==', 'dash'], ['normalizedLabel', '==', normalized]]
    const [domains, tombstones, contest] = await Promise.all([
      this.sdk.documents.query(contract, 'domain', where as never, undefined, 1),
      this.sdk.documents.query(contract, 'tombstone', where as never, undefined, 1),
      isContested(label) ? this.contest(contract, normalized) : null
    ])

    return { ownerId: domains[0]?.ownerId.base58() ?? null, tombstoned: tombstones.length > 0, contest }
  }

  async namesOf (identityId: string): Promise<string[]> {
    return (await this.sdk.names.searchByIdentity(identityId)).map(document => String((document.properties as Record<string, unknown>).label))
  }

  // A preorder lives for an hour and is unique, a second one would be rejected
  async hasPreorder (label: string, ownerId: string): Promise<boolean> {
    const found = await this.sdk.documents.query(await this.dpns(), 'preorder',
      [['$ownerId', '==', ownerId], ['nameHash', '==', this.nameHash(label)]] as never, [['nameHash', 'asc']], 1)

    return found.length > 0
  }

  async createPreorder (label: string, ownerId: string, nonce: bigint, signer: PlatformSigner): Promise<void> {
    await this.createDpnsDocument('preorder', { ownerNameHash: this.nameHash(label, ownerId), nameHash: this.nameHash(label) }, ownerId, nonce, signer)
  }

  async createName (label: string, ownerId: string, nonce: bigint, signer: PlatformSigner): Promise<void> {
    await this.createDpnsDocument('domain', {
      label,
      normalizedLabel: normalizeLabel(label),
      parentDomainName: 'dash',
      normalizedParentDomainName: 'dash',
      records: { identity: new IdentifierWASM(ownerId).bytes() },
      subdomainRules: { allowSubdomains: false }
    }, ownerId, nonce, signer, isContested(label) ? new PrefundedVotingBalanceWASM(CONTESTED_INDEX, CONTEST_FEE_CREDITS) : undefined)
  }

  private async createDpnsDocument (type: string, data: object, ownerId: string, nonce: bigint, signer: PlatformSigner, prefundedVotingBalance?: PrefundedVotingBalanceWASM): Promise<void> {
    const document = createDocument(new IdentifierWASM(DPNS_CONTRACT_ID), type, data as never, new IdentifierWASM(ownerId), nonce, undefined, undefined, await this.sdk.node.getProtocolVersion())
    const transition = createDocumentTransition(document, 'create', { identityContractNonce: nonce, prefundedVotingBalance } as never)

    this.sign(transition, signer)
    await this.submit(transition)
  }

  private async contest (contract: DataContractWASM, normalized: string): Promise<NameState['contest']> {
    try {
      const state = await this.sdk.contestedResources.getContestedResourceVoteState(contract, 'domain', CONTESTED_INDEX,
        ['dash', normalized].map(stringToIndexValueBytes), VOTE_TALLY, true)

      return {
        // The typings call the count differently
        contenders: state.contenders.map(contender => ({ identityId: contender.identifier.base58(), votes: Number((contender as { voteTally?: number }).voteTally ?? 0) })),
        lockVotes: Number(state.lockVoteTally ?? 0),
        finished: state.finishedVoteInfo?.type as 'WonByIdentity' | 'Locked' | 'NoWinner' | undefined ?? null,
        winnerId: state.finishedVoteInfo?.wonByIdentityId?.base58() ?? null
      }
    } catch (error) {
      // The answer of a node that knows no such vote, anything else is a failure
      if ((error as Error).message === 'Vote state not found') {
        return null
      }

      throw error
    }
  }

  private async dpns (): Promise<DataContractWASM> {
    const cached = this.contracts.get(DPNS_CONTRACT_ID)

    if (cached != null) {
      return cached
    }

    const contract = await this.sdk.dataContracts.getDataContractByIdentifier(DPNS_CONTRACT_ID)
    this.contracts.set(DPNS_CONTRACT_ID, contract)

    return contract
  }

  private nameHash (label: string, ownerId?: string): Uint8Array {
    const owner = ownerId != null ? new IdentifierWASM(ownerId).bytes() : new Uint8Array()
    const inner = createHash('sha256').update(owner).update(`${normalizeLabel(label)}.dash`).digest()

    return Uint8Array.from(createHash('sha256').update(inner).digest())
  }

  // Contracts of another network do not exist on this one, so the check also
  // protects from a mixed up network
  private async contract (contractId: string, kind: ContractKind = 'treasury'): Promise<DataContractWASM> {
    const cached = this.contracts.get(contractId)

    if (cached != null) {
      return cached
    }

    const contract = await this.sdk.dataContracts.getDataContractByIdentifier(contractId)

    if (canonical(contract.getSchemas()) !== canonical(SCHEMAS[kind])) {
      throw new Error(`Data Contract ${contractId} is not a compatible ${kind} contract`)
    }

    this.contracts.set(contractId, contract)

    return contract
  }

  private toDocument (document: DocumentWASM, documentType: DocumentType): PlatformDocument {
    const { treasuryId, recordId, payload } = document.properties as Record<string, Uint8Array>

    return {
      documentId: document.id.base58(),
      ownerId: document.ownerId.base58(),
      revision: Number(document.revision),
      treasuryId: Buffer.from(treasuryId).toString('hex'),
      recordId: Buffer.from(documentType === 'treasury' ? treasuryId : recordId).toString('hex'),
      payload: Uint8Array.from(payload)
    }
  }

  private sign (transition: StateTransitionWASM, signer: PlatformSigner): void {
    transition.signByPrivateKey(PrivateKeyWASM.fromBytes(signer.privateKey, this.network), signer.keyId, KEY_TYPE)
  }

  // An asset lock can be spent only once, so for it "already in chain" means
  // that the previous attempt reached the goal
  private async submit (transition: StateTransitionWASM, idempotent: boolean = false): Promise<void> {
    try {
      await this.sdk.stateTransitions.broadcast(transition)
    } catch (error) {
      if (!idempotent || !/already in chain/i.test((error as Error).message)) {
        throw error
      }
    }

    await this.sdk.stateTransitions.waitForStateTransitionResult(transition)
  }

  private proofParams (proof: StoredProof, txid: string): object {
    return proof.type === 'instantLock'
      ? { type: 'instantLock', instantLock: proof.instantLock, transaction: proof.transaction, outputIndex: 0 }
      : { type: 'chainLock', txid, coreChainLockedHeight: proof.coreChainLockedHeight, outputIndex: 0 }
  }
}

export class PlatformService {
  /**
   * Looks for identities of the seed by their authentication key 0. A contiguous
   * run of unused indexes ends the walk.
   */
  async discoverIdentities (source: PlatformSource, publicKeyHash: (index: number) => string): Promise<Array<{ id: string, index: number }>> {
    const found: Array<{ id: string, index: number }> = []
    let start = 0

    while (start < IDENTITY_SCAN_LIMIT) {
      const indexes = Array.from({ length: IDENTITY_GAP }, (_, offset) => start + offset)
      const ids = await Promise.all(indexes.map(async index => await source.findIdentity(publicKeyHash(index))))

      ids.forEach((id, offset) => {
        if (id != null) {
          found.push({ id, index: indexes[offset] })
        }
      })

      if (ids.every(id => id == null)) {
        return found
      }

      start += IDENTITY_GAP
    }

    throw new Error('Too many identities belong to this recovery phrase')
  }

  /** Matches the derived keys with the enabled keys of the identity */
  async findSigner (source: PlatformSource, identityId: string, derive: (keyIndex: number) => Uint8Array, network: Network): Promise<PlatformSigner> {
    const keys = await source.identityKeys(identityId)

    for (const level of ['HIGH', 'CRITICAL']) {
      for (const key of keys.filter(key => key.purpose === 'AUTHENTICATION' && key.securityLevel === level && !key.disabled)) {
        for (let keyIndex = 0; keyIndex < 10; keyIndex++) {
          const privateKey = derive(keyIndex)

          if (this.publicKeyHash(privateKey, network) === key.publicKeyHash) {
            return { keyId: key.keyId, privateKey }
          }
        }
      }
    }

    throw new Error('No key derived from this recovery phrase may sign documents of the identity')
  }

  publicKeyHash (privateKey: Uint8Array, network: Network): string {
    return PrivateKeyWASM.fromBytes(privateKey, network).getPublicKeyHash()
  }
}
