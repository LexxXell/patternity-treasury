import { describe, expect, test, vi } from 'vitest'
import { type App, createApp, freshApp, fundReserve, PASSWORD, registeredApp } from './fakes'

const OUTSIDE = 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U'
const RESERVE = { projectIds: [null], addressIds: [] }

async function pay (app: App, recipient: string, amount: bigint): Promise<bigint> {
  const { id, fee } = await app.core.prepareSend({ source: RESERVE, recipient, amount, allowMixing: false, note: 'Lunch', category: '' })
  expect(await app.core.confirmSend(id, PASSWORD)).toBe('sent')

  return fee
}

describe('A payment the data source does not show yet', () => {
  test('leaves the balance of the sender at once, before any refresh', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    const fee = await pay(app, OUTSIDE, 30_000_000n)

    expect(app.view.totals).toMatchObject({ balance: 70_000_000n - fee, sent: 30_000_000n, fees: fee })
    expect(app.view.transactions[0]).toMatchObject({ direction: 'outgoing', amount: 30_000_000n, note: 'Lunch', height: null })
    expect(app.view.addresses.reduce((sum, { balance }) => sum + balance, 0n)).toBe(70_000_000n - fee)
    expect(app.view.core.settling).toBe(true)

    await app.core.refresh()
    expect(app.view.totals.balance).toBe(70_000_000n - fee)
    expect(app.view.transactions).toHaveLength(2)
    expect(app.view.core.settling).toBe(false)
  })

  test('is not counted twice when the recipient has it and the sender still has the coins', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    const projectId = await app.metadata.createProject({ name: 'DashABC', description: '', website: '' })
    await app.metadata.createAddress({ projectId, purpose: 'Other', label: 'Main', description: '' })
    const recipient = app.view.addresses.find(address => address.projectId === projectId)?.address as string
    // What the user saw: the source is behind for every address but the one of the recipient
    chain.lagging = (txid, address) => txid === chain.broadcasts[0] && address !== recipient
    const fee = await pay(app, recipient, 30_000_000n)
    await app.core.refresh()

    expect(app.workspace.core.utxos.reduce((sum, { amount }) => sum + amount, 0n)).toBe(130_000_000n)
    expect(app.view.totals.balance).toBe(100_000_000n - fee)
    expect(app.view.reserve.balance).toBe(70_000_000n - fee)
    expect(app.view.projects[0].totals).toMatchObject({ balance: 30_000_000n, transfersIn: 30_000_000n })
    expect(app.view.core.settling).toBe(true)

    chain.lagging = () => false
    chain.mine()
    await app.core.refresh()
    expect(app.view.reserve.balance).toBe(70_000_000n - fee)
    expect(app.view.core.settling).toBe(false)
  })

  test('several payments in a row, and what was spent since from another computer', async () => {
    const { app, chain, platform } = await freshApp()
    await fundReserve(app, chain)
    await fundReserve(app, chain)
    chain.lagging = txid => chain.broadcasts.includes(txid)
    const first = await pay(app, OUTSIDE, 30_000_000n)
    const second = await pay(app, OUTSIDE, 10_000_000n)
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(160_000_000n - first - second)
    expect(app.view.transactions).toHaveLength(4)

    chain.lagging = () => false
    chain.mine()
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(160_000_000n - first - second)
    const { app: other } = await freshApp(chain, platform)
    const third = await pay(other, OUTSIDE, 90_000_000n)
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(70_000_000n - first - second - third)
  })

  test('comes back to the balance when the network dropped it or the answer is not known', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    chain.mode = 'reject'
    const { id } = await app.core.prepareSend({ source: RESERVE, recipient: OUTSIDE, amount: 30_000_000n, allowMixing: false, note: '', category: '' })
    expect(await app.core.confirmSend(id, PASSWORD)).toBe('unknown')
    expect(app.view.totals.balance).toBe(100_000_000n)
    await app.core.discardSend(id)

    chain.mode = 'accept'
    chain.lagging = txid => chain.broadcasts.includes(txid)
    await pay(app, OUTSIDE, 30_000_000n)
    expect(app.view.totals.balance).toBeLessThan(70_000_000n)
    vi.useFakeTimers({ now: Date.now() + 16 * 60_000, toFake: ['Date'] })

    try {
      expect(app.view.core.settling).toBe(false)
      await app.core.refresh()
      expect(app.view.sends.at(-1)?.status).toBe('unknown')
      expect(app.view.totals.balance).toBe(100_000_000n)
    } finally {
      vi.useRealTimers()
    }
  })

  test('is kept over a restart, and payments of earlier versions still open', async () => {
    const { app, chain, platform } = await freshApp()
    await fundReserve(app, chain)
    chain.lagging = txid => chain.broadcasts.includes(txid)
    const fee = await pay(app, OUTSIDE, 30_000_000n)
    const [{ id }] = (await app.context.state()).treasuries
    await app.treasury.close()
    const again = createApp(chain, platform, { root: app.context.store.root })
    await again.treasury.open(id, PASSWORD)
    expect(again.view.totals.balance).toBe(70_000_000n - fee)

    delete again.workspace.sends[0].entry
    expect(again.view.totals.balance).toBe(100_000_000n)
  })

  test('the same for a conversion to credits, and for a P2SH recipient', async () => {
    const { app, chain } = await registeredApp()
    const before = app.view.totals.balance
    chain.lagging = txid => chain.broadcasts.slice(-1).includes(txid)
    // The network has it, but it is not locked yet
    await expect(app.platform.topUp({ password: PASSWORD, amount: 10_000_000n, source: RESERVE })).rejects.toThrow(/did not lock/)
    const converted = app.view.totals.balance
    expect(converted).toBeLessThanOrEqual(before - 10_000_000n)
    chain.lagging = () => false
    chain.mine()
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(converted)

    const script = '8eWno35qstiGFgLAjGAcAAKK3xYijokhhY'
    await pay(app, script, 1_000_000n)
    expect(app.view.transactions[0].counterparties).toEqual([{ address: script, amount: 1_000_000n }])
  })
})
