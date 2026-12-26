import { createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { base64urlnopad } from '@scure/base'
import { describe, expect, test } from 'vitest'
import { createRoutes, dispatch } from '../src/main/routes'
import { ShareService } from '../src/main/services/ShareService'
import type { ShareDocument } from '../src/main/services/PlatformService'
import { encodePrivateLink, encodePublicLink, parseViewLink } from '../src/shared/viewLink'
import { loadRecords, openSession } from '../src/viewer/access'
import { createApp, FakePlatform, freshApp, MNEMONIC, PASSWORD, registeredApp, restore, SHARE_CONTRACT, type App, type FakeChain } from './fakes'

const share = new ShareService()
const OWNER = '9K8UFDaARiFn61Fn4mdy8LhJdTvqvWBMcESXJgbvLCv'
const context = { network: 'testnet' as const, shareContractId: SHARE_CONTRACT, ownerId: OWNER }
const body = { contractId: OWNER, treasuryId: 'ab'.repeat(32), metadataKey: '0c'.repeat(32) }
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
const code = (url: string): string => url.split('#')[1]

/** Somebody else with only a link */
async function visit (chain: FakeChain, platform: FakePlatform, link: string): Promise<App> {
  const viewer = createApp(chain, platform, { readOnly: true, store: { list: async () => [], writeWorkspace: async () => {} } as never })
  await openSession(viewer.context, link)
  await loadRecords(viewer.context, viewer.platform)
  await viewer.core.refresh()

  return viewer
}

async function sharedApp () {
  const setup = await registeredApp()
  const { app } = setup
  await app.metadata.createProject({ name: 'First', description: '', website: '' })
  await app.platform.synchronize()

  return setup
}

describe('Cryptography of the links', () => {
  test('HKDF gives independent values for the search and for the encryption', () => {
    const secret = new Uint8Array(16).fill(7)
    const { lookupId, key } = share.derive(secret)
    // RFC 5869 by hand, so another library can not change the result silently
    const expand = (info: string): string => {
      const prk = createHmac('sha256', 'patternity-treasury-share/v1').update(secret).digest()

      return createHmac('sha256', prk).update(info).update(Buffer.from([1])).digest('hex')
    }
    expect(hex(key)).toBe(expand('document-key'))
    expect(hex(lookupId)).toBe(expand('lookup-id').slice(0, 32))
    expect(hex(key).startsWith(hex(lookupId))).toBe(false)
    expect(() => share.derive(new Uint8Array(8))).toThrow(/wrong length/)
  })

  test('the access opens only with its secret, unchanged and in its place', () => {
    const secret = share.newSecret()
    const payload = share.sealAccess(secret, context, body)
    expect(share.openAccess(secret, context, payload)).toEqual(body)
    expect(() => share.openAccess(share.newSecret(), context, payload)).toThrow(/can not be opened/)
    expect(() => share.openAccess(secret, { ...context, ownerId: SHARE_CONTRACT }, payload)).toThrow(/can not be opened/)
    expect(() => share.openAccess(secret, { ...context, network: 'mainnet' }, payload)).toThrow(/can not be opened/)

    for (const position of [1, 13, 40, payload.length - 1]) {
      const damaged = Uint8Array.from(payload)
      damaged[position] ^= 1
      expect(() => share.openAccess(secret, context, damaged)).toThrow(/can not be opened/)
    }

    expect(() => share.openAccess(secret, context, Uint8Array.from([2, ...payload.slice(1)]))).toThrow(/newer version/)
    // A new nonce every time
    expect(hex(share.sealAccess(secret, context, body))).not.toBe(hex(payload))
  })

  test('the note of the owner hides the length of the name and stays with its link', () => {
    const key = new Uint8Array(32).fill(5)
    const notes = ['A', 'Ревизор'.repeat(5)].map(label => ({ secret: share.newSecret(), label, createdAt: 1 }))
    const [short, long] = notes.map(note => share.sealNote(key, context, body.treasuryId, note))
    expect(short.length).toBe(long.length)
    const { lookupId } = share.derive(notes[1].secret)
    expect(share.openNote(key, context, body.treasuryId, lookupId, long)).toEqual(notes[1])
    expect(share.openNote(key, context, body.treasuryId, lookupId, short)).toBeNull()
    expect(share.openNote(new Uint8Array(32), context, body.treasuryId, lookupId, long)).toBeNull()
  })

  test('a public document under a foreign id is refused', () => {
    const salt = share.newSalt()
    const treasuryId = Uint8Array.from(Buffer.from(body.treasuryId, 'hex'))
    const document: ShareDocument = { documentType: 'publicAccess', documentId: 'x', ownerId: OWNER, revision: 1, properties: { publicId: share.publicId(context, body.treasuryId, salt), treasuryId, salt, payload: share.encodeBody(body) } }
    expect(share.openPublic('testnet', SHARE_CONTRACT, document)).toEqual(body)
    expect(() => share.openPublic('testnet', SHARE_CONTRACT, { ...document, ownerId: SHARE_CONTRACT })).toThrow(/does not belong/)
    expect(() => share.openPublic('testnet', SHARE_CONTRACT, { ...document, properties: { ...document.properties, payload: share.encodeBody({ ...body, treasuryId: 'cd'.repeat(32) }) } })).toThrow(/another treasury/)
    const { payload: _, ...closed } = document.properties
    expect(share.openPublic('testnet', SHARE_CONTRACT, { ...document, properties: closed })).toBeNull()
  })

  test('the three forms of a link are told apart', () => {
    const secret = share.newSecret()
    const publicId = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8])
    expect(encodePrivateLink(secret)).toMatch(/^p\/[\w-]{22}$/)
    expect(encodePublicLink(publicId)).toMatch(/^u\/[\w-]{11}$/)
    expect(parseViewLink(`https://example.com/#${encodePrivateLink(secret)}`)).toEqual({ kind: 'private', secret })
    expect(parseViewLink(encodePublicLink(publicId))).toEqual({ kind: 'public', publicId })

    for (const wrong of ['', 'p/', 'u/', encodePrivateLink(secret).slice(0, -1), `${encodePublicLink(publicId)}A`, `u/${base64urlnopad.encode(secret)}`, `x/${base64urlnopad.encode(secret)}`]) {
      expect(() => parseViewLink(wrong)).toThrow(/not a complete view link/)
    }
  })
})

describe('Private links', () => {
  test('show the treasury, and a new project without a new link or a new document', async () => {
    const { app, chain, platform } = await sharedApp()
    const id = await app.share.create('Auditor', PASSWORD)
    const url = await app.share.reveal(id, PASSWORD)
    expect(code(url)).toMatch(/^p\/[\w-]{22}$/)
    expect(app.view.sharing.links).toEqual([expect.objectContaining({ id, label: 'Auditor', state: 'active' })])

    const before = await visit(chain, platform, url)
    expect(before.view.projects.map(({ name }) => name)).toEqual(['First'])
    expect(before.view.totals.balance).toBe(app.view.totals.balance)
    expect(before.view.totals.balance > 0n).toBe(true)

    const projectId = await app.metadata.createProject({ name: 'Second', description: '', website: '' })
    await app.metadata.createAddress({ projectId, purpose: 'Donations', label: 'Main', description: '' })
    const writes = platform.shareWrites
    await app.share.prepareRecords()
    await app.platform.synchronize()
    await app.share.synchronize()
    expect(platform.shareWrites).toBe(writes)
    chain.fund(app.view.addresses.find(({ projectId: owner }) => owner === projectId)?.address ?? '', 5_000_000n)

    const after = await visit(chain, platform, url)
    expect(after.view.projects.map(({ name, totals }) => [name, totals.balance])).toEqual([['First', 0n], ['Second', 5_000_000n]])
  })

  test('are independent, closing one leaves the other', async () => {
    const { app, chain, platform } = await sharedApp()
    const [first, second] = [await app.share.create('Auditor', PASSWORD), await app.share.create('Investor', PASSWORD)]
    const urls = [await app.share.reveal(first, PASSWORD), await app.share.reveal(second, PASSWORD)]
    expect(urls[0]).not.toBe(urls[1])
    await expect(app.share.create('auditor', PASSWORD)).rejects.toThrow(/already exists/)
    await app.share.close(first, PASSWORD)
    await expect(visit(chain, platform, urls[0])).rejects.toThrow(/closed this link/)
    expect((await visit(chain, platform, urls[1])).view.projects.length).toBe(1)
    expect(app.view.sharing.links.map(({ label }) => label)).toEqual(['Investor'])

    // The emptied document keeps its id, a former viewer can not put another treasury there
    const left = platform.shares.find(({ properties }) => hex(properties.lookupId) === first)
    expect(Object.keys(left?.properties ?? {})).toEqual(['lookupId'])
  })

  test('need the master password, a published treasury and a network with a contract', async () => {
    const { app } = await registeredApp()
    await expect(app.share.create('Auditor', PASSWORD)).rejects.toThrow(/Publish the records first/)
    await app.platform.synchronize()
    await expect(app.share.create('Auditor', '2580')).rejects.toThrow(/not the PIN/)
    await expect(app.share.create('Auditor', 'wrong password')).rejects.toThrow(/Master password is wrong/)
    expect(app.view.sharing.links).toEqual([])
    const id = await app.share.create('Auditor', PASSWORD)
    await expect(app.share.reveal(id, 'wrong password')).rejects.toThrow(/Master password is wrong/)
  })

  test('lock signing again when it was locked before', async () => {
    const { app } = await sharedApp()
    app.context.lock()
    await app.share.create('Auditor', PASSWORD)
    expect(app.context.session?.signer).toBeNull()
  })

  test('survive a lost answer without a second document', async () => {
    const { app, platform } = await sharedApp()
    await app.share.create('Prepared', PASSWORD)
    platform.loseResponses = true
    const id = await app.share.create('Auditor', PASSWORD)
    expect(app.view.sharing.links.map(({ state }) => state)).toEqual(['active', 'active'])
    expect(platform.shares.length).toBe(2)
    platform.loseResponses = false
    expect(code(await app.share.reveal(id, PASSWORD))).toMatch(/^p\//)
  })

  test('wait for Platform and are finished later', async () => {
    const { app, platform } = await sharedApp()
    await app.share.create('Prepared', PASSWORD)
    const write = platform.writeShare.bind(platform)
    platform.writeShare = async () => { throw new Error('node is busy') }
    await expect(app.share.create('Auditor', PASSWORD)).rejects.toThrow(/node is busy/)
    const waiting = app.view.sharing.links[1]
    expect(waiting.state).toBe('publishing')
    expect(app.view.sharing.lastError).toMatch(/node is busy/)
    await expect(app.share.reveal(waiting.id, PASSWORD)).rejects.toThrow(/not published yet/)
    await expect(app.share.close(app.view.sharing.links[0].id, PASSWORD)).rejects.toThrow(/node is busy/)
    expect(app.view.sharing.links[0].state).toBe('closing')
    platform.writeShare = write
    await app.share.retry(PASSWORD)
    expect(app.view.sharing).toMatchObject({ lastError: null, links: [{ label: 'Auditor', state: 'active' }] })
    const writes = platform.shareWrites
    await app.share.retry(PASSWORD)
    expect(platform.shareWrites).toBe(writes)
  })

  test('take another secret when the id is already used', async () => {
    const { app, chain, platform } = await sharedApp()
    let taken = ''
    platform.beforeShareWrite = ({ documentType, properties }) => {
      if (taken === '') {
        taken = hex(properties.lookupId)
        platform.shares.push({ documentType, documentId: 'foreign', ownerId: SHARE_CONTRACT, revision: 1, properties: { ...properties } })
      }
    }
    const id = await app.share.create('Auditor', PASSWORD)
    expect(id).not.toBe(taken)
    expect((await visit(chain, platform, await app.share.reveal(id, PASSWORD))).view.projects.length).toBe(1)
  })
})

describe('Public treasury', () => {
  const on = { enabled: true, password: PASSWORD, confirmation: 'Test Treasury' }
  const off = { enabled: false, password: PASSWORD, confirmation: '' }

  test('is off until the name is typed, and keeps its address', async () => {
    const { app, chain, platform } = await sharedApp()
    expect(app.view.sharing.public).toBeNull()
    await expect(app.share.setPublic({ ...on, confirmation: 'yes' })).rejects.toThrow(/Type the name/)
    await expect(app.share.setPublic({ ...on, password: '2580' })).rejects.toThrow(/not the PIN/)
    expect(platform.shares.length).toBe(0)
    await app.share.setPublic(on)
    const url = app.view.sharing.public?.url ?? ''
    expect(code(url)).toMatch(/^u\/[\w-]{11}$/)
    expect((await visit(chain, platform, url)).view.totals.balance).toBe(app.view.totals.balance)

    await app.share.setPublic(off)
    expect(app.view.sharing.public?.state).toBe('off')
    await expect(visit(chain, platform, url)).rejects.toThrow(/closed this link/)
    await app.share.setPublic(on)
    expect(app.view.sharing.public).toEqual({ url, state: 'active' })
    expect(platform.shares.length).toBe(1)
  })

  test('takes another id when somebody was faster', async () => {
    const { app, chain, platform } = await sharedApp()
    let stolen: Uint8Array | null = null
    platform.beforeShareWrite = ({ documentType, properties }) => {
      if (stolen == null) {
        stolen = properties.publicId
        platform.shares.push({ documentType, documentId: 'foreign', ownerId: SHARE_CONTRACT, revision: 1, properties: { ...properties } })
      }
    }
    await app.share.setPublic(on)
    const url = app.view.sharing.public?.url ?? ''
    expect(code(url)).not.toBe(encodePublicLink(stolen ?? new Uint8Array()))
    expect((await visit(chain, platform, url)).view.projects.length).toBe(1)
    // The copy under the first id has the same content, and still proves nothing
    await expect(visit(chain, platform, encodePublicLink(stolen ?? new Uint8Array()))).rejects.toThrow(/does not belong/)
  })
})

describe('Picture of a link', () => {
  test('the design is checked and kept, and only a PNG is written', async () => {
    const { app } = await freshApp()
    const path = join(mkdtempSync(join(tmpdir(), 'patternity-treasury-card-')), 'card.png')
    const routes = createRoutes(app.context, { pickSavePath: async () => path, pickOpenPath: async () => null, openExternal: async () => {} })
    const design = { html: '<img src="{{qr}}">', css: '' }
    expect(await dispatch(routes, 'card.setDesign', { design })).toMatchObject({ ok: true })
    expect(app.view.sharing.card).toEqual(design)
    expect(await dispatch(routes, 'card.setDesign', { design: { html: 'x'.repeat(200_001), css: '' } })).toEqual({ ok: false, error: 'The design is too long' })
    expect(await dispatch(routes, 'card.setDesign', { design: null })).toMatchObject({ ok: true })
    expect(app.view.sharing.card).toBeNull()
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])
    expect(await dispatch(routes, 'card.save', { kind: 'private', png: Uint8Array.from([1, 2, 3]) })).toEqual({ ok: false, error: 'This is not a PNG picture' })
    expect(await dispatch(routes, 'card.save', { kind: 'private', png })).toEqual({ ok: true, value: { path } })
    expect(Uint8Array.from(readFileSync(path))).toEqual(png)
  })
})

describe('Recovery and content of the links', () => {
  test('the phrase alone brings the links back, a viewer does not learn the other links', async () => {
    const { app, chain, platform } = await sharedApp()
    const id = await app.share.create('Auditor', PASSWORD)
    const closed = await app.share.create('Partner', PASSWORD)
    const url = await app.share.reveal(id, PASSWORD)
    await app.share.close(closed, PASSWORD)
    await app.share.setPublic({ enabled: true, password: PASSWORD, confirmation: 'Test Treasury' })

    const restored = createApp(chain, platform)
    await restore(restored)
    await restored.platform.discover(PASSWORD)
    await restored.share.refresh()
    expect(restored.view.sharing.links).toEqual(app.view.sharing.links)
    expect(restored.view.sharing.public).toEqual(app.view.sharing.public)
    expect(await restored.share.reveal(id, PASSWORD)).toBe(url)
    await restored.share.close(id, PASSWORD)
    await expect(visit(chain, platform, url)).rejects.toThrow(/closed this link/)
    // The first installation learns it
    await app.share.refresh()
    expect(app.view.sharing.links).toEqual([])

    const viewer = await visit(chain, platform, app.view.sharing.public?.url ?? '')
    await viewer.share.refresh()
    expect(viewer.view.sharing.links).toEqual([])
  })

  test('nothing published or shown can sign, and the renderer gets no key', async () => {
    const { app, platform } = await sharedApp()
    const id = await app.share.create('Auditor', PASSWORD)
    await app.share.setPublic({ enabled: true, password: PASSWORD, confirmation: 'Test Treasury' })
    const { keys, dash, ndk } = app.context
    const seed = keys.mnemonicToSeed(MNEMONIC, '')
    const signing = [
      seed, dash.keys.identityKey(seed, 'testnet', 0, 0), dash.keys.identityKey(seed, 'testnet', 0, 2), ndk.deriveKey(seed, 'share-management', 'testnet'),
      ...[0, 1].flatMap(account => [dash.keys.privateKey(seed, 'testnet', `m/44'/1'/${account}'`), dash.keys.privateKey(seed, 'testnet', `m/44'/1'/${account}'/0/0`)])
    ].map(hex)
    const secret = Buffer.from(code(await app.share.reveal(id, PASSWORD)).slice(2), 'base64url').toString('hex')
    const opened = app.workspace.records.map(({ data }) => JSON.stringify(data)).join() + platform.shares.flatMap(({ properties }) => Object.values(properties).map(hex)).join()
    expect(signing.concat(secret).filter(key => opened.includes(key))).toEqual([])

    const shown = JSON.stringify(app.view, (_, value) => typeof value === 'bigint' ? value.toString() : value)
    expect(shown).not.toContain('accountKey')
    expect([secret, app.workspace.metadataKey, app.workspace.sharing.key ?? ''].filter(key => shown.includes(key))).toEqual([])
    const accountKey = app.context.recordsOf(app.workspace, 'project')[0].data.accountKey ?? ''
    expect(Buffer.from(accountKey, 'base64url')[0]).toBeOneOf([2, 3])
    expect(dash.keys.accountXpubOf(accountKey, 'testnet').length).toBe(app.workspace.xpubs[1].length)
  })

  test('the long link still works, and learns about new projects too', async () => {
    const { app, chain, platform } = await sharedApp()
    const url = await app.share.viewLink(PASSWORD)
    expect((await visit(chain, platform, url)).view.totals.balance).toBe(app.view.totals.balance)
    expect(platform.shares.length).toBe(0)
    expect(app.context.recordsOf(app.workspace, 'project')[0].data.accountKey).toBeUndefined()
    await app.share.create('Auditor', PASSWORD)

    for (const name of ['B', 'C', 'D', 'E']) {
      await app.metadata.createProject({ name, description: '', website: '' })
    }

    await app.share.prepareRecords()
    await app.platform.synchronize()
    const viewer = await visit(chain, platform, url)
    expect(viewer.workspace.xpubs.filter(xpub => xpub != null).length).toBe(6)
  })
})
