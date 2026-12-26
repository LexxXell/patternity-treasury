import { randomBytes, randomInt } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import type { Network, RecoveryDescriptor, Settings, TreasuryData } from '../../shared/types'
import { DEFAULT_DUST_LIMIT, DERIVATION_SCHEME, NDK_CONFIG_VERSION } from '../../shared/constants'
import { XPUB_POOL } from '../constants'
import { isPin, open, seal, type VaultFile, type VaultSecrets } from '../services/VaultService'
import { deserialize, emptySharing, parseWorkspace, serialize, writeAtomic, type Workspace } from '../services/WorkspaceStore'
import type { Session, TreasuryContext } from '../TreasuryContext'

const MAX_BACKUP_BYTES = 64 * 1024 * 1024

interface WalletBackup {
  format: 'patternity-treasury-wallet-backup'
  version: 1
  vault: VaultFile
  /** Workspace encrypted with the workspace key of the vault */
  workspace: string
}

/** Life cycle of a local treasury: creation, recovery, access and backups */
export class TreasuryController {
  private pendingMnemonic: string | null = null

  constructor (private readonly context: TreasuryContext) {}

  /** The phrase is shown once and stays in the main process until the check */
  beginCreate = (words: 12 | 24): { mnemonic: string, check: number[] } => {
    const mnemonic = this.context.keys.generateMnemonic(words)
    const positions = new Set<number>()

    while (positions.size < 3) {
      positions.add(randomInt(words))
    }

    this.pendingMnemonic = mnemonic

    return { mnemonic, check: [...positions].sort((a, b) => a - b) }
  }

  cancelCreate = (): void => {
    this.pendingMnemonic = null
  }

  finishCreate = async (input: { network: Network, name: string, passphrase: string, password: string, answers: Array<{ position: number, word: string }> }): Promise<void> => {
    if (this.pendingMnemonic == null) {
      throw new Error('Generate a recovery phrase first')
    }

    const words = this.pendingMnemonic.split(' ')

    if (input.answers.length < 3 || input.answers.some(({ position, word }) => words[position] !== word.trim().toLowerCase())) {
      throw new Error('The words do not match the recovery phrase')
    }

    const session = await this.install({ mnemonic: this.pendingMnemonic, passphrase: input.passphrase }, input.network, input.password, true)
    this.pendingMnemonic = null
    this.context.putRecord(session.workspace, 'treasury', session.workspace.treasuryId, this.newTreasury(input.name))
    await this.context.persist(session)
  }

  /** Only restores the keys. The Platform and Core state is loaded by the next steps */
  restore = async (input: { network: Network, mnemonic: string, passphrase: string, password: string, descriptor: unknown }): Promise<void> => {
    const mnemonic = this.context.keys.normalizeMnemonic(input.mnemonic)
    const descriptor = input.descriptor != null ? this.parseDescriptor(input.descriptor) : null

    if (descriptor != null && descriptor.network !== input.network) {
      throw new Error(`The recovery descriptor belongs to ${descriptor.network}`)
    }

    const seed = this.context.keys.mnemonicToSeed(mnemonic, input.passphrase)
    const fingerprint = this.context.dash.keys.fingerprint(seed, input.network)
    seed.fill(0)

    if (descriptor != null && descriptor.walletFingerprint !== fingerprint) {
      throw new Error('The recovery phrase and passphrase do not match the recovery descriptor')
    }

    const session = await this.install({ mnemonic, passphrase: input.passphrase }, input.network, input.password, false)

    if (descriptor?.contractId != null) {
      session.workspace.contractId = descriptor.contractId
      await this.context.persist(session)
    }
  }

  open = async (id: string, password: string): Promise<void> => {
    const vault = this.context.vault.parse(await this.context.store.readVault(id))
    const workspaceKey = await this.context.vault.openWorkspaceKey(vault, password)

    await this.enablePin(password, await this.start(id, vault, workspaceKey))
  }

  openWithKeyring = async (id: string): Promise<void> => {
    const { keyring, store } = this.context
    const stored = await store.readKeyring(id)

    if (stored == null || stored.length === 0 || keyring?.available() !== true) {
      throw new Error('Watch-only access through the system keyring is not enabled')
    }

    const vault = this.context.vault.parse(await store.readVault(id))
    await this.start(id, vault, Uint8Array.from(Buffer.from(keyring.decrypt(stored), 'base64')))
  }

  setLabel = async (id: string, label: string): Promise<void> => {
    this.assertExists(id)
    await this.context.store.writeInfo(id, { ...await this.context.store.readInfo(id), label })
  }

  /** Without the recovery phrase or a backup nothing brings the treasury back */
  remove = async (id: string, confirmation: string): Promise<void> => {
    this.assertExists(id)

    if (this.context.session?.id === id) {
      throw new Error('Close the treasury before removing it')
    }

    if (confirmation.trim().toLowerCase() !== id.split('-')[1]) {
      throw new Error('The code does not match this treasury')
    }

    await this.context.store.remove(id)
  }

  /** Forgets signing keys, and the whole treasury when the user prefers it */
  lock = (): void => {
    if (this.context.session?.workspace.settings.hideOnLock === true) {
      this.context.close()
    } else {
      this.context.lock()
    }
  }

  close = (): void => {
    this.context.close()
  }

  changePassword = async (current: string, next: string): Promise<void> => {
    const session = this.context.requireSession()
    // Closing wipes the key of the session, a vault made of the wiped one would never open again
    const workspaceKey = Uint8Array.from(session.workspaceKey)
    const { network, fingerprint } = session.vault
    const secrets = await this.context.vault.openSecrets(session.vault, current)
    const vault = await this.context.vault.create(network, fingerprint, secrets, workspaceKey, next).finally(() => workspaceKey.fill(0))

    if (this.context.session !== session) {
      throw new Error('The treasury was closed in the meantime, the password was not changed')
    }

    await this.context.store.writeVault(session.id, vault)
    session.vault = vault
  }

  setPin = async (password: string, pin: string, limit: bigint | null): Promise<void> => {
    const session = this.context.requireSession()
    const { generation } = this.context
    const record = this.context.vault.createPin(pin, limit)

    // Before the change: a wrong password leaves everything as it was
    await this.context.vault.openSecrets(session.vault, password)
    this.context.assertUnlocked(session, generation)
    session.workspace.pin = record
    await this.enablePin(password, generation)
    await this.context.persist(session)
  }

  /** Only makes the access stricter, so it needs no password */
  removePin = async (): Promise<void> => {
    const session = this.context.requireSession()
    session.workspace.pin = null
    this.context.forgetSeed()
    await this.context.persist(session)
  }

  setKeyring = async (enabled: boolean): Promise<void> => {
    const session = this.context.requireSession()
    const { keyring, store } = this.context

    if (enabled && keyring?.available() !== true) {
      throw new Error('This system has no secure keyring')
    }

    await store.writeKeyring(session.id, enabled && keyring != null ? keyring.encrypt(Buffer.from(session.workspaceKey).toString('base64')) : Buffer.alloc(0))
    session.keyringEnabled = enabled
  }

  updateSettings = async (settings: Settings): Promise<void> => {
    const session = this.context.requireSession()
    session.workspace.settings = settings
    await this.context.persist(session)
  }

  updateTreasury = async (input: Pick<TreasuryData, 'name' | 'description' | 'website'>): Promise<void> => {
    const session = this.context.requireRecovered()
    const current = this.context.record(session.workspace, 'treasury', session.workspace.treasuryId)?.data ?? this.newTreasury(input.name)

    this.context.putRecord(session.workspace, 'treasury', session.workspace.treasuryId, { ...current, ...input })
    await this.context.persist(session)
  }

  descriptor = (): RecoveryDescriptor => {
    const { workspace } = this.context.requireSession()

    return {
      format: 'patternity-treasury-recovery',
      version: 1,
      network: workspace.network,
      walletFingerprint: workspace.fingerprint,
      identityId: workspace.identity?.id ?? null,
      identityIndex: workspace.identity?.index ?? null,
      contractId: workspace.contractId,
      treasuryId: workspace.treasuryId,
      derivationScheme: DERIVATION_SCHEME,
      ndkConfigVersion: NDK_CONFIG_VERSION
    }
  }

  exportWalletBackup = async (path: string): Promise<void> => {
    const { vault, workspaceKey, workspace, id } = this.context.requireSession()
    const backup: WalletBackup = {
      format: 'patternity-treasury-wallet-backup',
      version: 1,
      vault,
      workspace: seal(workspaceKey, Buffer.from(serialize(workspace), 'utf8'), `wallet-backup|1|${id}`).toString('base64')
    }

    await writeAtomic(path, JSON.stringify(backup))
  }

  restoreWalletBackup = async (path: string, password: string): Promise<void> => {
    const backup = JSON.parse(await this.readFile(path)) as WalletBackup

    if (backup?.format !== 'patternity-treasury-wallet-backup' || backup.version !== 1 || typeof backup.workspace !== 'string') {
      throw new Error('File is not a wallet backup of Patternity Treasury')
    }

    const vault = this.context.vault.parse(backup.vault)
    const id = `${vault.network}-${vault.fingerprint}`

    if (this.context.store.exists(id)) {
      throw new Error('This treasury already exists on this computer. Open it and import a metadata backup instead')
    }

    const workspaceKey = await this.context.vault.openWorkspaceKey(vault, password)
    const workspace = parseWorkspace(open(workspaceKey, Buffer.from(backup.workspace, 'base64'), `wallet-backup|1|${id}`).toString('utf8'))

    // The backup may be older than the chain and Platform
    workspace.createdHere = false
    workspace.core.lastSync = null

    this.context.close()
    await this.context.store.writeWorkspace(id, workspaceKey, workspace)
    await this.context.store.writeVault(id, vault)
    this.context.session = { id, vault, workspaceKey, workspace, keyringEnabled: false, signer: null, quick: null }
    await this.rememberOpening(id)
  }

  /** Encrypted with an NDK key, so any installation with the recovery phrase opens it */
  exportMetadataBackup = async (path: string, password: string): Promise<void> => {
    const session = this.context.requireSession()
    const { network, fingerprint, records, nextIndex } = session.workspace
    this.assertMasterPassword(password)

    await this.context.withSeed(session, password, async seed => {
      const key = this.context.ndk.deriveKey(seed, 'backup-encryption', network)
      const data = seal(key, Buffer.from(serialize({ records, nextIndex }), 'utf8'), `metadata-backup|1|${network}|${fingerprint}`).toString('base64')
      key.fill(0)
      await writeAtomic(path, JSON.stringify({ format: 'patternity-treasury-metadata-backup', version: 1, network, fingerprint, data }))
    })
  }

  /** Adds records that are absent here. Existing records are never overwritten */
  importMetadataBackup = async (path: string, password: string): Promise<{ added: number, skipped: number }> => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    this.assertMasterPassword(password)
    const backup = JSON.parse(await this.readFile(path)) as { format: string, version: number, network: Network, fingerprint: string, data: string }

    if (backup?.format !== 'patternity-treasury-metadata-backup' || backup.version !== 1 || typeof backup.data !== 'string') {
      throw new Error('File is not a metadata backup of Patternity Treasury')
    }

    if (backup.network !== workspace.network || backup.fingerprint !== workspace.fingerprint) {
      throw new Error('The backup belongs to another wallet or network')
    }

    const content = await this.context.withSeed(session, password, async seed => {
      const key = this.context.ndk.deriveKey(seed, 'backup-encryption', workspace.network)

      const content = deserialize<Pick<Workspace, 'records' | 'nextIndex'>>(
        open(key, Buffer.from(backup.data, 'base64'), `metadata-backup|1|${workspace.network}|${workspace.fingerprint}`).toString('utf8'))
      // The addresses below are checked against public keys that a new installation may not have yet
      const accounts = content.records.flatMap(({ kind, data }) => kind === 'project' || kind === 'address' ? [(data as { accountIndex: number }).accountIndex] : [])
      this.context.extendAccounts(workspace, seed, Math.max(this.context.highestAccount(workspace), ...accounts))

      return content
    })

    const known = new Set(workspace.records.map(({ id }) => id))
    const added = content.records.filter(({ id }) => !known.has(id))

    for (const { kind, data } of added) {
      if (kind === 'address') {
        const address = data as { address: string, accountIndex: number, branch: 0 | 1, index: number }

        if (this.context.derive(workspace, address.accountIndex, address.branch, address.index) !== address.address) {
          throw new Error('The backup contains an address of another wallet')
        }
      }
    }

    // What Platform holds is unknown for them, the next synchronization decides
    workspace.records.push(...added.map(record => ({ ...record, documentId: null, revision: null, dirty: true, conflict: null })))

    for (const [key, value] of Object.entries(content.nextIndex)) {
      workspace.nextIndex[key] = Math.max(workspace.nextIndex[key] ?? 0, value)
    }

    await this.context.persist(session)

    return { added: added.length, skipped: content.records.length - added.length }
  }

  private parseDescriptor (value: unknown): RecoveryDescriptor {
    const descriptor = value as RecoveryDescriptor

    if (descriptor?.format !== 'patternity-treasury-recovery' || descriptor.version !== 1) {
      throw new Error('File is not a recovery descriptor of Patternity Treasury')
    }

    if (descriptor.derivationScheme !== DERIVATION_SCHEME || descriptor.ndkConfigVersion !== NDK_CONFIG_VERSION) {
      throw new Error('The recovery descriptor was made by a newer version, update the application')
    }

    return descriptor
  }

  private async readFile (path: string): Promise<string> {
    if ((await stat(path)).size > MAX_BACKUP_BYTES) {
      throw new Error('File is too large')
    }

    return await readFile(path, 'utf8')
  }

  private newTreasury (name: string): TreasuryData {
    return { name, description: '', website: '', derivationScheme: DERIVATION_SCHEME, ndkConfigVersion: NDK_CONFIG_VERSION, createdAt: Date.now() }
  }

  private async install (secrets: VaultSecrets, network: Network, password: string, createdHere: boolean): Promise<Session> {
    const { keys, dash, ndk, cipher, vault: vaults, store, contractRegistry } = this.context
    vaults.assertPassword(password)
    const seed = keys.mnemonicToSeed(secrets.mnemonic, secrets.passphrase)

    try {
      const fingerprint = dash.keys.fingerprint(seed, network)
      const id = `${network}-${fingerprint}`

      if (store.exists(id)) {
        throw new Error('This treasury already exists on this computer, open it with the master password')
      }

      const indexKey = Buffer.from(ndk.deriveKey(seed, 'record-index', network)).toString('hex')
      const workspace: Workspace = {
        version: 1,
        network,
        fingerprint,
        metadataKey: Buffer.from(ndk.deriveKey(seed, 'metadata-encryption', network)).toString('hex'),
        indexKey,
        contactKey: Buffer.from(ndk.deriveKey(seed, 'contact-encryption', network)).toString('hex'),
        xpubs: Array.from({ length: XPUB_POOL }, (_, account) => dash.keys.accountXpub(seed, network, account)),
        treasuryId: cipher.recordId(Buffer.from(indexKey, 'hex'), 'treasury:0'),
        createdHere,
        recovery: createdHere ? { complete: true, message: null } : { complete: false, message: 'Looking for the treasury on Platform was not finished' },
        identity: null,
        contractId: contractRegistry[network],
        records: [],
        nextIndex: {},
        core: { lastSync: null, lastError: null, warning: null, tip: null, addresses: {}, txs: [], utxos: [] },
        platform: { credits: null, lastPull: null, lastSync: null, lastError: null, lastResult: null },
        sends: [],
        assetLocks: [],
        projectIdentities: {},
        sharing: emptySharing(Buffer.from(ndk.deriveKey(seed, 'share-management', network)).toString('hex')),
        settings: { autoLockMinutes: 10, hideOnLock: false, dustLimit: DEFAULT_DUST_LIMIT, showPrice: true },
        pin: null
      }

      const workspaceKey = Uint8Array.from(randomBytes(32))
      const vault = await vaults.create(network, fingerprint, secrets, workspaceKey, password)

      // The vault file marks a treasury as existing, so it is written last
      await store.writeWorkspace(id, workspaceKey, workspace)
      await store.writeVault(id, vault)

      this.context.close()
      this.context.session = { id, vault, workspaceKey, workspace, keyringEnabled: false, signer: null, quick: null }
      await this.rememberOpening(id)

      return this.context.session
    } finally {
      seed.fill(0)
    }
  }

  /** Returns the generation of the new session, a lock from now on is noticed */
  private async start (id: string, vault: VaultFile, workspaceKey: Uint8Array): Promise<number> {
    const workspace = await this.context.store.readWorkspace(id, workspaceKey)
    const stored = await this.context.store.readKeyring(id)

    this.context.close()
    this.context.session = { id, vault, workspaceKey, workspace, keyringEnabled: stored != null && stored.length > 0, signer: null, quick: null }
    const { generation } = this.context
    await this.rememberOpening(id)

    return generation
  }

  private assertMasterPassword (password: string): void {
    if (isPin(password)) {
      throw new Error('A backup needs the master password, not the PIN')
    }
  }

  /** The master password was just typed, so the PIN takes over from here */
  private async enablePin (password: string, generation: number): Promise<void> {
    const { session } = this.context

    if (session?.workspace.pin != null) {
      (await this.context.seedByPassword(session, password, generation)).fill(0)
    }
  }

  private assertExists (id: string): void {
    if (!this.context.store.exists(id)) {
      throw new Error('Unknown treasury')
    }
  }

  /** The last opened treasury comes first on the sign-in screen */
  private async rememberOpening (id: string): Promise<void> {
    const info = await this.context.store.readInfo(id)
    // A treasury opens even when this convenience can not be saved
    await this.context.store.writeInfo(id, { ...info, openedAt: Date.now() }).catch(() => {})
  }
}
