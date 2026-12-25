import { createCipheriv, createHash as nodeHash, createHmac as nodeHmac, randomBytes } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { ShareController } from '../src/main/controllers/ShareController'
import { decodeViewAccess, encodeViewAccess, uncoveredProjects } from '../src/shared/viewLink'
import { createDecipheriv, createHash, createHmac } from '../src/viewer/nodeCrypto'
import { freshApp, MNEMONIC, PASSWORD, registeredApp } from './fakes'

const access = {
  network: 'testnet' as const,
  identityId: '9K8UFDaARiFn61Fn4mdy8LhJdTvqvWBMcESXJgbvLCv',
  contractId: 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec',
  treasuryId: 'ab'.repeat(32),
  metadataKey: '0c'.repeat(32),
  accounts: [{ account: 0, publicKey: new Uint8Array(33).fill(2), chainCode: new Uint8Array(32).fill(7) }, { account: 300, publicKey: new Uint8Array(33).fill(3), chainCode: new Uint8Array(32).fill(8) }]
}

describe('View link', () => {
  test('survives the round trip, alone and as an address', () => {
    const code = encodeViewAccess(access)
    expect(decodeViewAccess(code)).toEqual(access)
    expect(decodeViewAccess(` https://example.com/view/#${code}\n`)).toEqual(access)
  })

  test('refuses damaged and foreign text', () => {
    const code = encodeViewAccess(access)
    expect(() => decodeViewAccess(code.slice(0, -4))).toThrow(/not a complete view link/)
    expect(() => decodeViewAccess(`${code[0] === 'A' ? 'B' : 'A'}${code.slice(1)}`)).toThrow(/not a complete view link/)
    expect(() => decodeViewAccess('abandon abandon about')).toThrow(/not a complete view link/)
    expect(() => decodeViewAccess('')).toThrow()
  })

  test('names the projects it does not cover, their money is not zero', () => {
    expect(uncoveredProjects(access, [{ name: 'Old', accountIndex: 300 }])).toBeNull()
    expect(uncoveredProjects(access, [{ name: 'Old', accountIndex: 300 }, { name: 'New', accountIndex: 301 }])).toMatch(/not shown or counted: New\./)
  })

  test('needs published records', async () => {
    const { app } = await freshApp()
    await expect(new ShareController(app.context).viewLink(PASSWORD)).rejects.toThrow(/Publish the records first/)
  })

  test('holds the keys that read, and none that signs', async () => {
    const { app } = await registeredApp()
    await app.metadata.createProject({ name: 'Shared', description: '', website: '' })
    await app.platform.unlock(PASSWORD)
    await app.platform.synchronize()
    const share = new ShareController(app.context)
    await expect(share.viewLink('wrong password')).rejects.toThrow(/Master password is wrong/)
    await expect(share.viewLink('2580')).rejects.toThrow(/not the PIN/)
    const link = decodeViewAccess(await share.viewLink(PASSWORD))
    const { workspace } = app
    expect(link).toMatchObject({ network: 'testnet', identityId: workspace.identity?.id, treasuryId: workspace.treasuryId, metadataKey: workspace.metadataKey })
    expect(link.accounts.length).toBeLessThan(workspace.xpubs.length)
    // Compressed public points, an extended private key would start with 0
    expect(link.accounts.every(({ publicKey }) => publicKey[0] === 2 || publicKey[0] === 3)).toBe(true)
    const seed = app.context.keys.mnemonicToSeed(MNEMONIC, '')
    const secrets = link.accounts.map(({ account }) => Buffer.from(app.context.keys.privateKey(seed, 'testnet', `m/44'/1'/${account}'`)).toString('hex'))
    const text = JSON.stringify(link, (_, value) => value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value)
    expect(secrets.some(secret => text.includes(secret))).toBe(false)
  })
})

describe('Cryptography of the browser', () => {
  test('equals the one of Node.js', () => {
    const key = randomBytes(32)
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(Buffer.from('place'))
    const data = Buffer.concat([cipher.update('Донат 42'), cipher.final()])
    const open = (aad: string) => {
      const decipher = createDecipheriv('aes-256-gcm', key, nonce)
      decipher.setAAD(Buffer.from(aad))
      decipher.setAuthTag(cipher.getAuthTag())

      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
    }
    expect(open('place')).toBe('Донат 42')
    expect(() => open('elsewhere')).toThrow()
    expect(createHash('sha256').update('a').update('b').digest('hex')).toBe(nodeHash('sha256').update('ab').digest('hex'))
    expect(createHmac('sha256', key).update('name').digest('hex')).toBe(nodeHmac('sha256', key).update('name').digest('hex'))
  })
})
