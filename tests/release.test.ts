import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { DonationController } from '../src/main/controllers/DonationController'
import { createRoutes, dispatch } from '../src/main/routes'
import { SendModal } from '../src/renderer/src/SendModal'
import { TreasuryState } from '../src/renderer/src/lib'
import { loadRecords, openSession } from '../src/viewer/access'
import { createApp, freshApp, fundReserve, MNEMONIC, PASSWORD, registeredApp, restore, type App, type FakeChain, type FakePlatform } from './fakes'

const EXTERNAL = 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U'
const RESERVE = { projectIds: [null], addressIds: [] }
const payment = { source: RESERVE, recipient: EXTERNAL, amount: 30_000_000n, allowMixing: false, note: '', category: '' }
const project = (name: string) => ({ name, description: '', website: '' })
const offered = (app: App, projectId: string | null = null): bigint => app.core.spendable(app.workspace, { projectIds: [projectId], addressIds: [] }).reduce((sum, { amount }) => sum + amount, 0n)

function forget (chain: FakeChain, txid: string): void {
  chain.txs = chain.txs.filter(tx => tx.txid !== txid)
  chain.raw.delete(txid)
}

async function funded () {
  const setup = await freshApp()
  await fundReserve(setup.app, setup.chain)

  return setup
}

async function publish (app: App): Promise<void> {
  const reply = await dispatch(createRoutes(app.context, {} as never), 'platform.synchronize', null)

  if (!reply.ok) {
    throw new Error(reply.error)
  }
}

/** The same phrase on two computers, both ready to publish */
async function twoComputers () {
  const { app: a, chain, platform } = await registeredApp()
  await a.platform.synchronize()
  const b = createApp(chain, platform)
  await restore(b)
  await b.platform.discover(PASSWORD)
  await b.platform.unlock(PASSWORD)
  await b.core.refresh()

  return { a, b, chain, platform }
}

async function visit (chain: FakeChain, platform: FakePlatform, url: string): Promise<App> {
  const viewer = createApp(chain, platform, { readOnly: true, store: { list: async () => [], writeWorkspace: async () => {} } as never })
  await openSession(viewer.context, url)
  await loadRecords(viewer.context, viewer.platform)
  await viewer.core.refresh()

  return viewer
}

describe('Money without a project', () => {
  test('is never spent as the reserve and never mixed silently', async () => {
    const { app, chain } = await freshApp()
    const [one, two] = [1, 2].map(account => app.context.derive(app.workspace, account, 0, 0))
    chain.fund(one, 700_000n)
    chain.fund(two, 700_000n)
    await app.core.refresh()
    expect(app.view.reserve.balance).toBe(0n)
    expect(app.view.totals.balance).toBe(1_400_000n)
    expect(app.view.unassigned.map(({ id, totals }) => [id, totals.balance])).toEqual([['account:1', 700_000n], ['account:2', 700_000n]])
    await expect(app.core.prepareSend({ ...payment, amount: 1_000_000n })).rejects.toThrow(/Insufficient/)
    const both = { projectIds: ['account:1', 'account:2'], addressIds: [] }
    await expect(app.core.prepareSend({ ...payment, amount: 1_000_000n, source: both })).rejects.toThrow(/several projects/)
    const preview = await app.core.prepareSend({ ...payment, amount: 500_000n, source: { projectIds: ['account:2'], addressIds: [] } })
    expect(preview).toMatchObject({ mixesProjects: false, changeProject: 'Account 2, no project', inputs: [{ address: two, project: 'Account 2, no project' }] })
    expect(app.context.owned(app.workspace).get(preview.changeAddress as string)?.accountIndex).toBe(2)
    await app.core.confirmSend(preview.id, PASSWORD)
    expect(app.exports.report('balances', {}).csv).toContain('Account 1, no project')
    // A label for such an address does not turn it into the reserve
    await app.metadata.updateAddress(app.view.addresses.find(({ address }) => address === one)?.id as string, { label: 'Found', purpose: 'Other', description: '', archived: false })
    expect(app.view.addresses.find(({ address }) => address === one)).toMatchObject({ label: 'Found', projectId: 'account:1' })
  })
})

describe('Choosing coins', () => {
  test('the window keeps the reserve that was asked for', async () => {
    const { app, chain } = await freshApp()
    await app.metadata.createProject(project('Alpha'))
    chain.fund(app.context.derive(app.workspace, 1, 0, 0), 2_000_000n)
    await fundReserve(app, chain)
    const checked = (projectId: string | null | undefined): string => {
      const html = renderToStaticMarkup(createElement(TreasuryState.Provider, { value: app.view }, createElement(SendModal, { projectId, onClose: () => {} })))

      return html.split('<legend>Pay from</legend>')[1].split('</fieldset>')[0].split('</label>').find(label => label.includes('checked=""')) ?? ''
    }
    expect(checked(null)).toContain('Treasury reserve')
    expect(checked(undefined)).toContain('Alpha')
    // Something without money is not replaced by another project
    expect(checked('ab'.repeat(32))).toBe('')
  })

  test('an address found on the chain can be chosen, an unknown one is refused', async () => {
    const { app, chain } = await freshApp()
    const [one, two] = [0, 1].map(index => app.context.derive(app.workspace, 0, 0, index))
    chain.fund(one, 1_000_000n)
    chain.fund(two, 2_000_000n)
    await app.core.refresh()
    const id = app.view.addresses.find(({ address }) => address === two)?.id as string
    const preview = await app.core.prepareSend({ ...payment, amount: 500_000n, source: { projectIds: [null], addressIds: [id] } })
    expect(preview.inputs.map(({ address }) => address)).toEqual([two])
    await expect(app.core.prepareSend({ ...payment, amount: 500_000n, source: { projectIds: [null], addressIds: ['ab'.repeat(32)] } })).rejects.toThrow(/not known/)
  })
})

describe('A disk that fails', () => {
  test('after the broadcast is not a payment that failed', async () => {
    const { app, chain } = await funded()
    const { id } = await app.core.prepareSend(payment)
    const persist = app.context.persist.bind(app.context)
    app.context.persist = async session => {
      if (chain.broadcasts.length > 0) {
        throw new Error('disk full')
      }

      await persist(session)
    }
    expect(await app.core.confirmSend(id, PASSWORD)).toBe('unsaved')
    expect(app.view.sends).toMatchObject([{ id, status: 'sent' }])
  })

  test('before the broadcast leaves no payment behind', async () => {
    const { app, chain } = await funded()
    const { id } = await app.core.prepareSend(payment)
    const persist = app.context.persist.bind(app.context)
    app.context.persist = async () => { throw new Error('disk full') }
    await expect(app.core.confirmSend(id, PASSWORD)).rejects.toThrow(/disk full/)
    app.context.persist = persist
    expect(chain.broadcasts).toEqual([])
    expect(app.view.sends).toEqual([])
    expect(offered(app)).toBe(100_000_000n)
  })
})

describe('The balance after a payment', () => {
  test('does not count change that another computer has already spent', async () => {
    const { app, chain, platform } = await funded()
    const first = await app.core.prepareSend(payment)
    await app.core.confirmSend(first.id, PASSWORD)
    const { app: other } = await freshApp(chain, platform)
    const second = await other.core.prepareSend({ ...payment, amount: 10_000_000n })
    await other.core.confirmSend(second.id, PASSWORD)
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(second.change)
    chain.mine()
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(second.change)
  })

  test('drops a payment whose coins another transaction has taken', async () => {
    const { app, chain, platform } = await funded()
    const first = await app.core.prepareSend(payment)
    await app.core.confirmSend(first.id, PASSWORD)
    forget(chain, app.view.sends[0].txid)
    const { app: other } = await freshApp(chain, platform)
    const second = await other.core.prepareSend({ ...payment, amount: 20_000_000n })
    await other.core.confirmSend(second.id, PASSWORD)
    chain.mine()
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(second.change)
    expect(app.view.sends[0]).toMatchObject({ status: 'unknown', error: expect.stringMatching(/spent the same coins/) })
  })

  test('keeps the change that the source has not indexed although the payment is in a block', async () => {
    const { app, chain } = await funded()
    const preview = await app.core.prepareSend(payment)
    await app.core.confirmSend(preview.id, PASSWORD)
    chain.mine()
    chain.lagging = (txid, address) => chain.broadcasts.includes(txid) && address === preview.changeAddress
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(preview.change)
    expect(app.view.core.settling).toBe(true)
    chain.lagging = () => false
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(preview.change)
    expect(app.view.core.settling).toBe(false)
  })

  test('a late retry waits from the retry, and reserved coins are not offered', async () => {
    const { app, chain } = await funded()
    chain.mode = 'reject'
    const { id } = await app.core.prepareSend(payment)
    await app.core.confirmSend(id, PASSWORD)
    app.workspace.sends[0].createdAt -= 16 * 60_000
    expect(app.view.wallets[0].accounts[0]).toMatchObject({ balance: 100_000_000n, available: 0n })
    chain.mode = 'accept'
    chain.lagging = txid => chain.broadcasts.includes(txid)
    await app.core.retrySend(id)
    await app.core.refresh()
    expect(app.view.sends[0].status).toBe('sent')
    expect(app.view.core.settling).toBe(true)
  })

  test('what is offered in the window is what the selection takes', async () => {
    const { app, chain } = await funded()
    chain.fund(app.context.derive(app.workspace, 0, 0, 1), 5_000_000n, false)
    chain.txs = chain.txs.map(tx => tx.height == null ? { ...tx, instantLocked: false } : tx)
    await app.core.refresh()
    expect(app.view.wallets[0].accounts[0]).toMatchObject({ balance: 105_000_000n, available: 100_000_000n })
    expect(offered(app)).toBe(100_000_000n)
  })

  test('dust next to a payment is left out of the income as well', async () => {
    const { app, chain } = await funded()
    const address = app.context.derive(app.workspace, 0, 0, 0)
    chain.txs = chain.txs.map(tx => ({ ...tx, outputs: [...tx.outputs, { address, amount: 1_000n, index: 1 }] }))
    await app.core.refresh()
    expect(app.view.totals).toMatchObject({ balance: 100_000_000n, received: 100_000_000n, dust: 1_000n })
  })

  test('the report of an address does not change its meaning when the source catches up', async () => {
    const { app } = await funded()
    const address = app.context.derive(app.workspace, 0, 0, 0)
    const { id } = await app.core.prepareSend(payment)
    await app.core.confirmSend(id, PASSWORD)
    const { txid } = app.view.sends[0]
    const row = (): string[] => app.exports.report('transactions', { addressId: app.view.addresses.find(item => item.address === address)?.id })
      .csv.split('\r\n').find(line => line.includes(txid))?.split(',').slice(2, 5) ?? []
    const before = row()
    await app.core.refresh()
    expect(row()).toEqual(before)
  })
})

describe('A data source that errs', () => {
  test('an empty history is asked for again', async () => {
    const { app, chain } = await freshApp()
    chain.fund(app.context.derive(app.workspace, 0, 0, 0), 4_000_000n)
    chain.mine(200)
    const read = chain.transactions.bind(chain)
    chain.transactions = async () => []
    await app.core.refresh()
    expect(app.view.core.warning).toMatch(/do not agree/)
    chain.transactions = read
    await app.core.refresh()
    expect(app.view.totals.received).toBe(4_000_000n)
    expect(app.view.core.warning).toBeNull()
  })

  test('the same output under two addresses is refused, also in different steps of the scan', async () => {
    const { app, chain } = await freshApp()
    const address = app.context.derive(app.workspace, 0, 0, 0)
    chain.fund(address, 100_000_000n)
    const read = chain.utxos.bind(chain)
    chain.utxos = async addresses => addresses.length === 1 && addresses[0] !== address
      ? [{ ...(await read([address]))[0], address: addresses[0] }]
      : await read(addresses)
    await expect(app.core.refresh()).rejects.toThrow(/twice/)
    expect(app.view.totals.balance).toBe(0n)
  })

  test('an output above the end of the chain is refused, a block during the scan is not', async () => {
    const { app, chain } = await funded()
    const read = chain.utxos.bind(chain)
    chain.utxos = async addresses => (await read(addresses)).map(utxo => ({ ...utxo, height: chain.height + 2 }))
    await expect(app.core.refresh()).rejects.toThrow(/above the end/)
    let asked = 0
    chain.utxos = async addresses => (await read(addresses)).map(utxo => ({ ...utxo, height: 1001 }))
    chain.tip = async () => asked++ === 0 ? 1000 : 1001
    await app.core.refresh()
    expect(app.view.core.tip).toBe(1001)
  })

  test('one request never names the addresses of two accounts', async () => {
    const { app, chain } = await freshApp()
    const requests: string[][] = []
    const infos = chain.addressInfos.bind(chain)
    const utxos = chain.utxos.bind(chain)
    chain.addressInfos = async addresses => { requests.push(addresses); return await infos(addresses) }
    chain.utxos = async addresses => { requests.push(addresses); return await utxos(addresses) }
    await app.core.refresh()
    const accounts = new Map([0, 1, 2, 3].flatMap(account => [0, 1].flatMap(branch => Array.from({ length: 20 }, (_, index) => [app.context.derive(app.workspace, account, branch as 0 | 1, index), account] as const))))
    expect(requests.length).toBeGreaterThan(4)
    expect(requests.every(addresses => new Set(addresses.map(address => accounts.get(address))).size <= 1)).toBe(true)
  })
})

describe('A conversion that the network forgot', () => {
  async function stuck () {
    const setup = await registeredApp()
    const { app } = setup
    await expect(app.platform.topUp({ password: PASSWORD, amount: 10_000_000n, source: RESERVE })).rejects.toThrow(/did not lock/)
    const lock = app.workspace.assetLocks.at(-1)
    forget(setup.chain, lock?.txid as string)

    return { ...setup, lock: lock as NonNullable<typeof lock> }
  }

  test('is sent again with the same bytes', async () => {
    const { app, chain, lock } = await stuck()
    await expect(app.platform.discardLock(lock.id)).rejects.toThrow(/can be discarded/)
    const timer = setInterval(() => chain.mine(), 10)
    await app.platform.resumeLock(lock.id, PASSWORD).finally(() => clearInterval(timer))
    expect(chain.broadcasts.filter(txid => txid === lock.txid)).toHaveLength(2)
    expect(app.view.assetLocks.at(-1)?.status).toBe('done')
  })

  test('is released only when another transaction in a block took its coins', async () => {
    const { app, chain, platform, lock } = await stuck()
    const { app: other } = await freshApp(chain, platform)
    const { id, change } = await other.core.prepareSend({ ...payment, amount: 20_000_000n })
    await other.core.confirmSend(id, PASSWORD)
    await app.core.refresh()
    expect(app.view.assetLocks.at(-1)?.discardable).toBe(false)
    chain.mine()
    await app.core.refresh()
    expect(app.view.assetLocks.at(-1)?.discardable).toBe(true)
    await app.platform.discardLock(lock.id)
    expect(app.view.totals.balance).toBe(change)
    expect(offered(app)).toBe(change)
  })

  test('counts against the limit of the PIN together with its fee', async () => {
    const { app, chain } = await registeredApp()
    await app.treasury.setPin(PASSWORD, '4821', 5_000_000n)
    const before = app.view.totals.balance
    const timer = setInterval(() => chain.mine(), 10)
    await app.platform.topUp({ password: '4821', amount: 2_000_000n, source: RESERVE }).finally(() => clearInterval(timer))
    expect(app.view.pin.left).toBe(5_000_000n - (before - app.view.totals.balance))
    const left = app.view.pin.left as bigint
    chain.mine()
    await app.core.refresh()
    await expect(app.platform.topUp({ password: '4821', amount: left, source: RESERVE })).rejects.toThrow(/network fee/)
    expect(app.view.pin.left).toBe(left)
  })
})

describe('Recovery', () => {
  test('from the phrase alone finds money beyond the prepared accounts', async () => {
    const { app, chain, platform } = await freshApp()
    const seed = app.context.keys.mnemonicToSeed(MNEMONIC, '')

    for (let account = 0; account < 30; account++) {
      chain.fund(app.context.chain.deriveAddress(app.context.chain.accountXpub(seed, 'testnet', account), 'testnet', 0, 0), 100_000n)
    }

    const restored = createApp(chain, platform)
    await restore(restored)
    await restored.core.refresh()
    // Without the password it is at least said that the search is not complete
    expect(restored.view.core.warning).toMatch(/Only the first 24 accounts/)
    const reply = await dispatch(createRoutes(restored.context, {} as never), 'platform.discover', { password: PASSWORD })
    expect(reply.ok).toBe(true)
    expect(restored.view.totals.balance).toBe(3_000_000n)
    expect(restored.view.core.warning).toBeNull()
  })

  test('a metadata backup with many projects opens in a new installation', async () => {
    const { app, chain, platform } = await registeredApp()

    for (let index = 0; index < 23; index++) {
      await app.metadata.createProject(project(`P${index}`))
    }

    await app.platform.unlock(PASSWORD)
    const id = await app.metadata.createProject(project('Last'))
    await app.metadata.createAddress({ projectId: id, purpose: 'Grant', label: 'New', description: '' })
    const path = join(app.context.store.root, 'metadata.json')
    await app.treasury.exportMetadataBackup(path, PASSWORD)
    const { app: target } = await freshApp(chain, platform)
    await target.treasury.importMetadataBackup(path, PASSWORD)
    expect(target.view.projects).toHaveLength(24)
  })

  test('an unreadable project stays reported, and nobody takes its account', async () => {
    const { a, chain, platform } = await twoComputers()
    const id = await a.metadata.createProject(project('Hidden'))
    await publish(a)
    const document = platform.documents.find(({ recordId }) => recordId === id)
    const payload = document?.payload as Uint8Array
    Object.assign(document as object, { payload: payload.slice(0, 8) })
    const reader = createApp(chain, platform)
    await restore(reader)
    await reader.platform.discover(PASSWORD)
    await reader.core.refresh()
    await reader.platform.unlock(PASSWORD)
    await reader.treasury.updateTreasury(project('Renamed'))
    await publish(reader)
    expect(reader.view.platform).toMatchObject({ unread: 1, lastError: expect.stringMatching(/could not be read/) })
    const next = await reader.metadata.createProject(project('Next'))
    expect(reader.view.projects.find(item => item.id === next)?.accountIndex).toBe(2)
    Object.assign(document as object, { payload })
    await reader.platform.pull()
    expect(reader.view.platform).toMatchObject({ unread: 0, lastError: null })
    expect(reader.view.projects.map(({ name }) => name)).toEqual(['Hidden', 'Next'])
  })
})

describe('Two computers', () => {
  test('what belongs to a project in conflict waits for the decision', async () => {
    const { a, b } = await twoComputers()
    const id = await a.metadata.createProject(project('Alpha'))
    expect(await b.metadata.createProject(project('Beta'))).toBe(id)
    await b.metadata.saveFundingSource(null, { projectId: id, addressId: 'new', name: 'Beta grant', type: 'grant', proposalHash: '', url: '', description: '', archived: false })
    await publish(a)
    await publish(b)
    expect(b.view.platform.lastResult).toMatch(/2 wait for a conflict/)
    await a.platform.pull()
    expect(a.view.fundingSources).toEqual([])
    await b.metadata.resolveConflict(id, 'local')
    await publish(b)
    await a.platform.pull()
    expect(a.view.projects.map(({ name }) => name)).toEqual(['Beta'])
    expect(a.view.fundingSources.map(({ name }) => name)).toEqual(['Beta grant'])
  })

  test('a link made on one shows the money of a project created on the other', async () => {
    const { a, b, chain, platform } = await twoComputers()
    const url = await a.share.reveal(await a.share.create('Reader', PASSWORD), PASSWORD)
    await b.metadata.createProject(project('New'))
    chain.fund(b.context.derive(b.workspace, 1, 0, 0), 1_000_000n)
    await publish(b)
    const viewer = await visit(chain, platform, url)
    expect(viewer.view.projects[0].totals.balance).toBe(1_000_000n)
    expect(viewer.view.core.warning).toBeNull()
  })

  test('a link is not given out while the treasury is in conflict', async () => {
    const { a, b, chain, platform } = await twoComputers()
    await a.treasury.updateTreasury(project('Of A'))
    await publish(a)
    await b.treasury.updateTreasury(project('Of B'))
    await expect(b.share.create('Reader', PASSWORD)).rejects.toThrow(/Resolve the conflicts/)
    expect(platform.shares).toEqual([])
    await b.metadata.resolveConflict(b.workspace.treasuryId, 'remote')
    await b.platform.unlock(PASSWORD)
    await publish(b)
    const [link] = b.view.sharing.links
    expect(link.state).toBe('active')
    expect((await visit(chain, platform, await b.share.reveal(link.id, PASSWORD))).view.treasury.name).toBe('Of A')
  })

  test('a link closed on the other one does not come back from an old node', async () => {
    const { a, b, platform } = await twoComputers()
    const id = await a.share.create('Reader', PASSWORD)
    await b.share.refresh()
    const old = structuredClone(platform.shares)
    await a.share.close(id, PASSWORD)
    await b.share.refresh()
    platform.shares = old
    await b.share.refresh()
    expect(b.view.sharing.links).toEqual([])
  })

  test('an older state of Platform does not bring back a donation address', async () => {
    const { a, chain, platform } = await twoComputers()
    const id = await a.metadata.createAddress({ projectId: null, purpose: 'Donations', label: 'Old', description: '' })
    await publish(a)
    await a.share.setPublic({ enabled: true, password: PASSWORD, confirmation: 'Test Treasury' })
    const donor = createApp(chain, platform, { donations: { mainnet: null, testnet: { identityId: a.workspace.identity?.id ?? '', treasuryId: a.workspace.treasuryId, projectId: null } } })
    await restore(donor, 'legal winner thank year wave sausage worth useful legal winner thank yellow')
    await donor.platform.discover(PASSWORD)
    await donor.platform.startEmpty('Donor')
    await fundReserve(donor, chain)
    const donations = new DonationController(donor.context, donor.core)
    const [{ address }] = await donations.recipients()
    const old = structuredClone(platform.documents)
    await a.metadata.updateAddress(id, { label: 'Old', purpose: 'Donations', description: '', archived: true })
    await a.metadata.createAddress({ projectId: null, purpose: 'Donations', label: 'New', description: '' })
    await a.platform.unlock(PASSWORD)
    await publish(a)
    expect((await donations.recipients())[0].address).not.toBe(address)
    platform.documents = old
    await expect(donations.prepare({ projectId: null, address, amount: 50_000n })).rejects.toThrow(/older state/)
  })
})

describe('A lock during an operation', () => {
  test('leaves neither the seed nor the signing key behind', async () => {
    const { app } = await registeredApp()
    await app.treasury.setPin(PASSWORD, '4821', null)
    app.treasury.lock()
    const opening = app.context.withSeed(app.context.requireSession(), PASSWORD, async () => {})
    app.treasury.lock()
    await expect(opening).rejects.toThrow(/locked in the meantime/)
    expect(app.view.pin.ready).toBe(false)
    const unlocking = app.platform.unlock(PASSWORD)
    app.treasury.lock()
    await expect(unlocking).rejects.toThrow(/locked in the meantime/)
    expect(app.view.platformUnlocked).toBe(false)
    expect(app.view.pin.ready).toBe(false)
  })
})
