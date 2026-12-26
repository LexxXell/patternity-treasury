import { describe, expect, test } from 'vitest'
import { unassignedId } from '../src/shared/accounts'
import type { LocalRecord } from '../src/shared/types'
import { DonationController } from '../src/main/controllers/DonationController'
import { createRoutes, dispatch } from '../src/main/routes'
import { createApp, freshApp, fundReserve, PASSWORD, registeredApp, restore, type App, type FakeChain } from './fakes'

const RESERVE = { projectIds: [null], addressIds: [] }
const payment = { source: RESERVE, recipient: 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U', amount: 30_000_000n, allowMixing: false, note: '', category: '' }
const PIN = '4821'
const project = (name: string) => ({ name, description: '', website: '' })
const label = { label: 'Desk', purpose: 'Grant', description: '', archived: false }
const source = { name: 'Grant', type: 'grant' as const, description: '', url: '', proposalHash: '', archived: false }

/** The network drops a transaction, the result puts it back */
function forget (chain: FakeChain, txid: string): () => void {
  const tx = chain.txs.find(tx => tx.txid === txid)
  const raw = chain.raw.get(txid)
  chain.txs = chain.txs.filter(tx => tx.txid !== txid)
  chain.raw.delete(txid)

  return () => {
    chain.txs.push(tx as NonNullable<typeof tx>)
    chain.raw.set(txid, raw as NonNullable<typeof raw>)
  }
}

async function funded () {
  const setup = await freshApp()
  await fundReserve(setup.app, setup.chain)

  return setup
}

async function send (app: App, amount: bigint = payment.amount) {
  const preview = await app.core.prepareSend({ ...payment, amount })
  await app.core.confirmSend(preview.id, PASSWORD)

  return { ...preview, txid: app.workspace.sends.at(-1)?.txid as string }
}

const route = async (app: App, channel: string, input: unknown): Promise<unknown> => {
  const reply = await dispatch(createRoutes(app.context, {} as never), channel, input)

  if (!reply.ok) {
    throw new Error(reply.error)
  }

  return reply.value
}
const publish = async (app: App): Promise<unknown> => await route(app, 'platform.synchronize', null)

async function twoComputers () {
  const { app: a, chain, platform } = await registeredApp()
  await publish(a)
  const b = createApp(chain, platform)
  await restore(b)
  await b.platform.discover(PASSWORD)
  await b.platform.unlock(PASSWORD)
  await b.core.refresh()

  return { a, b, chain, platform }
}

/** The disk refuses everything until the returned function is called */
function breakDisk (app: App): () => void {
  const persist = app.context.persist.bind(app.context)
  app.context.persist = async () => { throw new Error('disk full') }

  return () => { app.context.persist = persist }
}

describe('Only transactions that can exist together are counted', () => {
  test('a payment does not outlive the one whose change it spends', async () => {
    const { app, chain, platform } = await funded()
    const parent = await send(app)
    await app.core.refresh()
    const child = await send(app, 10_000_000n)
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(child.change)
    forget(chain, child.txid)
    forget(chain, parent.txid)
    app.workspace.sends[0].broadcastAt = Date.now() - 16 * 60_000
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(100_000_000n)
    expect(app.view.sends).toMatchObject([{ status: 'unknown' }, { status: 'unknown', error: expect.stringMatching(/Resend that one first/) }])
    await app.core.retrySend(parent.id)
    await app.core.retrySend(child.id)
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(child.change)
    expect(app.view.sends.map(({ status, error }) => [status, error])).toEqual([['sent', null], ['sent', null]])
    const { app: other } = await freshApp(chain, platform)
    expect(other.view.totals.balance).toBe(child.change)
  })

  test('two rivals are not added up, and the reason goes away with the rival', async () => {
    const { app, chain, platform } = await funded()
    const first = await send(app)
    const restoreFirst = forget(chain, first.txid)
    const { app: other } = await freshApp(chain, platform)
    const second = await send(other, 20_000_000n)
    restoreFirst()
    chain.txs.slice(1).forEach(tx => { tx.instantLocked = false })
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(first.change)
    expect(app.view.core.warning).toMatch(/Only one is counted/)
    expect(app.view.wallets[0].accounts[0].available).toBe(0n)
    forget(chain, first.txid)
    chain.mine()
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(second.change)
    expect(app.view.sends[0]).toMatchObject({ status: 'unknown', error: expect.stringMatching(/can not happen any more/) })
    forget(chain, second.txid)
    await app.core.refresh()
    expect(app.view.sends[0]).toMatchObject({ status: 'unknown', error: 'The network does not show this payment' })
    expect(app.view.totals.balance).toBe(100_000_000n)
  })

  test('a spending without the name of its coin does not double the change', async () => {
    const { app, chain, platform } = await funded()
    const first = await send(app)
    const { app: other } = await freshApp(chain, platform)
    const second = await send(other, 10_000_000n)
    const input = chain.txs.at(-1)?.inputs[0] as { outpoint?: string }
    const { outpoint } = input
    delete input.outpoint
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(second.change)
    expect(app.view.core.warning).toMatch(/does not say which coins/)
    expect(first.change).toBeGreaterThan(second.change)
    input.outpoint = outpoint
    chain.mine(200)
    await app.core.refresh()
    expect(app.view.core.warning).toBeNull()
    // A history that an earlier version stored without the names is read again
    app.workspace.core.txs = structuredClone(app.workspace.core.txs)
    app.workspace.core.txs.forEach(tx => tx.inputs.forEach(input => { delete input.outpoint }))
    await app.core.refresh()
    expect(app.workspace.core.txs.every(tx => tx.inputs.every(input => input.outpoint != null))).toBe(true)
  })

  test('a coin the source still lists after its spending is neither counted nor offered', async () => {
    const { app, chain, platform } = await funded()
    const first = await send(app)
    const { app: other } = await freshApp(chain, platform)
    const second = await send(other, 10_000_000n)
    const read = chain.utxos.bind(chain)
    const address = first.changeAddress as string
    chain.utxos = async addresses => [...await read(addresses), ...(addresses.includes(address) ? [{ txid: first.txid, vout: 1, address, amount: first.change, height: null }] : [])]
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(second.change)
    expect(app.view.wallets[0].accounts[0].available).toBe(second.change)
    await expect(app.core.prepareSend({ ...payment, amount: 65_000_000n })).rejects.toThrow(/Insufficient/)
  })

  test('change that the source lost is waited for, not shown as nothing', async () => {
    const { app, chain } = await funded()
    const { change, changeAddress } = await send(app)
    chain.mine()
    const read = chain.utxos.bind(chain)
    chain.utxos = async addresses => (await read(addresses)).filter(({ address }) => address !== changeAddress)
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(change)
    expect(app.view.core.settling).toBe(true)
    expect(app.view.wallets[0].accounts[0].available).toBe(0n)
  })

  test('a late retry whose answer was lost waits from the retry', async () => {
    const { app, chain } = await funded()
    chain.mode = 'reject'
    const { id } = await send(app)
    app.workspace.sends[0].createdAt -= 16 * 60_000
    chain.mode = 'lost'
    await app.core.retrySend(id)
    chain.lagging = txid => chain.broadcasts.includes(txid)
    await app.core.refresh()
    expect(app.view.sends[0].status).toBe('sent')
    expect(app.view.core.settling).toBe(true)
  })
})

describe('What was not saved did not happen', () => {
  test('a payment gives back its note and the limit of the PIN', async () => {
    const { app, chain } = await funded()
    await app.treasury.setPin(PASSWORD, PIN, 50_000_000n)
    const { id } = await app.core.prepareSend({ ...payment, note: 'invoice 704' })
    const repair = breakDisk(app)
    await expect(app.core.confirmSend(id, PIN)).rejects.toThrow(/disk full/)
    repair()
    expect(chain.broadcasts).toEqual([])
    expect(app.view.pin.left).toBe(50_000_000n)
    expect(app.workspace.records.filter(({ kind }) => kind === 'txNote')).toEqual([])
  })

  test('a conversion gives back its coins and the limit of the PIN', async () => {
    const { app } = await registeredApp()
    await app.treasury.setPin(PASSWORD, PIN, 50_000_000n)
    const { available } = app.view.wallets[0].accounts[0]
    const repair = breakDisk(app)
    await expect(app.platform.topUp({ password: PIN, amount: 2_000_000n, source: RESERVE })).rejects.toThrow(/disk full/)
    repair()
    expect(app.view.pin.left).toBe(50_000_000n)
    expect(app.view.assetLocks).toHaveLength(1)
    expect(app.view.wallets[0].accounts[0].available).toBe(available)
  })
})

describe('A discarded conversion', () => {
  async function replaced () {
    const setup = await registeredApp()
    const { app, chain, platform } = setup
    await expect(app.platform.topUp({ password: PASSWORD, amount: 10_000_000n, source: RESERVE })).rejects.toThrow(/did not lock/)
    const lock = app.workspace.assetLocks.at(-1) as App['workspace']['assetLocks'][number]
    const bringBack = forget(chain, lock.txid)
    const { app: other } = await freshApp(chain, platform)
    const rival = await send(other, 20_000_000n)

    return { ...setup, lock, rival, bringBack }
  }

  test('needs a final transaction in its place', async () => {
    const { app, chain, lock, rival } = await replaced()
    chain.mine()
    const tx = chain.txs.at(-1) as FakeChain['txs'][number]
    tx.chainLocked = false
    await app.core.refresh()
    expect(app.view.assetLocks.at(-1)?.discardable).toBe(false)
    await expect(app.platform.discardLock(lock.id)).rejects.toThrow(/can be discarded/)
    tx.chainLocked = true
    await app.core.refresh()
    expect(app.view.assetLocks.at(-1)?.discardable).toBe(true)
    // The rival is gone since the last look at the chain
    forget(chain, rival.txid)
    await expect(app.platform.discardLock(lock.id)).rejects.toThrow(/can be discarded/)
  })

  test('comes back when it happens after all', async () => {
    const { app, chain, lock, rival, bringBack } = await replaced()
    chain.mine()
    await app.core.refresh()
    await app.platform.discardLock(lock.id)
    expect(app.view.assetLocks.at(-1)?.status).toBe('discarded')
    await expect(app.platform.resumeLock(lock.id, PASSWORD)).rejects.toThrow(/nothing to continue/)
    forget(chain, rival.txid)
    bringBack()
    chain.mine()
    await app.core.refresh()
    expect(app.view.assetLocks.at(-1)?.status).toBe('broadcast')
    await app.platform.resumeLock(lock.id, PASSWORD)
    expect(app.view.assetLocks.at(-1)?.status).toBe('done')
  })

  test('a history above the end of the chain is refused', async () => {
    const { app, chain } = await funded()
    await send(app, 99_000_000n)
    const tx = chain.txs.at(-1) as FakeChain['txs'][number]
    tx.height = chain.height + 2
    // Only the history tells it, the outputs look right
    const read = chain.utxos.bind(chain)
    chain.utxos = async addresses => (await read(addresses)).filter(({ txid }) => txid !== tx.txid)
    await expect(app.core.refresh()).rejects.toThrow(/above the end/)
  })
})

describe('Records of another computer', () => {
  test('an unreadable record is not forgotten when the next answer lacks it', async () => {
    const { a, chain, platform } = await twoComputers()
    const id = await a.metadata.createProject(project('North'))
    await publish(a)
    const document = platform.documents.find(({ recordId }) => recordId === id) as (typeof platform.documents)[number]
    const { payload } = document
    document.payload = payload.slice(0, 8)
    const reader = createApp(chain, platform)
    await restore(reader)
    await reader.platform.discover(PASSWORD)
    await reader.core.refresh()
    platform.documents = platform.documents.filter(item => item !== document)
    await reader.platform.pull()
    expect(reader.view.platform.unread).toBe(1)
    expect(await reader.metadata.createProject(project('South'))).not.toBe(id)
    document.payload = payload
    platform.documents.push(document)
    await reader.platform.pull()
    expect(reader.view.platform.unread).toBe(0)
  })

  test('the project of an account arrives after its address was named', async () => {
    const { a, b, chain } = await twoComputers()
    const id = await a.metadata.createProject(project('North'))
    await publish(a)
    const address = b.context.derive(b.workspace, 1, 0, 0)
    const txid = chain.fund(address, 2_000_000n)
    await b.core.refresh()
    const found = b.view.addresses.find(item => item.address === address)?.id as string
    await b.metadata.updateAddress(found, label)
    const preview = await b.core.prepareSend({ ...payment, amount: 500_000n, source: { projectIds: ['account:1'], addressIds: [] } })
    await b.platform.pull()
    await expect(b.core.confirmSend(preview.id, PASSWORD)).rejects.toThrow(/projects have changed/)
    await expect(b.metadata.saveFundingSource(null, { ...source, projectId: null, addressId: found })).rejects.toThrow(/another project/)
    await b.metadata.saveFundingSource(null, { ...source, projectId: id, addressId: found })
    await b.metadata.updateAddress(found, label)
    expect(b.context.record(b.workspace, 'address', found)?.data.projectId).toBe(id)
    await route(b, 'txNote.save', { txid, note: 'test', category: '', projectId: 'account:1' })
    expect(b.context.recordsOf(b.workspace, 'txNote')[0].data.projectId).toBeNull()
  })

  test('nothing is published before the project it belongs to is known', async () => {
    const { app } = await freshApp()
    const { sync } = app.context
    const record = (kind: string, id: string, data: object): LocalRecord => ({ kind, id, data, dirty: true, conflict: null, documentId: null, revision: null, updatedAt: 0 }) as never
    const orphan = record('address', 'a', { projectId: 'missing' })
    const north = record('project', 'p', { projectId: 'g' })
    const grant = record('proposal', 'g', { projectId: 'p', addressId: 'g' })
    const unassigned = record('txNote', 't', { projectId: unassignedId(1) })
    const all = [orphan, north, grant, unassigned]
    // The source names itself as its address, which is neither an address nor a circle
    expect(sync.ready(all, all)).toEqual([north, unassigned])
    expect(all.filter(item => sync.lacksParent(item, all))).toEqual([orphan, grant])
  })
})

describe('Links', () => {
  test('are not made while they would hide money', async () => {
    const { a, chain, platform } = await twoComputers()
    chain.fund(a.context.derive(a.workspace, 1, 0, 0), 2_000_000n)
    await a.core.refresh()
    await expect(a.share.create('Report', PASSWORD)).rejects.toThrow(/not show all the money: Account 1/)
    await expect(a.share.setPublic({ enabled: true, password: PASSWORD, confirmation: 'Test Treasury' })).rejects.toThrow(/not show all the money/)
    expect(platform.shares).toEqual([])
    expect(a.view.sharing).toMatchObject({ links: [], public: null })
  })

  test('public access is closed although another link can not be published', async () => {
    const { a, b, platform } = await twoComputers()
    await a.share.setPublic({ enabled: true, password: PASSWORD, confirmation: 'Test Treasury' })
    await b.share.refresh()
    await a.treasury.updateTreasury(project('Edited by A'))
    await publish(a)
    await b.treasury.updateTreasury(project('Edited by B'))
    await expect(b.share.create('Pending', PASSWORD)).rejects.toThrow(/incomplete/)
    const isOpen = (): boolean => platform.shares.find(({ documentType }) => documentType === 'publicAccess')?.properties.payload != null
    expect(isOpen()).toBe(true)
    await b.share.setPublic({ enabled: false, password: PASSWORD, confirmation: '' }).catch(() => {})
    expect(isOpen()).toBe(false)
  })

  test('a donation is refused when a known document is missing', async () => {
    const { a, chain, platform } = await twoComputers()
    await a.metadata.createAddress({ projectId: null, label: 'Earlier', purpose: 'Donations', description: '' })
    await publish(a)
    await a.share.setPublic({ enabled: true, password: PASSWORD, confirmation: 'Test Treasury' })
    const donor = createApp(chain, platform, { donations: { mainnet: null, testnet: { identityId: a.workspace.identity?.id ?? '', treasuryId: a.workspace.treasuryId, projectId: null } } })
    await restore(donor, 'legal winner thank year wave sausage worth useful legal winner thank yellow')
    await donor.platform.discover(PASSWORD)
    await donor.platform.startEmpty('Donor')
    await fundReserve(donor, chain)
    const donations = new DonationController(donor.context, donor.core)
    const [{ address }] = await donations.recipients()
    const earlier = structuredClone(platform.documents)
    await a.metadata.createAddress({ projectId: null, label: 'Later', purpose: 'Donations', description: '' })
    await publish(a)
    expect((await donations.recipients())[0].address).not.toBe(address)
    platform.documents = earlier
    await expect(donations.prepare({ projectId: null, address, amount: 50_000n })).rejects.toThrow(/older state/)
  })
})

describe('A source that never ends', () => {
  test('does not keep the search for accounts running', async () => {
    const { app } = await freshApp()
    let passes = 0
    app.core.refresh = async () => {
      passes++
      app.workspace.nextIndex[`${app.workspace.xpubs.length - 1}/0`] = 1
    }
    // The keys of the accounts do not matter here
    app.context.extendAccounts = workspace => { workspace.xpubs.push(workspace.xpubs[0]) }
    await app.platform.coverAccounts(PASSWORD)
    expect(passes).toBe(10)
    expect(app.context.needsAccounts(app.workspace)).toBe(true)
  })

  test('does not keep the search for addresses running', async () => {
    const { app, chain } = await freshApp()
    chain.addressInfos = async addresses => addresses.map(address => ({ address, balance: 0n, txCount: 1 }))
    app.context.derive = (_, account, branch, index) => `${account}/${branch}/${index}`
    await expect(app.core.refresh()).rejects.toThrow(/too many used addresses/)
  })
})

describe('A lock or a closing in the meantime', () => {
  test('leaves no PIN behind', async () => {
    const { app } = await freshApp()
    const changing = app.treasury.setPin(PASSWORD, PIN, null)
    app.treasury.lock()
    await expect(changing).rejects.toThrow(/locked in the meantime/)
    expect(app.view.pin).toMatchObject({ enabled: false, ready: false })
  })

  test('keeps a payment from being signed', async () => {
    const { app, chain } = await funded()
    const { id } = await app.core.prepareSend(payment)
    const confirming = app.core.confirmSend(id, PASSWORD)
    await Promise.resolve()
    app.treasury.lock()
    await expect(confirming).rejects.toThrow(/locked in the meantime/)
    expect(chain.broadcasts).toEqual([])
    expect(app.view.sends).toEqual([])
  })

  test('does not ruin the vault while the password changes', async () => {
    const { app } = await freshApp()
    const { id } = app.context.requireSession()
    const changing = app.treasury.changePassword(PASSWORD, 'another long password')
    app.treasury.close()
    await expect(changing).rejects.toThrow(/was not changed/)
    await app.treasury.open(id, PASSWORD)
    expect(app.view.treasury.name).toBe('Test Treasury')
  })
})

describe('Reports', () => {
  test('of an address leave dust out like the totals', async () => {
    const { app, chain } = await funded()
    const address = app.context.derive(app.workspace, 0, 0, 0)
    chain.txs = chain.txs.map(tx => ({ ...tx, outputs: [...tx.outputs, { address, amount: 1_000n, index: 1 }] }))
    await app.core.refresh()
    const amounts = (scope: object): string[] => app.exports.report('incoming', scope).csv.split('\r\n')[1].split(',').slice(0, 5)
    expect(amounts({ addressId: app.view.addresses.find(item => item.address === address)?.id })).toEqual(amounts({}))
  })

  test('every report of the menu can be saved', async () => {
    const { app } = await funded()
    const routes = createRoutes(app.context, { pickSavePath: async () => null } as never)

    for (const report of ['projects', 'balances', 'addresses', 'transactions', 'incoming', 'funding', 'dao', 'expenses']) {
      expect(await dispatch(routes, 'report.save', { report, scope: {} })).toEqual({ ok: true, value: null })
    }
  })
})
