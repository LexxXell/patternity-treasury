import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { FUNDING_TYPES, fundingType, type FundingType } from '../src/shared/funding'
import { loadRecords, openSession } from '../src/viewer/access'
import { type App, createApp, freshApp, fundReserve, PASSWORD, registeredApp, restore } from './fakes'

const HASH = 'ab'.repeat(32)
const blank = { proposalHash: '', url: '', description: '', archived: false }

/** What version 0.4.1 wrote and still demands of a record */
const LEGACY = z.looseObject({ projectId: z.string().nullable(), addressId: z.string().nullable(), name: z.string(), proposalHash: z.string(), url: z.string(), description: z.string(), archived: z.boolean(), createdAt: z.number() })

async function withAddress (app: App, name: string, purpose: string = 'Donations') {
  const projectId = await app.metadata.createProject({ name, description: '', website: '' })
  const addressId = await app.metadata.createAddress({ projectId, purpose, label: `${name} main`, description: '' })
  const address = app.view.addresses.find(({ id }) => id === addressId)?.address as string

  return { projectId, addressId, address }
}

describe('Funding sources', () => {
  test('a published proposal of an earlier version opens as a Dash DAO source and is not published again', async () => {
    const { app, chain, platform } = await registeredApp()
    const { projectId, addressId, address } = await withAddress(app, 'DashABC')
    const legacy = { projectId, addressId, name: 'January', proposalHash: HASH, url: 'https://www.dashcentral.org/p/dashabc', description: 'Text', archived: false, createdAt: 5 }
    app.context.putRecord(app.workspace, 'proposal', 'cd'.repeat(32), legacy)
    await app.platform.synchronize()
    chain.fund(address, 7_000_000n)

    const restored = createApp(chain, platform)
    await restore(restored)
    await restored.platform.discover(PASSWORD)
    await restored.core.refresh()
    expect(restored.view.fundingSources).toMatchObject([{ ...legacy, type: 'dao', received: 7_000_000n, dirty: false }])
    expect(restored.view.totals.receivedBy.dao).toBe(7_000_000n)
    expect(restored.view.platform.pending).toEqual([])
    // Byte for byte what was published
    expect(restored.context.recordsOf(restored.workspace, 'proposal')[0].data).toEqual(legacy)
  })

  test('every type is published in a form that earlier versions read, and comes back', async () => {
    const { app, chain, platform } = await registeredApp()
    const { projectId } = await withAddress(app, 'EngiScrolls')

    for (const type of Object.keys(FUNDING_TYPES) as FundingType[]) {
      await app.metadata.saveFundingSource(null, { ...blank, projectId, addressId: null, type, name: type })
    }

    await app.platform.synchronize()
    expect(app.context.recordsOf(app.workspace, 'proposal').every(({ data }) => LEGACY.safeParse(data).success)).toBe(true)

    const viewer = createApp(chain, platform, { readOnly: true })
    const link = await app.share.viewLink(PASSWORD)
    const session = await openSession(viewer.context, link.slice(link.indexOf('#')))
    await loadRecords(viewer.context, viewer.platform)
    expect(viewer.context.view(session).fundingSources.map(({ type, name }) => [type, name]).sort()).toEqual(Object.keys(FUNDING_TYPES).map(type => [type, type]).sort())
  })

  test('a project has several sources, each counts what came to its address', async () => {
    const { app, chain } = await freshApp()
    const { projectId, addressId, address } = await withAddress(app, 'Patternity')
    const second = await app.metadata.createAddress({ projectId, purpose: 'Other', label: 'Client', description: '' })
    const clientAddress = app.view.addresses.find(({ id }) => id === second)?.address as string
    const grant = await app.metadata.saveFundingSource(null, { ...blank, projectId, addressId, type: 'grant', name: 'Foundation' })
    await app.metadata.saveFundingSource(null, { ...blank, projectId, addressId: second, type: 'client', name: 'Shop' })
    const txid = chain.fund(address, 5_000_000n)
    chain.fund(clientAddress, 2_000_000n)
    chain.fund(clientAddress, 1_000_000n)
    await app.core.refresh()

    const received = (): Record<string, bigint | null> => Object.fromEntries(app.view.fundingSources.map(({ name, received }) => [name, received]))
    expect(received()).toEqual({ Foundation: 5_000_000n, Shop: 3_000_000n })
    expect(app.view.totals).toMatchObject({ received: 8_000_000n, receivedBy: { grant: 5_000_000n, client: 3_000_000n, donation: 0n, dao: 0n } })

    // The user knows better than the address
    await app.metadata.saveTxNote({ txid, note: '', category: 'Donation', projectId: null })
    expect(app.view.totals.receivedBy).toMatchObject({ grant: 0n, donation: 5_000_000n })

    // A second source at the same address is refused, whatever became of the first one
    const angel = { ...blank, projectId, addressId: second, type: 'investment' as const, name: 'Angel' }
    await expect(app.metadata.saveFundingSource(null, angel)).rejects.toThrow(/already belongs to the funding source “Shop”/)
    await expect(app.metadata.saveFundingSource(grant, { ...angel, name: 'Foundation' })).rejects.toThrow(/already belongs/)

    // Earlier versions allowed it. The money is still counted once, and the way out is an address of its own
    app.context.putRecord(app.workspace, 'proposal', 'ef'.repeat(32), { ...angel, createdAt: 1 })
    expect(received()).toEqual({ Foundation: 5_000_000n, Shop: null, Angel: null })
    expect(app.view.totals).toMatchObject({ received: 8_000_000n, receivedBy: { client: 0n, investment: 0n, other: 3_000_000n } })

    await app.metadata.saveFundingSource('ef'.repeat(32), { ...angel, name: 'Angels' })
    await app.metadata.saveFundingSource('ef'.repeat(32), { ...angel, addressId: 'new' })
    expect(received()).toEqual({ Foundation: 5_000_000n, Shop: 3_000_000n, Angel: 0n })

    // Only an edit marks it, and nothing of the record is lost
    await app.metadata.saveFundingSource(grant, { ...blank, projectId, addressId, type: 'dao', name: 'Foundation', proposalHash: HASH })
    expect(app.view.fundingSources.find(({ id }) => id === grant)).toMatchObject({ type: 'dao', proposalHash: HASH })
  })

  test('a new address is created together with its source, or not at all', async () => {
    const { app, chain } = await freshApp()
    const { projectId, addressId } = await withAddress(app, 'DashABC')
    const input = { ...blank, projectId, addressId: 'new' as const, type: 'grant' as const, name: 'Foundation' }
    await expect(app.metadata.saveFundingSource(null, { ...input, description: 'Ж'.repeat(20_000) })).rejects.toThrow()
    expect(app.view.addresses).toHaveLength(1)

    await app.metadata.saveFundingSource(null, input)
    const [source] = app.view.fundingSources
    const address = app.view.addresses.find(({ id }) => id === source.addressId)
    expect(source.addressId).not.toBe(addressId)
    expect(address).toMatchObject({ projectId, label: 'Foundation', purpose: 'Grant', index: 1 })
    chain.fund(address?.address as string, 2_000_000n)
    await app.core.refresh()
    expect(app.view.fundingSources[0].received).toBe(2_000_000n)
  })

  test('internal funding counts what other projects moved, not what came from outside', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    const { projectId, addressId, address } = await withAddress(app, 'DashABC')
    await app.metadata.saveFundingSource(null, { ...blank, projectId, addressId, type: 'internal', name: 'From the reserve' })
    const { id } = await app.core.prepareSend({ source: { projectIds: [null], addressIds: [] }, recipient: address, amount: 4_000_000n, allowMixing: false, note: '', category: '' })
    await app.core.confirmSend(id, PASSWORD)
    chain.fund(address, 1_000_000n)
    chain.mine()
    await app.core.refresh()

    expect(app.view.fundingSources[0].received).toBe(4_000_000n)
    expect(app.view.projects[0].totals).toMatchObject({ transfersIn: 4_000_000n, received: 1_000_000n, receivedBy: { internal: 0n, donation: 1_000_000n } })
  })

  test('an address of another project is refused, an unknown source and a later type are handled', async () => {
    const { app } = await freshApp()
    const a = await withAddress(app, 'A')
    const b = await withAddress(app, 'B')
    const input = { ...blank, projectId: a.projectId, addressId: b.addressId, type: 'grant' as const, name: 'X' }
    await expect(app.metadata.saveFundingSource(null, input)).rejects.toThrow(/another project/)
    await expect(app.metadata.saveFundingSource('nothing', { ...input, addressId: null })).rejects.toThrow(/not found/)
    expect(['grant', undefined, 'crowdfunding', 'toString'].map(fundingType)).toEqual(['grant', 'dao', 'other', 'other'])
  })

  test('the report names the sources of one project only', async () => {
    const { app } = await freshApp()
    const a = await withAddress(app, 'Secret Lab')
    const b = await withAddress(app, 'DashABC')
    await app.metadata.saveFundingSource(null, { ...blank, projectId: a.projectId, addressId: a.addressId, type: 'investment', name: 'Quiet investor' })
    await app.metadata.saveFundingSource(null, { ...blank, projectId: b.projectId, addressId: b.addressId, type: 'dao', name: 'January', proposalHash: HASH })
    await app.core.refresh()
    const { csv } = app.exports.report('funding', { projectId: b.projectId })
    expect(csv).toContain(`January,Dash DAO Proposal,DashABC,${b.address},0.00000000,${HASH}`)
    expect(csv).not.toMatch(/Secret|Quiet/)
    expect(app.exports.report('funding', {}).csv.trim().split('\r\n')).toHaveLength(3)
  })
})

describe('Wallets', () => {
  test('one wallet per blockchain, its accounts are the projects and the reserve', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    const { projectId, address } = await withAddress(app, 'DashABC')
    chain.fund(address, 3_000_000n)
    await app.core.refresh()
    const [wallet, ...others] = app.view.wallets
    expect(others).toEqual([])
    expect(wallet).toMatchObject({ asset: { chain: 'dash', symbol: 'DASH', decimals: 8 }, balance: app.view.totals.balance })
    expect(wallet.accounts).toMatchObject([{ projectId: null, path: "m/44'/1'/0'" }, { projectId, path: "m/44'/1'/1'", balance: 3_000_000n, addressCount: 1 }])
    expect(wallet.accounts.reduce((sum, { balance }) => sum + balance, 0n)).toBe(wallet.balance)
  })
})
