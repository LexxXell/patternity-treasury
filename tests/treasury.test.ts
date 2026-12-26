import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { GAP_LIMIT } from '../src/main/constants'
import { canonical } from '../src/main/services/PlatformService'
import { parseWorkspace, serialize } from '../src/main/services/WorkspaceStore'
import { CONTRACT, createApp, FakeChain, FakePlatform, freshApp, fundReserve, MNEMONIC, PASSWORD, registeredApp, restore } from './fakes'

const RESERVE = { projectIds: [null], addressIds: [] }
const project = (name: string) => ({ name, description: '', website: '' })
const address = (projectId: string | null, purpose: string, label: string) => ({ projectId, purpose, label, description: '' })
const EXTERNAL = 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U'
const payment = { source: RESERVE, recipient: EXTERNAL, amount: 1_000_000n, allowMixing: false, note: '', category: '' }

function files (dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)])
}

describe('Creation and access', () => {
  test('creates a wallet after the check of the phrase', async () => {
    const app = createApp(new FakeChain(), new FakePlatform())
    const { mnemonic, check } = app.treasury.beginCreate(24)
    const words = mnemonic.split(' ')
    const input = { network: 'testnet' as const, name: 'Org', passphrase: '', password: PASSWORD }
    expect(words).toHaveLength(24)
    await expect(app.treasury.finishCreate({ ...input, answers: check.map(position => ({ position, word: 'wrong' })) })).rejects.toThrow(/do not match/)
    await app.treasury.finishCreate({ ...input, answers: check.map(position => ({ position, word: words[position] })) })
    expect(app.view.treasury.name).toBe('Org')
    expect(app.view.recovery.complete).toBe(true)
  })

  test('opens with the password, locks and stays watch-only', async () => {
    const { app, chain } = await registeredApp()
    const [{ id }] = (await app.context.state()).treasuries
    expect(app.view.platformUnlocked).toBe(true)
    app.treasury.lock()
    expect(app.view.platformUnlocked).toBe(false)

    // Watch-only: projects, addresses, balances and new addresses need no password
    const projectId = await app.metadata.createProject(project('A'))
    const addressId = await app.metadata.createAddress(address(projectId, 'Donations', 'Main'))
    chain.fund(app.view.addresses.find(item => item.id === addressId)?.address as string, 50_000n)
    await app.core.refresh()
    expect(app.view.projects[0].totals.balance).toBe(50_000n)
    await expect(app.platform.synchronize()).rejects.toThrow(/Unlock Platform signing/)

    app.treasury.close()
    expect(() => app.context.requireSession()).toThrow(/closed/)
    await expect(app.treasury.open(id, 'wrong password')).rejects.toThrow(/Master password is wrong/)
    await app.treasury.open(id, PASSWORD)
    expect(app.view.projects[0].name).toBe('A')
  })

  test('closes completely when the user prefers it', async () => {
    const { app } = await freshApp()
    await app.treasury.updateSettings({ autoLockMinutes: 5, hideOnLock: true, dustLimit: 0n, showPrice: false })
    app.treasury.lock()
    expect(app.context.session).toBeNull()
  })

  test('closing during an operation does not damage the workspace', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    const { id } = app.context.requireSession()
    const preview = await app.core.prepareSend(payment)
    const running = app.core.confirmSend(preview.id, PASSWORD)
    app.treasury.close()
    await expect(running).rejects.toThrow()
    expect(chain.broadcasts).toHaveLength(0)
    await app.treasury.open(id, PASSWORD)
    expect(app.view.totals.balance).toBe(100_000_000n)
  })

  test('changes the password', async () => {
    const { app } = await freshApp()
    const { id } = app.context.requireSession()
    await expect(app.treasury.changePassword('wrong password', 'another password')).rejects.toThrow()
    await app.treasury.changePassword(PASSWORD, 'another password')
    app.treasury.close()
    await expect(app.treasury.open(id, PASSWORD)).rejects.toThrow()
    await app.treasury.open(id, 'another password')
  })

  test('the keyring opens the watch-only view but not the recovery phrase', async () => {
    const chain = new FakeChain()
    const keyring = { available: () => true, encrypt: (data: string) => Buffer.from(data).reverse(), decrypt: (data: Buffer) => Buffer.from(data).reverse().toString() }
    const app = createApp(chain, new FakePlatform(), { keyring })
    await restore(app)
    const { id } = app.context.requireSession()
    await expect(app.treasury.openWithKeyring(id)).rejects.toThrow(/not enabled/)
    await app.treasury.setKeyring(true)
    app.treasury.close()
    await app.treasury.openWithKeyring(id)
    expect(app.view.keyringEnabled).toBe(true)
    await expect(app.platform.unlock('')).rejects.toThrow(/Master password/)
    await app.treasury.setKeyring(false)
    app.treasury.close()
    await expect(app.treasury.openWithKeyring(id)).rejects.toThrow(/not enabled/)
  })
})

describe('Sign-in screen', () => {
  test('the last opened treasury is the first', async () => {
    const app = createApp(new FakeChain(), new FakePlatform())
    await restore(app)
    const first = app.context.session?.id as string
    await restore(app, MNEMONIC, 'another wallet')
    const second = app.context.session?.id as string
    expect((await app.context.state()).treasuries.map(({ id }) => id)).toEqual([second, first])
    await new Promise(resolve => setTimeout(resolve, 5))
    await app.treasury.open(first, PASSWORD)
    await app.treasury.setLabel(first, 'Main')
    expect((await app.context.state()).treasuries).toMatchObject([{ id: first, label: 'Main' }, { id: second, label: '' }])
  })

  test('removes only a closed treasury and only with its code', async () => {
    const app = createApp(new FakeChain(), new FakePlatform())
    await restore(app)
    const id = app.context.session?.id as string
    const code = id.split('-')[1]
    await expect(app.treasury.remove(id, code)).rejects.toThrow(/Close the treasury/)
    app.treasury.close()
    await expect(app.treasury.remove(id, 'testnet')).rejects.toThrow(/does not match/)
    await expect(app.treasury.remove('../..', '..')).rejects.toThrow(/Unknown treasury/)
    expect((await app.context.state()).treasuries).toHaveLength(1)
    await app.treasury.remove(id, code)
    expect((await app.context.state()).treasuries).toHaveLength(0)
    // The phrase brings it back
    await restore(app)
    expect(app.context.session?.id).toBe(id)
  })
})

describe('Secrets', () => {
  test('never reach files, logs, the renderer view or reports in plain text', async () => {
    const logs: string[] = []
    const spies = (['log', 'warn', 'error', 'info'] as const).map(method => vi.spyOn(console, method).mockImplementation((...args) => { logs.push(args.join(' ')) }))
    const { app } = await registeredApp()
    const projectId = await app.metadata.createProject(project('Confidential project'))
    await app.metadata.createAddress(address(projectId, 'Donations', 'Confidential label'))
    await app.treasury.exportWalletBackup(join(app.context.store.root, 'wallet.backup'))
    await app.treasury.exportMetadataBackup(join(app.context.store.root, 'metadata.backup'), PASSWORD)
    spies.forEach(spy => spy.mockRestore())

    const { workspace } = app
    const seed = app.context.keys.mnemonicToSeed(MNEMONIC, '')
    const secrets = [MNEMONIC, 'abandon', Buffer.from(seed).toString('hex'), workspace.metadataKey, workspace.indexKey, workspace.xpubs[0], PASSWORD]
    const paths = files(app.context.store.root)
    expect(paths.length).toBeGreaterThanOrEqual(4)

    for (const path of paths) {
      const content = readFileSync(path, 'latin1')
      // Windows has no such modes, the profile of the user protects the files there
      if (process.platform !== 'win32') {
        expect(statSync(path).mode & 0o077).toBe(0)
      }

      for (const secret of [...secrets, 'Confidential', workspace.identity?.id as string]) {
        expect(content.includes(secret), `${path} contains a secret`).toBe(false)
      }
    }

    const view = JSON.stringify(app.view, (_, value) => typeof value === 'bigint' ? value.toString() : value)
    const reports = (['projects', 'addresses', 'balances', 'transactions'] as const).map(report => app.exports.report(report, {}).csv).join()
    const descriptor = JSON.stringify(app.treasury.descriptor())

    for (const secret of secrets) {
      expect(view.includes(secret)).toBe(false)
      expect(reports.includes(secret)).toBe(false)
      expect(descriptor.includes(secret)).toBe(false)
      expect(logs.join().includes(secret)).toBe(false)
    }
  })

  test('Platform receives no readable metadata', async () => {
    const { app, platform } = await registeredApp()
    const projectId = await app.metadata.createProject(project('Confidential'))
    await app.metadata.createAddress(address(projectId, 'Donations', 'Main'))
    await app.platform.synchronize()
    const published = platform.documents.map(doc => `${JSON.stringify({ ...doc, payload: undefined })}${Buffer.from(doc.payload).toString('latin1')}`).join()

    for (const text of ['Confidential', 'Donations', 'Test Treasury', app.view.addresses[0].address, "m/44'", 'project', 'purpose']) {
      expect(published.includes(text)).toBe(false)
    }
  })
})

describe('Projects and addresses', () => {
  test('a project has its own account and keeps it after renaming', async () => {
    const { app } = await freshApp()
    const first = await app.metadata.createProject(project('Patternity'))
    const second = await app.metadata.createProject(project('DashABC'))
    const addressId = await app.metadata.createAddress(address(first, 'Donations', 'Main'))
    const before = app.view.addresses[0]
    expect(app.view.projects.map(({ accountIndex }) => accountIndex)).toEqual([1, 2])
    expect(before.path).toBe("m/44'/1'/1'/0/0")
    await app.metadata.updateProject(first, { ...project('Renamed'), archived: true })
    expect(app.view.projects[0]).toMatchObject({ id: first, name: 'Renamed', accountIndex: 1, archived: true })
    expect(app.view.addresses[0]).toMatchObject({ id: addressId, address: before.address, path: before.path })
    expect(second).not.toBe(first)
    await expect(app.metadata.createProject(project('dashabc'))).rejects.toThrow(/already exists/)
  })

  test('an index is never issued twice', async () => {
    const { app, chain } = await freshApp()
    const id = await app.metadata.createProject(project('A'))
    await app.metadata.createAddress(address(id, 'Donations', 'One'))
    await app.metadata.updateAddress(app.view.addresses[0].id, { label: 'One', purpose: 'Donations', description: '', archived: true })
    await app.metadata.createAddress(address(id, 'Custom purpose', 'Two'))
    // Somebody paid to an address that was issued by another copy
    chain.fund(app.context.derive(app.workspace, 1, 0, 5), 1_000n)
    await app.core.refresh()
    await app.metadata.createAddress(address(id, 'Donations', 'Three'))
    expect(app.context.recordsOf(app.workspace, 'address').map(({ data }) => data.index)).toEqual([0, 1, 6])
    expect(app.view.addresses.find(({ index }) => index === 5)?.label).toBe('Discovered on chain')
  })

  test('a restored wallet issues no address before the history is known', async () => {
    const app = createApp(new FakeChain(), new FakePlatform())
    await restore(app)
    await expect(app.metadata.createProject(project('A'))).rejects.toThrow(/Finish the recovery/)
    await app.platform.discover(PASSWORD)
    await app.platform.startEmpty('T')
    await expect(app.metadata.createProject(project('A'))).rejects.toThrow(/Load the transaction history/)
  })

  test('finds funds in accounts without metadata', async () => {
    const chain = new FakeChain()
    const donor = await freshApp(chain)
    chain.fund(donor.app.context.derive(donor.app.workspace, 2, 0, 3), 70_000n)
    const { app } = await freshApp(chain)
    expect(app.view.totals.balance).toBe(70_000n)
    await app.metadata.createProject(project('Next'))
    expect(app.view.projects[0].accountIndex).toBe(3)
  })
})

describe('Accounting', () => {
  test('internal transfers, change, fees and sources', async () => {
    const { app, chain } = await freshApp()
    const a = await app.metadata.createProject(project('A'))
    const b = await app.metadata.createProject(project('B'))
    await app.metadata.createAddress(address(a, 'Donations', 'A'))
    await app.metadata.createAddress(address(b, 'DAO Proposal', 'B'))
    const [addressA, addressB] = app.view.addresses.map(({ address }) => address)
    chain.fund(addressA, 10_000_000n)
    chain.fund(addressB, 3_000_000n)
    await app.core.refresh()
    expect(app.view.totals.receivedBy).toMatchObject({ donation: 10_000_000n, dao: 3_000_000n, other: 0n })
    expect(app.view.totals).toMatchObject({ received: 13_000_000n, balance: 13_000_000n, sent: 0n })

    // Project A pays project B, then the outside world
    const source = { projectIds: [a], addressIds: [] }
    const internal = await app.core.prepareSend({ ...payment, source, recipient: addressB, amount: 1_000_000n })
    await app.core.confirmSend(internal.id, PASSWORD)
    chain.mine()
    await app.core.refresh()
    const external = await app.core.prepareSend({ ...payment, source, amount: 2_000_000n, note: 'Hosting', category: 'Infrastructure' })
    await app.core.confirmSend(external.id, PASSWORD)
    await app.core.refresh()

    const { totals, projects, transactions } = app.view
    const fees = internal.fee + external.fee
    expect(transactions).toHaveLength(4)
    expect(new Set(transactions.map(({ txid }) => txid)).size).toBe(4)
    expect(totals).toMatchObject({ received: 13_000_000n, sent: 2_000_000n, fees, balance: 11_000_000n - fees })
    expect(totals.unconfirmed).toBe(external.change)
    expect(projects[0].totals).toMatchObject({ received: 10_000_000n, transfersOut: 1_000_000n, sent: 2_000_000n, fees, balance: 7_000_000n - fees })
    expect(projects[1].totals).toMatchObject({ received: 3_000_000n, transfersIn: 1_000_000n, sent: 0n, balance: 4_000_000n })
    expect(transactions.map(({ direction }) => direction).sort()).toEqual(['incoming', 'incoming', 'internal', 'outgoing'])
    expect(transactions.find(({ direction }) => direction === 'outgoing')).toMatchObject({ amount: 2_000_000n, fee: external.fee, note: 'Hosting', category: 'Infrastructure', confirmations: 0 })
    expect(app.view.core.warning).toBeNull()

    // Whom the money went to: without the change, and between projects the receiving address
    const sides = (direction: string) => transactions.filter(entry => entry.direction === direction).map(({ counterparties }) => counterparties)
    expect(sides('outgoing')).toEqual([[{ address: EXTERNAL, amount: 2_000_000n }]])
    expect(sides('internal')).toEqual([[{ address: addressB, amount: 1_000_000n }]])
    expect(sides('incoming').flat().every(({ address, amount }) => address !== addressA && address !== addressB && amount === null)).toBe(true)
    expect(app.exports.report('expenses', {}).csv).toContain(EXTERNAL)
  })

  test('marks a joint transaction as not exact', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain, 1_000_000n)
    const [{ txid }] = app.workspace.core.txs
    const { Transaction, Output, Input, Script } = await import('dash-core-sdk')
    const joint = new Transaction([new Input(txid, 0, new Script(), 0)], [Output.createP2PKH(1_500_000n, EXTERNAL)])
    chain.add(joint, [{ address: app.context.derive(app.workspace, 0, 0, 0), amount: 1_000_000n }, { address: EXTERNAL, amount: 600_000n }], true)
    await app.core.refresh()
    const [entry] = app.view.transactions.filter(({ direction }) => direction === 'mixed')
    expect(entry).toMatchObject({ amount: -1_000_000n, fee: null })
    expect(entry.uncertainty).toMatch(/other wallets/)
    expect(entry.counterparties).toEqual([])
  })

  test('keeps the last known state when the source fails, a reorganized payment disappears', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    const { lastSync } = app.view.core
    chain.offline = true
    await expect(app.core.refresh()).rejects.toThrow(/not available/)
    expect(app.view.totals.balance).toBe(100_000_000n)
    expect(app.view.core).toMatchObject({ lastSync, lastError: 'Core data source is not available' })

    chain.offline = false
    chain.txs = []
    chain.raw.clear()
    await app.core.refresh()
    expect(app.view.totals.balance).toBe(0n)
    expect(app.view.transactions).toHaveLength(0)
  })

  test('reads settled history only once', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    chain.mine(200)
    await app.core.refresh()
    const { requests } = chain
    await app.core.refresh()
    expect(chain.requests).toBe(requests)
  })
})

describe('PIN', () => {
  const PIN = '2580'
  const spend = async (app: Awaited<ReturnType<typeof freshApp>>['app'], secret: string, amount = 1_000_000n) =>
    await app.core.confirmSend((await app.core.prepareSend({ ...payment, amount })).id, secret)

  // Change is not spendable until it is confirmed, so every payment gets a coin of its own
  const fundCoins = async (app: Awaited<ReturnType<typeof freshApp>>['app'], chain: FakeChain) => {
    for (let coin = 0; coin < 4; coin++) {
      await fundReserve(app, chain)
    }
  }

  test('replaces the master password until the lock', async () => {
    const { app, chain } = await freshApp()
    await fundCoins(app, chain)
    await expect(spend(app, PIN)).rejects.toThrow(/Enter the master password/)
    await expect(app.treasury.setPin('wrong password', PIN, null)).rejects.toThrow(/Master password is wrong/)
    expect(app.view.pin.enabled).toBe(false)
    await expect(app.treasury.setPin(PASSWORD, '1234', null)).rejects.toThrow(/guessed first/)
    await expect(app.treasury.setPin(PASSWORD, '25a0', null)).rejects.toThrow(/4 digits/)
    await app.treasury.setPin(PASSWORD, PIN, null)
    expect(await spend(app, PIN)).toBe('sent')
    const { seed } = app.context.requireSession().quick!
    app.treasury.lock()
    expect(seed.every(byte => byte === 0)).toBe(true)
    expect(app.view.pin).toMatchObject({ enabled: true, ready: false })
    await expect(spend(app, PIN)).rejects.toThrow(/Enter the master password/)
    expect(await spend(app, PASSWORD)).toBe('sent')
    expect(await spend(app, PIN)).toBe('sent')
  })

  test('works after opening with the master password and never opens the treasury', async () => {
    const { app, chain } = await freshApp()
    await fundCoins(app, chain)
    await app.treasury.setPin(PASSWORD, PIN, null)
    const { id } = app.context.requireSession()
    app.treasury.close()
    await expect(app.treasury.open(id, PIN)).rejects.toThrow(/Master password is wrong/)
    await app.treasury.open(id, PASSWORD)
    expect(app.view.pin.ready).toBe(true)
    expect(await spend(app, PIN)).toBe('sent')
  })

  test('stops after three wrong attempts, also parallel ones', async () => {
    const { app, chain } = await freshApp()
    await fundCoins(app, chain)
    await app.treasury.setPin(PASSWORD, PIN, null)
    const results = await Promise.allSettled(['1111', '2222', '3333', PIN].map(async pin => await app.context.withSeed(app.context.requireSession(), pin, async () => {})))
    expect(results.map(({ status }) => status)).toEqual(Array(4).fill('rejected'))
    expect(app.view.pin.ready).toBe(false)
  })

  test('spends up to its limit, the master password starts it again', async () => {
    const { app, chain } = await freshApp()
    await fundCoins(app, chain)
    await app.treasury.setPin(PASSWORD, PIN, 3_000_000n)
    expect(await spend(app, PIN, 2_000_000n)).toBe('sent')
    expect(app.view.pin.left).toBeLessThan(1_000_000n)
    await expect(spend(app, PIN)).rejects.toThrow(/above the limit/)
    await expect(app.context.withSeed(app.context.requireSession(), PIN, async () => { throw new Error('failed') }, 1000n)).rejects.toThrow('failed')
    const { left } = app.view.pin
    expect(await spend(app, PASSWORD, 4_000_000n)).toBe('sent')
    expect(app.view.pin.left).toBe(3_000_000n)
    expect(left).toBeGreaterThan(900_000n)
  })

  test('does not open backups, and can be turned off', async () => {
    const { app } = await freshApp()
    await app.treasury.setPin(PASSWORD, PIN, null)
    await expect(app.treasury.exportMetadataBackup(join(tmpdir(), 'never-written'), PIN)).rejects.toThrow(/not the PIN/)
    await expect(app.treasury.changePassword(PIN, 'another password')).rejects.toThrow(/Master password is wrong/)
    await app.treasury.removePin()
    expect(app.view.pin).toMatchObject({ enabled: false, ready: false })
    expect(app.context.requireSession().quick).toBeNull()
  })
})

describe('Payments', () => {
  test('are signed once and never replaced after a lost response', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    chain.mode = 'lost'
    const preview = await app.core.prepareSend(payment)
    await expect(app.core.confirmSend(preview.id, 'wrong password')).rejects.toThrow(/Master password/)
    expect(await app.core.confirmSend(preview.id, PASSWORD)).toBe('sent')
    await expect(app.core.confirmSend(preview.id, PASSWORD)).rejects.toThrow(/already processed/)
    expect(new Set(chain.broadcasts).size).toBe(1)
  })

  test('an unknown result keeps the coins reserved and repeats the same bytes', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    chain.mode = 'reject'
    const preview = await app.core.prepareSend(payment)
    expect(await app.core.confirmSend(preview.id, PASSWORD)).toBe('unknown')
    await expect(app.core.prepareSend(payment)).rejects.toThrow(/Insufficient funds/)
    const [{ id, txid }] = app.view.sends
    chain.mode = 'accept'
    await app.core.retrySend(id)
    expect(chain.broadcasts).toEqual([txid])
    await expect(app.core.discardSend(id)).rejects.toThrow(/already has this payment/)
  })

  test('a discarded payment releases its coins', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    chain.mode = 'reject'
    await app.core.confirmSend((await app.core.prepareSend(payment)).id, PASSWORD)
    await app.core.discardSend(app.view.sends[0].id)
    expect((await app.core.prepareSend(payment)).amount).toBe(1_000_000n)
  })

  test('coins of several projects are combined only with a permission', async () => {
    const { app, chain } = await freshApp()
    const ids = [await app.metadata.createProject(project('A')), await app.metadata.createProject(project('B'))]

    for (const id of ids) {
      chain.fund(app.context.derive(app.workspace, id === ids[0] ? 1 : 2, 0, 0), 1_000_000n)
    }

    await app.core.refresh()
    const mixed = { ...payment, source: { projectIds: ids, addressIds: [] }, amount: 1_500_000n }
    await expect(app.core.prepareSend(mixed)).rejects.toThrow(/several projects/)
    const preview = await app.core.prepareSend({ ...mixed, allowMixing: true })
    expect(preview.mixesProjects).toBe(true)
    expect(app.context.owned(app.workspace).get(preview.changeAddress as string)).toMatchObject({ projectId: ids[0], branch: 1 })
  })

  test('refuses to sign when the source lies about a coin', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    app.workspace.core.utxos[0].amount = 50_000_000n
    const preview = await app.core.prepareSend(payment)
    await expect(app.core.confirmSend(preview.id, PASSWORD)).rejects.toThrow(/wrong value/)
    expect(chain.broadcasts).toHaveLength(0)
  })

  test('pays at least one duff per byte and burns no dust', async () => {
    const { app, chain } = await freshApp()

    for (let i = 0; i < 5; i++) {
      chain.fund(app.context.derive(app.workspace, 0, 0, i), 300_000n)
    }

    await app.core.refresh()
    await app.core.confirmSend((await app.core.prepareSend(payment)).id, PASSWORD)
    const [send] = app.workspace.sends
    const size = BigInt(send.txHex.length / 2)
    expect(send.fee).toBeGreaterThanOrEqual(size)
    expect(send.fee).toBeLessThan(size + 40n)
    await expect(app.core.prepareSend({ ...payment, amount: 100n })).rejects.toThrow(/dust/)
  })
})

describe('Dust', () => {
  test('from strangers is never spent and not counted, own small coins stay', async () => {
    const { app, chain } = await freshApp()
    const id = await app.metadata.createProject(project('A'))
    const own = app.context.derive(app.workspace, 1, 0, 0)
    const reserve = app.context.derive(app.workspace, 0, 0, 0)
    chain.fund(own, 9_999n)
    chain.fund(own, 10_000n)
    chain.fund(own, 500_000n)
    await fundReserve(app, chain, 100_000_000n)
    const transfer = await app.core.prepareSend({ ...payment, recipient: own, amount: 5_000n })
    await app.core.confirmSend(transfer.id, PASSWORD)
    chain.mine()
    await app.core.refresh()

    // The transfer of the organization is as small as dust, but it is not from a stranger
    const [view] = app.view.projects
    expect(view.totals).toMatchObject({ balance: 515_000n, dust: 9_999n, received: 510_000n, transfersIn: 5_000n })
    expect(app.view.totals.dust).toBe(9_999n)
    expect(app.view.transactions.filter(({ dust }) => dust)).toHaveLength(1)
    expect(app.view.addresses.find(({ address }) => address === own)).toMatchObject({ balance: 515_000n, dust: 9_999n })
    expect(app.view.core.warning).toBeNull()

    const source = { projectIds: [id], addressIds: [] }
    const preview = await app.core.prepareSend({ ...payment, source, recipient: reserve, amount: 513_000n })
    expect(preview.inputs.map(({ amount }) => amount).sort()).toEqual([10_000n, 5_000n, 500_000n].sort())
    await expect(app.core.prepareSend({ ...payment, source, recipient: reserve, amount: 520_000n })).rejects.toThrow(/Insufficient funds/)

    await app.treasury.updateSettings({ ...app.view.settings, dustLimit: 0n })
    expect(app.view.projects[0].totals).toMatchObject({ balance: 524_999n, dust: 0n, received: 519_999n })
    expect((await app.core.prepareSend({ ...payment, source, recipient: reserve, amount: 520_000n })).inputs).toHaveLength(4)
  })

  test('the filter is on in a treasury of an earlier version', () => {
    const { settings } = parseWorkspace(serialize({ settings: { autoLockMinutes: 5, hideOnLock: true } }))
    expect(settings).toEqual({ autoLockMinutes: 5, hideOnLock: true, dustLimit: 10_000n, showPrice: true })
  })
})

describe('Identity', () => {
  test('an unreachable Platform is not an absent identity', async () => {
    const { app, chain, platform } = await freshApp()
    await fundReserve(app, chain)
    platform.offline = true
    await expect(app.platform.register({ password: PASSWORD, amount: 10_000_000n, source: RESERVE })).rejects.toThrow(/not available/)
    expect(chain.broadcasts).toHaveLength(0)
    expect(app.workspace.assetLocks).toHaveLength(0)
  })

  test('never registers a second identity for the phrase', async () => {
    const first = await registeredApp()
    const { app } = await freshApp(first.chain, first.platform)
    await expect(app.platform.register({ password: PASSWORD, amount: 10_000_000n, source: RESERVE })).rejects.toThrow(/already has the identity/)
    expect(first.platform.registrations).toBe(1)
  })

  test('an interrupted registration continues with the same transaction', async () => {
    const { app, chain, platform } = await freshApp()
    await fundReserve(app, chain)
    await expect(app.platform.register({ password: PASSWORD, amount: 10_000_000n, source: RESERVE })).rejects.toThrow(/funds are safe/)
    const [{ id, txid }] = app.workspace.assetLocks
    await expect(app.platform.register({ password: PASSWORD, amount: 10_000_000n, source: RESERVE })).rejects.toThrow(/continue it first/)
    chain.mine()
    await app.platform.resumeLock(id, PASSWORD)
    expect(new Set(chain.broadcasts)).toEqual(new Set([txid]))
    expect(platform.registrations).toBe(1)
    expect(app.view.platform.identityId).not.toBeNull()
  })

  test('a registration without a response is recognized, not repeated', async () => {
    const { app, chain, platform } = await freshApp()
    await fundReserve(app, chain)
    const register = platform.registerIdentity.bind(platform)
    platform.registerIdentity = async keys => {
      await register(keys)
      throw new Error('response was lost')
    }
    const running = app.platform.register({ password: PASSWORD, amount: 10_000_000n, source: RESERVE })
    const timer = setInterval(() => chain.mine(), 10)
    await expect(running.finally(() => clearInterval(timer))).rejects.toThrow(/response was lost/)
    await app.platform.resumeLock(app.workspace.assetLocks[0].id, PASSWORD)
    expect(platform.registrations).toBe(1)
    expect(app.view.platform.identityId).toBe([...platform.identities.keys()][0])
  })

  test('a funding that was never sent can be discarded', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    chain.mode = 'reject'
    await expect(app.platform.register({ password: PASSWORD, amount: 10_000_000n, source: RESERVE })).rejects.toThrow(/rejected/)
    await app.platform.discardLock(app.workspace.assetLocks[0].id)
    expect((await app.core.prepareSend(payment)).amount).toBe(1_000_000n)
  })

  test('tops up credits', async () => {
    const { app, chain } = await registeredApp()
    chain.mine()
    await app.core.refresh()
    const before = app.view.platform.credits as bigint
    const running = app.platform.topUp({ password: PASSWORD, amount: 5_000_000n, source: RESERVE })
    const timer = setInterval(() => chain.mine(), 10)
    await running.finally(() => clearInterval(timer))
    expect(app.view.platform.credits).toBe(before + 5_000_000_000n)
  })
})

describe('Synchronization', () => {
  test('publishes once, then only changes', async () => {
    const { app, platform } = await registeredApp()
    const id = await app.metadata.createProject(project('A'))
    expect(app.view.platform.pending).toHaveLength(2)
    expect(app.view.platform.estimatedFee).toBeGreaterThan(0n)
    await app.platform.synchronize()
    expect(platform.writes).toBe(2)
    await app.platform.synchronize()
    expect(platform.writes).toBe(2)
    await app.metadata.updateProject(id, { ...project('B'), archived: false })
    await app.platform.synchronize()
    expect(platform.writes).toBe(3)
    expect(app.context.record(app.workspace, 'project', id)?.revision).toBe(2)
  })

  test('keeps changes while Platform is offline and creates no duplicate after a lost response', async () => {
    const { app, platform } = await registeredApp()
    platform.offline = true
    await app.metadata.createProject(project('A'))
    await expect(app.platform.synchronize()).rejects.toThrow(/not available/)
    expect(app.view.platform).toMatchObject({ lastError: expect.stringContaining('not available') })
    expect(app.view.platform.pending).toHaveLength(2)

    platform.offline = false
    platform.loseResponses = true
    await expect(app.platform.synchronize()).rejects.toThrow(/response was lost/)
    platform.loseResponses = false
    await app.platform.synchronize()
    expect(platform.documents).toHaveLength(2)
    expect(app.view.platform.pending).toHaveLength(0)
    expect(app.view.platform.lastError).toBeNull()
  })

  test('two installations: a changed record and the same index become conflicts', async () => {
    const first = await registeredApp()
    const id = await first.app.metadata.createProject(project('Shared'))
    await first.app.platform.synchronize()

    const second = createApp(first.chain, first.platform)
    await restore(second)
    await second.platform.discover(PASSWORD)
    await second.core.refresh()
    await second.platform.unlock(PASSWORD)

    await first.app.metadata.updateProject(id, { ...project('From first'), archived: false })
    await first.app.metadata.createAddress(address(id, 'Donations', 'First'))
    await first.app.platform.synchronize()
    await second.metadata.updateProject(id, { ...project('From second'), archived: false })
    await second.metadata.createAddress(address(id, 'Operating Funds', 'Second'))
    const { writes } = first.platform
    await second.platform.synchronize()

    expect(first.platform.writes).toBe(writes)
    const conflicts = second.view.platform.pending.filter(({ conflict }) => conflict != null)
    expect(conflicts.map(({ kind }) => kind).sort()).toEqual(['address', 'project'])
    await expect(second.metadata.updateProject(id, { ...project('X'), archived: false })).rejects.toThrow(/conflict/)

    await second.metadata.resolveConflict(id, 'local')
    await second.metadata.resolveConflict(conflicts.find(({ kind }) => kind === 'address')?.id as string, 'remote')
    await second.platform.synchronize()
    await first.app.platform.pull()
    expect(first.app.view.projects[0].name).toBe('From second')
    expect(second.view.addresses.find(({ accountIndex }) => accountIndex === 1)?.label).toBe('First')
  })

  test('ignores documents that can not be decrypted and reports them', async () => {
    const { app, platform } = await registeredApp()
    await app.metadata.createProject(project('A'))
    await app.platform.synchronize()
    const [, record] = platform.documents
    record.payload = Uint8Array.from(platform.documents[0].payload)
    record.revision = 5
    await app.platform.pull()
    expect(app.view.projects[0].name).toBe('A')
    expect(app.view.platform.lastError).toMatch(/could not be read/)
  })

  test('requires a contract of the right network', async () => {
    const { app } = await freshApp()
    await expect(app.platform.setContract('GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec')).rejects.toThrow(/not found/)
  })
})

describe('Recovery', () => {
  async function published () {
    const setup = await registeredApp()
    const { app, chain } = setup

    for (const name of ['Patternity', 'EngiScrolls', 'DashABC']) {
      const projectId = await app.metadata.createProject({ name, description: `${name} описание`, website: 'https://patternity.dev' })
      const addressId = await app.metadata.createAddress(address(projectId, 'Donations', `${name} donations`))
      await app.metadata.saveFundingSource(null, { type: 'dao', projectId, addressId, name: `${name} proposal`, proposalHash: 'ab'.repeat(32), url: '', description: '', archived: false })
    }

    // Beyond of the gap limit without any payment before it
    for (let i = 0; i < GAP_LIMIT + 5; i++) {
      await app.metadata.createAddress(address(app.view.projects[0].id, 'Donations', `Campaign ${i}`))
    }

    const last = app.view.addresses.filter(({ projectId }) => projectId === app.view.projects[0].id).at(-1)?.address as string
    chain.fund(last, 4_000_000n)
    await app.core.refresh()
    await app.metadata.saveTxNote({ txid: app.view.transactions[0].txid, note: 'Big donor', category: 'Donation', projectId: null })
    await app.platform.synchronize()

    return setup
  }

  test('only the phrase restores the whole treasury in a clean profile', async () => {
    const { app, chain, platform } = await published()
    const restored = createApp(chain, platform)
    await restore(restored)
    await restored.platform.discover(PASSWORD)
    await restored.core.refresh()
    await app.core.refresh()

    const comparable = (target: typeof app) => ({
      identity: target.workspace.identity,
      treasuryId: target.workspace.treasuryId,
      keys: [target.workspace.metadataKey, target.workspace.indexKey],
      records: target.workspace.records.map(({ id, kind, data, documentId, revision }) => ({ id, kind, data, documentId, revision })).sort((a, b) => a.id < b.id ? -1 : 1),
      paths: target.view.addresses.map(({ path, address }) => `${path} ${address}`).sort(),
      transactions: target.view.transactions.map(({ txid, amount, note }) => [txid, String(amount), note])
    })
    expect(comparable(restored)).toEqual(comparable(app))
    expect(canonical(restored.view.projects.map(({ totals }) => Object.values(totals)))).toBe(canonical(app.view.projects.map(({ totals }) => Object.values(totals))))
    expect(restored.view.recovery.complete).toBe(true)
    expect(restored.view.platform.pending).toHaveLength(0)
    expect(restored.view.projects[0].totals.balance).toBe(4_000_000n)
  })

  test('a phrase without a valid checksum is restored and opened again', async () => {
    const app = createApp(new FakeChain(), new FakePlatform())
    const phrase = MNEMONIC.replace('about', 'abandon')
    await expect(restore(app, phrase)).rejects.toThrow(/not valid/)
    await restore(app, `-${phrase}`)
    const { id } = app.context.requireSession()
    app.treasury.close()
    await app.treasury.open(id, PASSWORD)
    // The keys are derived from the stored phrase again
    expect(await app.platform.discover(PASSWORD)).toEqual([])
  })

  test('another passphrase is another wallet', async () => {
    const { chain, platform, app } = await published()
    const other = createApp(chain, platform)
    await restore(other, MNEMONIC, 'different')
    expect(await other.platform.discover(PASSWORD)).toEqual([])
    expect(other.view.recovery).toMatchObject({ complete: false, message: expect.stringContaining('No treasury was found') })
    expect(other.workspace.treasuryId).not.toBe(app.workspace.treasuryId)
  })

  test('failed discovery blocks new metadata instead of starting from scratch', async () => {
    const { chain, platform } = await published()
    const restored = createApp(chain, platform)
    await restore(restored)
    platform.offline = true
    await expect(restored.platform.discover(PASSWORD)).rejects.toThrow()
    expect(restored.view.recovery).toMatchObject({ complete: false, message: expect.stringContaining('discovery failed') })
    await expect(restored.metadata.createProject(project('X'))).rejects.toThrow(/Finish the recovery/)
    platform.offline = false
    await restored.platform.discover(PASSWORD)
    expect(restored.view.projects).toHaveLength(3)
  })

  test('without a known contract the descriptor completes the recovery', async () => {
    const { app, chain, platform } = await published()
    const options = { contractRegistry: { mainnet: null, testnet: null } }
    const lost = createApp(chain, platform, options)
    await restore(lost)
    await lost.platform.discover(PASSWORD)
    expect(lost.view.recovery.message).toMatch(/Data Contract is not known/)

    const restored = createApp(chain, platform, options)
    const descriptor = app.treasury.descriptor()
    const input = { network: 'testnet' as const, mnemonic: MNEMONIC, passphrase: '', password: PASSWORD }
    await expect(restored.treasury.restore({ ...input, passphrase: 'x', descriptor })).rejects.toThrow(/do not match/)
    await restored.treasury.restore({ ...input, descriptor })
    expect(restored.workspace.contractId).toBe(CONTRACT)
    await restored.platform.discover(PASSWORD)
    expect(restored.view.projects).toHaveLength(3)
  })

  test('wallet and metadata backups', async () => {
    const { app, chain, platform } = await published()
    const dir = mkdtempSync(join(tmpdir(), 'patternity-treasury-backup-'))
    await app.metadata.createProject(project('Not synchronized'))
    await app.treasury.exportWalletBackup(join(dir, 'wallet'))
    await app.treasury.exportMetadataBackup(join(dir, 'metadata'), PASSWORD)

    const fromWallet = createApp(chain, platform)
    await expect(fromWallet.treasury.restoreWalletBackup(join(dir, 'wallet'), 'wrong password')).rejects.toThrow(/Master password/)
    await fromWallet.treasury.restoreWalletBackup(join(dir, 'wallet'), PASSWORD)
    expect(fromWallet.view.projects).toHaveLength(4)
    await expect(fromWallet.treasury.restoreWalletBackup(join(dir, 'wallet'), PASSWORD)).rejects.toThrow(/already exists/)

    const fromPhrase = createApp(chain, platform)
    await restore(fromPhrase)
    await fromPhrase.platform.discover(PASSWORD)
    expect(fromPhrase.view.projects).toHaveLength(3)
    expect(await fromPhrase.treasury.importMetadataBackup(join(dir, 'metadata'), PASSWORD)).toMatchObject({ added: 1 })
    expect(fromPhrase.view.platform.pending.map(({ title }) => title)).toEqual(['Not synchronized'])

    const other = createApp(chain, new FakePlatform())
    await restore(other, MNEMONIC, 'different')
    await other.platform.discover(PASSWORD)
    await other.platform.startEmpty('Other')
    await expect(other.treasury.importMetadataBackup(join(dir, 'metadata'), PASSWORD)).rejects.toThrow(/another wallet/)
  })
})

describe('Reports', () => {
  test('a report of one project does not reveal the others', async () => {
    const { app, chain } = await freshApp()
    const a = await app.metadata.createProject(project('Secret Lab'))
    const b = await app.metadata.createProject(project('DashABC'))
    await app.metadata.createAddress(address(a, 'Donations', 'Lab'))
    await app.metadata.createAddress(address(b, 'DAO Proposal', '=HYPERLINK("x")'))
    const [lab, abc] = app.view.addresses.map(({ address }) => address)
    chain.fund(lab, 10_000_000n)
    chain.fund(abc, 3_000_000n)
    await app.core.refresh()
    await app.core.confirmSend((await app.core.prepareSend({ ...payment, source: { projectIds: [a], addressIds: [] }, recipient: abc })).id, PASSWORD)
    await app.core.refresh()

    for (const report of ['projects', 'addresses', 'balances', 'transactions', 'incoming', 'funding', 'dao', 'expenses'] as const) {
      const { csv } = app.exports.report(report, { projectId: b })
      expect(csv).not.toContain('Secret Lab')
      expect(csv).not.toContain(lab)
      expect(csv).not.toMatch(/tpub|xpub/)
    }

    expect(app.exports.report('dao', { projectId: b }).csv).toContain('0.03000000')
    expect(app.exports.report('addresses', { projectId: b }).csv).toContain(`"'=HYPERLINK(""x"")"`)
    expect(app.exports.report('projects', {}).csv).toContain('Secret Lab')
    expect(app.exports.report('transactions', { addressId: app.view.addresses.find(({ address }) => address === abc)?.id }).csv.trim().split('\r\n')).toHaveLength(3)
  })
})
