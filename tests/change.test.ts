import { describe, expect, test } from 'vitest'
import { createApp, PASSWORD, registeredApp, restore } from './fakes'

const EXTERNAL = 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U'

async function setup () {
  const base = await registeredApp()
  const { app, chain } = base
  const id = await app.metadata.createProject({ name: 'Open', description: '', website: '' })
  const issue = async (label: string): Promise<string> => {
    const address = await app.metadata.createAddress({ projectId: id, purpose: 'Donations', label, description: '' })

    return app.view.addresses.find(item => item.id === address)?.address as string
  }
  const [small, large] = [await issue('Small'), await issue('Large')]
  chain.fund(small, 3_000_000n)
  chain.fund(large, 5_000_000n)
  await app.core.refresh()
  const prepare = async (amount: bigint, recipient: string = EXTERNAL, projectIds: Array<string | null> = [id]) =>
    await app.core.prepareSend({ source: { projectIds, addressIds: [] }, recipient, amount, allowMixing: projectIds.length > 1, note: '', category: '' })

  return { ...base, id, small, large, prepare }
}

describe('Change to the same address', () => {
  test('is off by default, and only the master password turns it on', async () => {
    const { app, id, prepare } = await setup()
    const usual = await prepare(1_000_000n)
    expect(usual.changeToSource).toBe(false)
    expect(app.context.owned(app.workspace).get(usual.changeAddress as string)).toMatchObject({ projectId: id, branch: 1 })

    await app.treasury.setPin(PASSWORD, '2580', null)
    await expect(app.metadata.setChange(id, true, '2580')).rejects.toThrow(/master password/)
    await expect(app.metadata.setChange(id, true, 'wrong password')).rejects.toThrow(/Master password is wrong/)
    expect((await prepare(1_000_000n)).changeToSource).toBe(false)
    await app.metadata.setChange(id, true, PASSWORD)
    expect((await prepare(1_000_000n)).changeToSource).toBe(true)

    // An edit of the texts keeps it, and it is turned off without a password
    await app.metadata.updateProject(id, { name: 'Renamed', description: '', website: '', archived: false })
    expect(app.view.projects[0].changeToSource).toBe(true)
    await app.metadata.setChange(id, false, '')
    expect((await prepare(1_000_000n)).changeToSource).toBe(false)
  })

  test('returns to the address that paid most, and takes no new index', async () => {
    const { app, chain, id, small, large, prepare } = await setup()
    await app.metadata.setChange(id, true, PASSWORD)
    const next = app.workspace.nextIndex['1/1']
    const preview = await prepare(6_000_000n)
    expect(preview.inputs.map(({ address }) => address).sort()).toEqual([small, large].sort())
    expect(preview.changeAddress).toBe(large)
    expect(await app.core.confirmSend(preview.id, PASSWORD)).toBe('sent')
    chain.mine()
    await app.core.refresh()
    expect(app.workspace.nextIndex['1/1']).toBe(next)
    expect(app.view.addresses.find(({ address }) => address === large)?.balance).toBe(preview.change)
    expect(app.view.projects[0].totals.balance).toBe(8_000_000n - 6_000_000n - preview.fee)
    expect(app.view.transactions.find(({ txid }) => txid === app.view.sends.at(-1)?.txid)).toMatchObject({ direction: 'outgoing', amount: 6_000_000n })
  })

  test('is not counted as money that moved between own addresses', async () => {
    const { app, chain, id, prepare } = await setup()
    await app.metadata.setChange(id, true, PASSWORD)
    const other = app.context.derive(app.workspace, 0, 0, 5)
    const preview = await prepare(1_000_000n, other)
    await app.core.confirmSend(preview.id, PASSWORD)
    chain.mine()
    await app.core.refresh()
    const entry = app.view.transactions.find(({ txid }) => txid === app.view.sends.at(-1)?.txid)
    expect(entry).toMatchObject({ direction: 'internal', amount: 1_000_000n, counterparties: [{ address: other, amount: 1_000_000n }] })
  })

  test('of a combined payment stays with a project that pays', async () => {
    const { app, id, prepare } = await setup()
    await app.metadata.setChange(id, true, PASSWORD)
    // The reserve has the largest coin and pays alone, so the project chosen first gets nothing of it
    const first = await prepare(1_000_000n, EXTERNAL, [id, null])
    expect(first.inputs.every(({ project }) => project === 'Treasury reserve')).toBe(true)
    expect(app.context.owned(app.workspace).get(first.changeAddress as string)).toMatchObject({ projectId: null, branch: 1 })
    expect(first).toMatchObject({ mixesProjects: false, changeProject: 'Treasury reserve' })
    const reserve = await prepare(1_000_000n, EXTERNAL, [null, id])
    expect(app.context.owned(app.workspace).get(reserve.changeAddress as string)).toMatchObject({ projectId: null, branch: 1 })
  })

  test('comes back with the recovery phrase', async () => {
    const { app, chain, platform, id } = await setup()
    await app.metadata.setChange(id, true, PASSWORD)
    await app.platform.synchronize()
    const restored = createApp(chain, platform)
    await restore(restored)
    await restored.platform.discover(PASSWORD)
    expect(restored.view.projects[0].changeToSource).toBe(true)
  })
})
