import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, open as openFile, readFile, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DEFAULT_DUST_LIMIT } from '../../shared/constants'
import type { AssetLockStatus, CardDesign, CoreTx, LinkState, LocalRecord, Network, ProjectIdentity, SendStatus, Settings, Utxo } from '../../shared/types'
import { open, seal, type PinRecord, type VaultFile } from './VaultService'

export interface StoredSend {
  id: string
  txid: string
  txHex: string
  /** Absent in payments of versions that did not keep it */
  entry?: CoreTx
  inputs: string[]
  recipient: string
  amount: bigint
  fee: bigint
  status: SendStatus
  createdAt: number
  /** The last time a node accepted it, absent in payments of earlier versions */
  broadcastAt?: number
  error: string | null
}

export interface StoredAssetLock {
  id: string
  kind: 'register' | 'topUp'
  identityIndex: number
  fundingPath: string
  identityId: string | null
  /** Absent when the funding belongs to the identity of the treasury */
  projectId?: string | null
  amount: bigint
  txid: string
  txHex: string
  /** Absent in payments of versions that did not keep it */
  entry?: CoreTx
  inputs: string[]
  status: AssetLockStatus
  proof: StoredProof | null
  error: string | null
  createdAt: number
  broadcastAt?: number
}

export type StoredProof =
  { type: 'instantLock', instantLock: string, transaction: string } |
  { type: 'chainLock', coreChainLockedHeight: number }

/** What the source reported for an address at the last successful synchronization */
export interface AddressSnapshot {
  txCount: number
  balance: bigint
  utxos: string
  txids: string[]
}

export interface StoredLink {
  /** hex, also the way to find the document */
  secret: string
  label: string
  createdAt: number
  state: LinkState
  documentId: string | null
  revision: number
}

export interface StoredPublicLink {
  publicId: string
  salt: string
  /** What the user wants, dirty until Platform has it */
  enabled: boolean
  dirty: boolean
  documentId: string | null
  revision: number
}

export interface Sharing {
  /** Opens the notes of the owner. Comes from the recovery phrase, null in a workspace of an earlier version */
  key: string | null
  links: StoredLink[]
  /** Ids of links closed here. A node behind the network still returns them as open */
  closed?: string[]
  public: StoredPublicLink | null
  /** Only on this computer */
  card: CardDesign | null
  lastSync: number | null
  lastError: string | null
}

export const emptySharing = (key: string | null): Sharing => ({ key, links: [], public: null, card: null, lastSync: null, lastError: null })

export interface Workspace {
  version: 1
  network: Network
  fingerprint: string
  /** NDK keys that read metadata, they can not sign anything */
  metadataKey: string
  indexKey: string
  /** Opens the contacts, which no link shows. null in a workspace of an earlier version */
  contactKey: string | null
  xpubs: string[]
  treasuryId: string
  /** true when the phrase was generated here, so no other installation used it */
  createdHere: boolean
  /** Until the recovery is complete no metadata is created, so nothing on Platform is duplicated */
  recovery: { complete: boolean, message: string | null }
  identity: { id: string, index: number } | null
  contractId: string | null
  records: LocalRecord[]
  /** Next index per "account/branch", never goes down */
  nextIndex: Record<string, number>
  core: {
    lastSync: number | null
    lastError: string | null
    warning: string | null
    tip: number | null
    addresses: Record<string, AddressSnapshot>
    txs: CoreTx[]
    utxos: Utxo[]
  }
  platform: {
    credits: bigint | null
    lastPull: number | null
    lastSync: number | null
    lastError: string | null
    lastResult: string | null
    /** Kept until the documents are read, a successful publishing does not clear it */
    unread?: { ids: string[], message: string } | null
  }
  sends: StoredSend[]
  assetLocks: StoredAssetLock[]
  /** By project id. Found again from the recovery phrase */
  projectIdentities: Record<string, ProjectIdentity>
  sharing: Sharing
  settings: Settings
  pin: PinRecord | null
}

/** Not secret and not encrypted, the sign-in screen needs it before the password */
export interface LocalInfo {
  label: string
  openedAt: number | null
}

const WORKSPACE_FILE = 'workspace.enc'
const INFO_FILE = 'local.json'
const VAULT_FILE = 'vault.json'

export function serialize (value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) => typeof item === 'bigint' ? { $bigint: item.toString() } : item)
}

export function deserialize<T> (text: string): T {
  return JSON.parse(text, (_, item: unknown) => {
    const encoded = (item as { $bigint?: string } | null)?.$bigint

    return typeof encoded === 'string' ? BigInt(encoded) : item
  }) as T
}

/** Without it a power loss may undo the rename. Windows can not open a directory, its file system keeps the order */
async function syncDirectory (path: string): Promise<void> {
  const directory = await openFile(path, 'r').catch(() => null)

  try {
    await directory?.sync()
  } catch {
    // Some file systems refuse it, the file itself is already on the disk
  } finally {
    await directory?.close()
  }
}

/** Write to a temporary file, flush it to the disk, then replace the target */
export async function writeAtomic (path: string, data: string | Uint8Array): Promise<void> {
  // A random name opened exclusively can not be a prepared symbolic link
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`
  const file = await openFile(temporary, 'wx', 0o600)

  try {
    await file.writeFile(data)
    await file.sync()
    await file.close()
    await rename(temporary, path)
    await syncDirectory(dirname(path))
  } catch (error) {
    await file.close().catch(() => {})
    await rm(temporary, { force: true })
    throw error
  }
}

/** Reads a workspace of this or an earlier version */
export function parseWorkspace (text: string): Workspace {
  const workspace = { ...{ contactKey: null, projectIdentities: {}, pin: null, sharing: emptySharing(null) }, ...deserialize<Workspace>(text) }

  return { ...workspace, settings: { ...{ dustLimit: DEFAULT_DUST_LIMIT, showPrice: true }, ...workspace.settings } }
}

export class WorkspaceStore {
  private queue: Promise<void> = Promise.resolve()

  constructor (readonly root: string) {}

  treasuryDir (id: string): string {
    if (!/^(mainnet|testnet)-[0-9a-f]{8}$/.test(id)) {
      throw new Error('Unknown treasury')
    }

    return join(this.root, 'treasuries', id)
  }

  exists (id: string): boolean {
    return existsSync(join(this.treasuryDir(id), VAULT_FILE))
  }

  async list (): Promise<string[]> {
    const entries = await readdir(join(this.root, 'treasuries')).catch(() => [])

    return entries.filter(id => /^(mainnet|testnet)-[0-9a-f]{8}$/.test(id) && this.exists(id)).sort()
  }

  async readVault (id: string): Promise<unknown> {
    return JSON.parse(await readFile(join(this.treasuryDir(id), VAULT_FILE), 'utf8'))
  }

  async writeVault (id: string, vault: VaultFile): Promise<void> {
    const dir = this.treasuryDir(id)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await chmod(dir, 0o700)
    await writeAtomic(join(dir, VAULT_FILE), JSON.stringify(vault, null, 2))
  }

  async readKeyring (id: string): Promise<Buffer | null> {
    return await readFile(join(this.treasuryDir(id), 'keyring.bin')).catch(() => null)
  }

  async writeKeyring (id: string, data: Uint8Array): Promise<void> {
    await writeAtomic(join(this.treasuryDir(id), 'keyring.bin'), data)
  }

  async readInfo (id: string): Promise<LocalInfo> {
    try {
      const { label, openedAt } = JSON.parse(await readFile(join(this.treasuryDir(id), INFO_FILE), 'utf8')) as Partial<LocalInfo>

      return { label: typeof label === 'string' ? label : '', openedAt: typeof openedAt === 'number' ? openedAt : null }
    } catch {
      // Absent for treasuries of earlier versions, and never worth refusing to open one
      return { label: '', openedAt: null }
    }
  }

  async writeInfo (id: string, info: LocalInfo): Promise<void> {
    await writeAtomic(join(this.treasuryDir(id), INFO_FILE), JSON.stringify(info))
  }

  /** Waits for the writes in progress, they would create the directory again */
  async remove (id: string): Promise<void> {
    const dir = this.treasuryDir(id)
    await this.queue
    await rm(dir, { recursive: true, force: true })
  }

  async readWorkspace (id: string, key: Uint8Array): Promise<Workspace> {
    const sealed = await readFile(join(this.treasuryDir(id), WORKSPACE_FILE))
    let plaintext: Buffer

    try {
      plaintext = open(key, sealed, `workspace|1|${id}`)
    } catch {
      throw new Error('Local workspace is damaged. Restore the treasury from the recovery phrase or a backup')
    }

    return parseWorkspace(plaintext.toString('utf8'))
  }

  /** Writes are serialized, the state is captured at the moment of the call */
  async writeWorkspace (id: string, key: Uint8Array, workspace: Workspace): Promise<void> {
    const sealed = seal(key, Buffer.from(serialize(workspace), 'utf8'), `workspace|1|${id}`)
    const path = join(this.treasuryDir(id), WORKSPACE_FILE)
    const write = this.queue.then(async () => {
      await mkdir(this.treasuryDir(id), { recursive: true, mode: 0o700 })
      await writeAtomic(path, sealed)
    })
    this.queue = write.catch(() => {})

    await write
  }
}
