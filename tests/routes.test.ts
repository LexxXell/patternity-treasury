import { describe, expect, test } from 'vitest'
import { createRoutes, dispatch, isWebsite, type Desktop } from '../src/main/routes'
import { fundReserve, freshApp, PASSWORD } from './fakes'

const TXID = 'ab'.repeat(32)

async function setup () {
  const opened: string[] = []
  const desktop: Desktop = { pickSavePath: async () => null, pickOpenPath: async () => null, openExternal: async url => { opened.push(url) } }
  const fresh = await freshApp()

  return { ...fresh, opened, routes: createRoutes(fresh.app.context, desktop) }
}

describe('Messages of the renderer', () => {
  test('unknown channels and malformed input never reach a controller', async () => {
    const { routes, app } = await setup()

    for (const channel of ['toString', '__proto__', 'constructor', 'treasury.export', null, 5]) {
      expect(await dispatch(routes, channel, null)).toEqual({ ok: false, error: 'Unknown operation' })
    }

    const invalid: Array<[string, unknown]> = [
      ['project.create', { name: '', description: '', website: '' }],
      ['project.create', { name: 'A', description: '', website: 'javascript:alert(1)' }],
      ['project.create', { name: 'A', description: '', website: '', accountIndex: 3 }],
      ['treasury.open', { id: 'x', password: 5 }],
      ['treasury.updateSettings', { autoLockMinutes: 0, hideOnLock: false, dustLimit: 0n, showPrice: true }],
      ['treasury.updateSettings', { autoLockMinutes: 5, hideOnLock: false, dustLimit: 100_000_000n, showPrice: true }],
      ['txNote.save', { txid: 'xyz', note: '', category: '', projectId: null }],
      ['send.prepare', { source: { projectIds: [], addressIds: [] }, recipient: 'x', amount: 1n, allowMixing: false, note: '', category: '' }]
    ]

    for (const [channel, input] of invalid) {
      expect(await dispatch(routes, channel, input)).toMatchObject({ ok: false })
    }

    expect(app.workspace.records).toHaveLength(1)
    expect(await dispatch(routes, 'treasury.open', { id: '../../etc', password: PASSWORD })).toEqual({ ok: false, error: 'Unknown treasury' })
  })

  test('opens only explorer pages and https sites', async () => {
    const { routes, opened } = await setup()
    await dispatch(routes, 'app.openLink', { kind: 'transaction', value: TXID })
    await dispatch(routes, 'app.openLink', { kind: 'website', value: 'https://patternity.dev' })
    expect(await dispatch(routes, 'app.openLink', { kind: 'website', value: 'file:///etc/passwd' })).toMatchObject({ ok: false })
    expect(await dispatch(routes, 'app.openLink', { kind: 'transaction', value: '../x' })).toMatchObject({ ok: false })
    expect(opened).toEqual([`https://testnet.dashscan.io/transactions/${TXID}`, 'https://patternity.dev/'])
    expect(isWebsite('https://user:pass@site.com')).toBe(false)
  })

  test('the contract is registered only after typing the network', async () => {
    const { routes } = await setup()
    expect(await dispatch(routes, 'platform.registerContract', { confirmation: 'mainnet' })).toMatchObject({ ok: false, error: expect.stringContaining('Type the name') })
  })

  test('a payment goes through the same border', async () => {
    const { routes, app, chain } = await setup()
    await fundReserve(app, chain)
    const input = { source: { projectIds: [null], addressIds: [] }, recipient: 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U', amount: 1_000_000n, allowMixing: false, note: '', category: '' }
    const prepared = await dispatch(routes, 'send.prepare', input) as { ok: true, value: { id: string } }
    expect(await dispatch(routes, 'send.confirm', { id: prepared.value.id, password: PASSWORD })).toEqual({ ok: true, value: 'sent' })
  })
})
