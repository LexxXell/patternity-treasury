import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { loadRecords, openSession } from '../src/viewer/access'
import { findLookalike } from '../src/shared/lookalike'
import { createApp, PASSWORD, registeredApp, restore } from './fakes'

const ADDRESS = 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U'
const OTHER = 'yXMdWkpWrn2zhc8a4npbL3k5Ya8wBKAkSS'
const bob = { name: 'Bob the builder', address: ADDRESS, note: 'Invoices by mail' }

const names = (app: { view: { contacts: Array<{ name: string }> } }): string[] => app.view.contacts.map(({ name }) => name)

async function published () {
  const base = await registeredApp()
  const id = await base.app.metadata.saveContact(null, bob)
  await base.app.platform.synchronize()

  return { ...base, id }
}

describe('Contacts', () => {
  test('are checked when they are saved', async () => {
    const { app } = await registeredApp()
    await expect(app.metadata.saveContact(null, { ...bob, address: 'XdAUmwtig27HBG6WfYyHAzP8n6XC9jESEw' })).rejects.toThrow()
    await expect(app.metadata.saveContact(null, { ...bob, address: `${ADDRESS.slice(0, -1)}V` })).rejects.toThrow()
    await expect(app.metadata.saveContact(null, { ...bob, address: app.context.derive(app.workspace, 0, 1, 3) })).rejects.toThrow(/your own/)
    const id = await app.metadata.saveContact(null, bob)
    await expect(app.metadata.saveContact(null, { ...bob, name: 'Another' })).rejects.toThrow(/already saved as “Bob the builder”/)
    await expect(app.metadata.saveContact(null, { ...bob, name: 'BOB the builder', address: OTHER })).rejects.toThrow(/this name already exists/)
    await expect(app.metadata.saveContact('no such id', bob)).rejects.toThrow(/not found/)

    expect(await app.metadata.saveContact(id, { ...bob, name: 'Bob' })).toBe(id)
    const moved = await app.metadata.saveContact(id, { ...bob, address: OTHER })
    expect(moved).not.toBe(id)
    expect(app.view.contacts).toMatchObject([{ id: moved, address: OTHER, name: 'Bob the builder' }])
    await app.metadata.removeContact(moved)
    // Nothing was published, so nothing is left to publish
    expect(app.workspace.records.filter(({ kind }) => kind === 'contact')).toEqual([])
  })

  test('come back with the recovery phrase', async () => {
    const { chain, platform } = await published()
    const restored = createApp(chain, platform)
    await restore(restored)
    await restored.platform.discover(PASSWORD)
    expect(restored.view.contacts).toMatchObject([{ ...bob, dirty: false }])
    expect(restored.view.platform.lastError).toBeNull()
  })

  test('are not readable with a view link of any kind', async () => {
    const { app, chain, platform } = await published()
    const link = await app.share.reveal(await app.share.create('Auditor', PASSWORD), PASSWORD)
    await app.share.setPublic({ enabled: true, password: PASSWORD, confirmation: app.view.treasury.name })

    for (const url of [link, app.view.sharing.public?.url as string, await app.share.viewLink(PASSWORD)]) {
      const viewer = createApp(chain, platform, { readOnly: true })
      const session = await openSession(viewer.context, url.slice(url.indexOf('#')))
      await loadRecords(viewer.context, viewer.platform)
      const view = viewer.context.view(session)
      expect(view.contacts).toEqual([])
      expect(view.contactsLocked).toBe(false)
      // A closed record is not an error for the guest
      expect(view.platform.lastError).toBeNull()
      expect(JSON.stringify(session.workspace, (_, value: unknown) => typeof value === 'bigint' ? String(value) : value)).not.toMatch(/Bob|yjSvwy/)
    }

    const { contactKey, metadataKey } = app.workspace
    expect(contactKey).toMatch(/^[0-9a-f]{64}$/)
    expect(contactKey).not.toBe(metadataKey)
    expect(JSON.stringify(app.view, (_, value: unknown) => typeof value === 'bigint' ? String(value) : value)).not.toContain(contactKey)
  })

  test('refuse a record under the key of the links', async () => {
    const { app, id } = await published()
    const { cipher } = app.context
    const place = app.context.payloadContext(app.workspace, id)
    const key = Buffer.from(app.workspace.contactKey as string, 'hex')
    const payload = cipher.encrypt(key, place, 'contact', { ...bob, createdAt: 1 })
    expect(cipher.isOwnerPayload(payload)).toBe(true)
    expect(() => cipher.decrypt(Buffer.from(app.workspace.metadataKey, 'hex'), place, payload)).toThrow(/can not be decrypted/)
    // The version is authenticated
    expect(() => cipher.decrypt(key, place, Uint8Array.from([1, ...payload.slice(1)]))).toThrow(/can not be decrypted/)
    // The length says nothing about an ordinary name
    expect(cipher.encrypt(key, place, 'contact', { ...bob, name: 'B', note: '', createdAt: 1 }).length).toBe(payload.length)
  })

  test('removed ones stay removed everywhere, and can be saved again', async () => {
    const { app, chain, platform, id } = await published()
    const second = createApp(chain, platform)
    await restore(second)
    await second.platform.discover(PASSWORD)
    expect(names(second)).toEqual(['Bob the builder'])

    await app.metadata.removeContact(id)
    expect(names(app)).toEqual([])
    expect(app.view.platform.pending).toMatchObject([{ kind: 'contact', title: 'Removed contact' }])
    await app.platform.synchronize()
    await second.platform.pull()
    expect(names(second)).toEqual([])
    expect(await app.metadata.saveContact(null, bob)).toBe(id)
    await app.platform.synchronize()
    await second.platform.pull()
    expect(names(second)).toEqual(['Bob the builder'])
  })

  test('a workspace of an earlier version gets the key with the next password', async () => {
    const { app, chain, platform } = await published()
    const old = createApp(chain, platform)
    await restore(old)
    old.workspace.contactKey = null
    await old.platform.discover(PASSWORD)
    const before = names(old)
    await old.platform.unlock(PASSWORD)
    await old.platform.pull()
    expect([before, names(old), old.view.contactsLocked]).toEqual([[], ['Bob the builder'], false])
    expect(old.workspace.contactKey).toBe(app.workspace.contactKey)
  })

  test('are not written to the disk in the open', async () => {
    const { app } = await published()
    const { store, session } = app.context
    expect(readFileSync(join(store.treasuryDir(session?.id as string), 'workspace.enc')).toString('latin1')).not.toMatch(/Bob|yjSvwy/)
  })

  test('an address made to look like a known one is noticed', () => {
    const known = [{ address: ADDRESS, name: 'Bob' }]
    expect(findLookalike('yjSvAAAAAAAAAAAAAAAAAAAAAAAAAAAv5U', known)?.name).toBe('Bob')
    expect(findLookalike(ADDRESS, known)).toBeUndefined()
    expect(findLookalike(OTHER, known)).toBeUndefined()
    // Saved on purpose, so it is known itself
    expect(findLookalike('yjSvAAAAAAAAAAAAAAAAAAAAAAAAAAAv5U', [...known, { address: 'yjSvAAAAAAAAAAAAAAAAAAAAAAAAAAAv5U', name: 'Eve' }])).toBeUndefined()
  })
})
