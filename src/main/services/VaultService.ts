import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import type { Network } from '../../shared/types'

export interface KdfParams {
  name: 'scrypt'
  N: number
  r: number
  p: number
  salt: string
}

export interface VaultFile {
  format: 'patternity-treasury-vault'
  version: 1
  network: Network
  fingerprint: string
  createdAt: number
  kdf: KdfParams
  /** Recovery phrase and BIP39 passphrase, opened only by the master password */
  secrets: string
  /** Random key of the local workspace, opened by the master password */
  workspaceKey: string
}

export interface VaultSecrets {
  mnemonic: string
  passphrase: string
}

export const DEFAULT_KDF_COST = 2 ** 17
const MAX_KDF_COST = 2 ** 20

/** AES-256-GCM, layout: nonce(12) | tag(16) | ciphertext */
export function seal (key: Uint8Array, plaintext: Uint8Array, context: string): Buffer {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])

  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext])
}

export function open (key: Uint8Array, sealed: Uint8Array, context: string): Buffer {
  if (sealed.length < 28) {
    throw new Error('Encrypted data is truncated')
  }

  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12), { authTagLength: 16 })
  decipher.setAAD(Buffer.from(context, 'utf8'))
  decipher.setAuthTag(sealed.subarray(12, 28))

  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()])
}

export class VaultService {
  constructor (private readonly cost: number = DEFAULT_KDF_COST) {}

  async create (network: Network, fingerprint: string, secrets: VaultSecrets, workspaceKey: Uint8Array, password: string): Promise<VaultFile> {
    this.assertPassword(password)

    const header = { network, fingerprint, createdAt: Date.now() }
    const kdf: KdfParams = { name: 'scrypt', N: this.cost, r: 8, p: 1, salt: randomBytes(32).toString('base64') }

    return await this.withKeys(password, kdf, async (secretsKey, wrapKey) => ({
      format: 'patternity-treasury-vault' as const,
      version: 1 as const,
      ...header,
      kdf,
      secrets: seal(secretsKey, Buffer.from(JSON.stringify(secrets), 'utf8'), this.context('secrets', header)).toString('base64'),
      workspaceKey: seal(wrapKey, workspaceKey, this.context('workspace-key', header)).toString('base64')
    }))
  }

  async openSecrets (vault: VaultFile, password: string): Promise<VaultSecrets> {
    return await this.withKeys(password, vault.kdf, async (secretsKey) => {
      const plaintext = this.unseal(secretsKey, vault.secrets, this.context('secrets', vault))

      try {
        return JSON.parse(plaintext.toString('utf8')) as VaultSecrets
      } finally {
        plaintext.fill(0)
      }
    })
  }

  async openWorkspaceKey (vault: VaultFile, password: string): Promise<Uint8Array> {
    return await this.withKeys(password, vault.kdf, async (_, wrapKey) =>
      this.unseal(wrapKey, vault.workspaceKey, this.context('workspace-key', vault)))
  }

  /** Checks the structure of an untrusted file, e.g. a backup */
  parse (value: unknown): VaultFile {
    const vault = value as VaultFile
    const valid = vault?.format === 'patternity-treasury-vault' && vault.version === 1 &&
      (vault.network === 'mainnet' || vault.network === 'testnet') &&
      /^[0-9a-f]{8}$/.test(vault.fingerprint) &&
      Number.isSafeInteger(vault.createdAt) &&
      vault.kdf?.name === 'scrypt' && vault.kdf.r === 8 && vault.kdf.p === 1 &&
      Number.isInteger(vault.kdf.N) && vault.kdf.N >= 2 && vault.kdf.N <= MAX_KDF_COST &&
      typeof vault.kdf.salt === 'string' && typeof vault.secrets === 'string' && typeof vault.workspaceKey === 'string'

    if (!valid) {
      throw new Error('File is not a supported Patternity Treasury vault')
    }

    return vault
  }

  assertPassword (password: string): void {
    if (password.length < 10) {
      throw new Error('Master password must have at least 10 characters')
    }
  }

  private context (purpose: string, header: { network: Network, fingerprint: string, createdAt: number }): string {
    return ['patternity-treasury-vault', 1, purpose, header.network, header.fingerprint, header.createdAt].join('|')
  }

  private unseal (key: Uint8Array, sealed: string, context: string): Buffer {
    try {
      return open(key, Buffer.from(sealed, 'base64'), context)
    } catch {
      throw new Error('Master password is wrong or the vault is damaged')
    }
  }

  // The two halves of the scrypt output are independent keys, so the workspace
  // key never opens the recovery phrase
  private async withKeys<T> (password: string, kdf: KdfParams, work: (secretsKey: Buffer, wrapKey: Buffer) => Promise<T>): Promise<T> {
    const derived = await new Promise<Buffer>((resolve, reject) => {
      scrypt(password.normalize('NFKC'), Buffer.from(kdf.salt, 'base64'), 64,
        { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * kdf.N * kdf.r },
        (error, key) => error != null ? reject(error) : resolve(key))
    })

    try {
      return await work(derived.subarray(0, 32), derived.subarray(32, 64))
    } finally {
      derived.fill(0)
    }
  }
}
