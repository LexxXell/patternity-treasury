import { readFileSync } from 'node:fs'
import { deriveSeedHex, type NdkDescriptor } from '@lexxxell/named-deterministic-keys'
import { hkdfSha256 } from '@lexxxell/named-deterministic-keys/profiles'
import { describe, expect, test } from 'vitest'
import { DashPlatformSDK } from 'dash-platform-sdk'
import { KeyPairController } from 'dash-platform-sdk/src/keyPair/index.js'
import { formatDash, parseDash } from '../src/shared/money'
import schema from '../src/shared/treasuryContract.json'
import { DashKeyService } from '../src/main/blockchains/dash/DashKeyService'
import { KeyService } from '../src/main/services/KeyService'
import { MetadataCipher, type PayloadContext } from '../src/main/services/MetadataCipher'
import { ndkDescriptor, NdkService } from '../src/main/services/NdkService'
import { canonical } from '../src/main/services/PlatformService'
import { VaultService } from '../src/main/services/VaultService'
import { CONTRACT, MNEMONIC, PASSWORD } from './fakes'

const keys = new KeyService()
const dashKeys = new DashKeyService()
const ndk = new NdkService()
const seed = keys.mnemonicToSeed(MNEMONIC, '')
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

describe('Core derivation', () => {
  test('matches the BIP39 vector', () => {
    expect(hex(keys.mnemonicToSeed(MNEMONIC, 'TREZOR'))).toMatch(/^c55257c360c07c72029aebc1b53c05ed/)
  })

  // The well known first Dash address of this phrase, the same in every BIP44 wallet
  test('matches the standard Dash BIP44 path', () => {
    expect(dashKeys.addressPath('mainnet', 0, 0, 0)).toBe("m/44'/5'/0'/0/0")
    expect(dashKeys.deriveAddress(dashKeys.accountXpub(seed, 'mainnet', 0), 'mainnet', 0, 0)).toBe('XoJA8qE3N2Y3jMLEtZ3vcN42qseZ8LvFf5')
  })

  test('public and private derivation give the same address as the SDK', async () => {
    const sdk = new KeyPairController()

    for (const [account, branch, index] of [[0, 0, 0], [3, 1, 7]] as const) {
      const node = await sdk.derivePath(sdk.seedToHdKey(seed, 'testnet'), dashKeys.addressPath('testnet', account, branch, index))
      expect(dashKeys.deriveAddress(dashKeys.accountXpub(seed, 'testnet', account), 'testnet', branch, index)).toBe(sdk.p2pkhAddress(node.publicKey as Uint8Array, 'testnet'))
    }
  })

  test('identity keys use the path of the SDK', () => {
    const sdk = new KeyPairController()
    expect(hex(dashKeys.identityKey(seed, 'testnet', 2, 1))).toBe(hex(sdk.deriveIdentityPrivateKey(sdk.seedToHdKey(seed, 'testnet'), 2, 1, 'testnet').privateKey as Uint8Array))
  })

  test('a leading "-" skips only the checksum', () => {
    const phrase = MNEMONIC.replace('about', 'abandon')
    expect(() => keys.normalizeMnemonic(phrase)).toThrow(/not valid/)
    expect(keys.normalizeMnemonic(`-${phrase}`)).toBe(phrase)
    expect(keys.normalizeMnemonic(` - ${phrase}`)).toBe(phrase)
    expect(keys.normalizeMnemonic(`-${MNEMONIC}`)).toBe(MNEMONIC)
    expect(keys.mnemonicToSeed(phrase, '')).toHaveLength(64)
    expect(() => keys.normalizeMnemonic(`-${phrase} abandon`)).toThrow(/has 13/)
    expect(() => keys.normalizeMnemonic(`-${phrase.replace(/abandon$/, 'dashdash')}`)).toThrow('Word 12 is not in the BIP39 word list')
  })

  test('rejects an invalid phrase and an address of another network', () => {
    expect(() => keys.normalizeMnemonic(MNEMONIC.replace('about', 'abandon'))).toThrow(/not valid/)
    expect(keys.normalizeMnemonic(`  ${MNEMONIC.toUpperCase().replaceAll(' ', '\n ')} `)).toBe(MNEMONIC)
    expect(() => dashKeys.classifyAddress('XoJA8qE3N2Y3jMLEtZ3vcN42qseZ8LvFf5', 'testnet')).toThrow(/testnet/)
  })
})

describe('NDK', () => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`./vectors/${name}`, import.meta.url), 'utf8'))

  test('the vendored package passes the vectors of the specification', () => {
    const { vectors } = read('ndk-1.json') as { vectors: Array<{ masterSecretHex: string, descriptor: NdkDescriptor, seedHex: string }> }
    expect(vectors.length).toBeGreaterThan(0)

    for (const { masterSecretHex, descriptor, seedHex } of vectors) {
      expect(seedHex).toMatch(/^[0-9a-f]{64}$/)
      expect(deriveSeedHex(Uint8Array.from(Buffer.from(masterSecretHex, 'hex')), descriptor)).toBe(seedHex)
    }
  })

  test('matches the published BIP39 example and the hkdf vector', () => {
    const descriptor = { ndk: 1 as const, subject: 'github:Patternity/ndk', purpose: 'donations', profile: 'dash:mainnet', type: 'bip32-seed' }
    expect(deriveSeedHex(keys.mnemonicToSeed(MNEMONIC, 'TREZOR'), descriptor)).toBe('e4a322d4dcc2c70010069576749cab25a05afda1afe1e7b8b257a5cc4b5eb6d9')
    expect(hex(hkdfSha256(Uint8Array.from(Buffer.from('5ce6c26cac0585bc415f0e962e8df0a09a93c492801641d506910667b4b1ece5', 'hex')))))
      .toBe('490b59e6dde3f0cce7bda5bf930b9bc71563ded92b5af0c83517d0093f0f1eb3')
  })

  // A change of any byte of a descriptor makes published metadata unreadable
  test('descriptors are frozen', () => {
    expect(ndkDescriptor('metadata-encryption', 'mainnet')).toEqual({ ndk: 1, subject: 'app:patternity-treasury', purpose: 'metadata-encryption', profile: 'dash:mainnet', type: 'hkdf-sha256' })
    expect(ndk.fingerprint('metadata-encryption', 'mainnet')).toMatchInlineSnapshot(`"f767aac71503fafa"`)
    expect(ndk.fingerprint('record-index', 'mainnet')).toMatchInlineSnapshot(`"c4ef255b8b7a1611"`)
    expect(ndk.fingerprint('share-management', 'mainnet')).toMatchInlineSnapshot(`"faf6c917f3e04378"`)
    expect(ndk.fingerprint('backup-encryption', 'mainnet')).toMatchInlineSnapshot(`"bd2e5e73bbcdf8e2"`)
    expect(ndk.fingerprint('contact-encryption', 'mainnet')).toMatchInlineSnapshot(`"1109d6393a8e26b8"`)
    expect(ndk.fingerprint('metadata-encryption', 'testnet')).toMatchInlineSnapshot(`"cc19244572b021f9"`)
    expect(ndk.fingerprint('record-index', 'testnet')).toMatchInlineSnapshot(`"37175e4148e1bfd6"`)
    expect(ndk.fingerprint('share-management', 'testnet')).toMatchInlineSnapshot(`"6ea695dd2ce3b75d"`)
    expect(ndk.fingerprint('backup-encryption', 'testnet')).toMatchInlineSnapshot(`"ecffc7849d5c45da"`)
    expect(ndk.fingerprint('contact-encryption', 'testnet')).toMatchInlineSnapshot(`"c81114a840170df9"`)
  })

  test('keys are deterministic and separated by purpose, network, generation and payment keys', () => {
    const all = [
      ndk.deriveKey(seed, 'metadata-encryption', 'mainnet'),
      ndk.deriveKey(seed, 'metadata-encryption', 'testnet'),
      ndk.deriveKey(seed, 'metadata-encryption', 'mainnet', 2),
      ndk.deriveKey(seed, 'record-index', 'mainnet'),
      ndk.deriveKey(seed, 'backup-encryption', 'mainnet'),
      ndk.deriveKey(seed, 'share-management', 'mainnet'),
      dashKeys.identityKey(seed, 'mainnet', 0, 0),
      dashKeys.identityKey(seed, 'mainnet', 0, 2),
      dashKeys.privateKey(seed, 'mainnet', "m/44'/5'/0'/0/0"),
      dashKeys.privateKey(seed, 'mainnet', dashKeys.fundingPath('mainnet', 1, 0))
    ].map(hex)
    expect(new Set(all).size).toBe(all.length)
    expect(hex(ndk.deriveKey(seed, 'metadata-encryption', 'mainnet'))).toBe(all[0])
  })
})

describe('Metadata payload', () => {
  const cipher = new MetadataCipher()
  const key = ndk.deriveKey(seed, 'metadata-encryption', 'testnet')
  const context: PayloadContext = { network: 'testnet', contractId: CONTRACT, ownerId: 'owner', treasuryId: 'aa', recordId: 'bb', documentType: 'record' }
  const data = { txid: 'ab', note: 'Salary of the developer', category: 'Payroll', projectId: null }

  test('round trip with a unique nonce and hidden length', () => {
    const first = cipher.encrypt(key, context, 'txNote', data)
    const second = cipher.encrypt(key, context, 'txNote', data)
    expect(hex(first)).not.toBe(hex(second))
    expect(cipher.decrypt(key, context, first)).toEqual({ kind: 'txNote', data })
    expect((first.length - 30) % 64).toBe(0)
    expect(Buffer.from(first).toString('latin1')).not.toContain('Salary')
  })

  test('is bound to its place on Platform', () => {
    const payload = cipher.encrypt(key, context, 'txNote', data)

    for (const change of [{ network: 'mainnet' }, { contractId: 'x' }, { ownerId: 'x' }, { treasuryId: 'x' }, { recordId: 'x' }, { documentType: 'treasury' }]) {
      expect(() => cipher.decrypt(key, { ...context, ...change } as PayloadContext, payload)).toThrow(/can not be decrypted/)
    }
  })

  test('detects damage, another key and an unknown version', () => {
    const payload = cipher.encrypt(key, context, 'txNote', data)
    const damaged = Uint8Array.from(payload)
    damaged[damaged.length - 1] ^= 1
    expect(() => cipher.decrypt(key, context, damaged)).toThrow(/can not be decrypted/)
    expect(() => cipher.decrypt(ndk.deriveKey(seed, 'record-index', 'testnet'), context, payload)).toThrow(/can not be decrypted/)
    expect(() => cipher.decrypt(key, context, Uint8Array.from([9, ...payload.slice(1)]))).toThrow(/version 9/)
    expect(() => cipher.encrypt(key, context, 'txNote', { ...data, note: 'x'.repeat(5000) })).toThrow(/too long/)
  })
})

describe('Vault', () => {
  const vaults = new VaultService(2 ** 10)
  const workspaceKey = new Uint8Array(32).fill(7)

  test('opens with the right password only', async () => {
    const vault = await vaults.create('testnet', '01234567', { mnemonic: MNEMONIC, passphrase: 'extra' }, workspaceKey, PASSWORD)
    expect(JSON.stringify(vault)).not.toContain('abandon')
    expect(await vaults.openSecrets(vault, PASSWORD)).toEqual({ mnemonic: MNEMONIC, passphrase: 'extra' })
    expect(hex(await vaults.openWorkspaceKey(vault, PASSWORD))).toBe(hex(workspaceKey))
    await expect(vaults.openSecrets(vault, 'wrong password')).rejects.toThrow(/Master password is wrong/)
    await expect(vaults.openSecrets({ ...vault, network: 'mainnet' }, PASSWORD)).rejects.toThrow()
    // The two parts are not interchangeable
    await expect(vaults.openSecrets({ ...vault, secrets: vault.workspaceKey }, PASSWORD)).rejects.toThrow()
  })

  test('rejects weak passwords and hostile files', async () => {
    await expect(vaults.create('testnet', '01234567', { mnemonic: MNEMONIC, passphrase: '' }, workspaceKey, 'short')).rejects.toThrow(/10 characters/)
    const vault = await vaults.create('testnet', '01234567', { mnemonic: MNEMONIC, passphrase: '' }, workspaceKey, PASSWORD)
    expect(() => vaults.parse({ ...vault, kdf: { ...vault.kdf, N: 2 ** 30 } })).toThrow(/not a supported/)
    expect(() => vaults.parse({ ...vault, fingerprint: '../../etc' })).toThrow(/not a supported/)
  })
})

describe('Data Contract', () => {
  test('passes the full validation of the protocol and survives serialization', () => {
    const sdk = new DashPlatformSDK({ network: 'testnet' })
    const contract = sdk.dataContracts.create('GARSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec', 1n, schema)
    expect(canonical(contract.getSchemas())).toBe(canonical(schema))
    expect(() => sdk.dataContracts.create('GARSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec', 1n, { record: { type: 'object', properties: { payload: { type: 'array' } }, additionalProperties: false } })).toThrow()
  })
})

describe('Money', () => {
  test('is exact in duffs', () => {
    expect(parseDash('0.1') + parseDash('0.2')).toBe(parseDash('0.3'))
    expect(formatDash(parseDash('123456789.00000001'))).toBe('123456789.00000001')
    expect(formatDash(-1n)).toBe('-0.00000001')

    for (const text of ['', '-1', '1e3', '0.123456789', '1,5', 'NaN']) {
      expect(() => parseDash(text)).toThrow()
    }
  })
})
