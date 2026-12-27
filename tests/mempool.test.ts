import { describe, expect, test } from 'vitest'
import { createApp, FakeChain, FakePlatform, PASSWORD, restore } from './fakes'

const RESERVE = { projectIds: [null], addressIds: [] }
const OUTSIDE = 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U'

/** Two installations of one treasury, only the first one pays */
async function setup () {
  const chain = new FakeChain()
  const [payer, viewer] = [createApp(chain, new FakePlatform()), createApp(chain, new FakePlatform())]

  for (const app of [payer, viewer]) {
    await restore(app)
    await app.platform.discover(PASSWORD)
    await app.platform.startEmpty('Mempool')
  }

  const pay = async (amount: bigint, recipient = OUTSIDE): Promise<void> => {
    const { id } = await payer.core.prepareSend({ source: RESERVE, recipient, amount, allowMixing: false, note: '', category: '' })
    await payer.core.confirmSend(id, PASSWORD)
  }

  return { chain, payer, viewer, pay, address: payer.context.derive(payer.workspace, 0, 0, 0) }
}

const seen = (app: ReturnType<typeof createApp>): string[] => app.view.transactions.map(({ txid }) => txid).sort()

describe('coins that arrive and leave before the next block', () => {
  test('the receipt stays in the history on every computer', async () => {
    const { chain, payer, viewer, pay, address } = await setup()
    const received = chain.fund(address, 100_000_000n, false)
    await payer.core.refresh()
    await pay(40_000_000n)

    for (const app of [payer, viewer]) {
      await app.core.refresh()
      expect(seen(app)).toContain(received)
      expect(seen(app)).toHaveLength(2)
      expect(app.view.totals.received).toBe(100_000_000n)
      expect(app.view.core.warning).toBeNull()
    }

    const { balance } = viewer.view.totals
    chain.mine()
    await viewer.core.refresh()
    expect(viewer.view.totals.balance).toBe(balance)
    expect(seen(viewer)).toHaveLength(2)
  })

  test('a chain of payments is followed back to its beginning', async () => {
    const { chain, payer, viewer, pay, address } = await setup()
    chain.fund(address, 100_000_000n, false)
    await payer.core.refresh()

    for (const amount of [10_000_000n, 20_000_000n, 30_000_000n]) {
      await pay(amount)
      await payer.core.refresh()
    }

    await viewer.core.refresh()
    expect(seen(viewer)).toEqual(chain.txs.map(({ txid }) => txid).sort())
    expect(seen(payer)).toEqual(seen(viewer))
    expect(viewer.view.totals.received).toBe(100_000_000n)
  })

  test('a receipt seen before is not lost when all of it is paid out', async () => {
    const { chain, payer, viewer, pay, address } = await setup()
    chain.fund(address, 100_000_000n, false)
    await payer.core.refresh()
    await viewer.core.refresh()
    await pay(100_000_000n - 300n)

    for (const app of [payer, viewer]) {
      await app.core.refresh()
      expect(app.view.totals.balance).toBe(0n)
      expect(seen(app)).toHaveLength(2)
    }
  })

  test('unused addresses cost no request', async () => {
    const { chain, payer } = await setup()
    await payer.core.refresh()
    expect(chain.requests).toBe(0)
  })
})
