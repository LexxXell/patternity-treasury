import { describe, expect, test } from 'vitest'
import { createApp, freshApp, fundReserve, PASSWORD, registeredApp, restore } from './fakes'

// Found by the audit before the release, every test failed before its fix

const RESERVE = { projectIds: [null], addressIds: [] }
const EXTERNAL = 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U'
const payment = { source: RESERVE, recipient: EXTERNAL, amount: 1_000_000n, allowMixing: false, note: '', category: '' }

describe('Many projects', () => {
  test('a recovery sees the money of every project without another password', async () => {
    const { app, chain, platform } = await registeredApp()

    for (let i = 0; i < 30; i++) {
      if (i === 20) {
        await app.platform.unlock(PASSWORD)
      }

      await app.metadata.createProject({ name: `Project ${i}`, description: '', website: '' })
    }

    const last = app.view.projects[29]
    await app.metadata.createAddress({ projectId: last.id, purpose: 'Donations', label: 'Main', description: '' })
    chain.fund(app.view.addresses.find(({ projectId }) => projectId === last.id)?.address as string, 7_000_000n)
    await app.platform.synchronize()

    const restored = createApp(chain, platform)
    await restore(restored)
    await restored.platform.discover(PASSWORD)
    await restored.core.refresh()
    expect(restored.view.projects[29].totals.balance).toBe(7_000_000n)
  })

  test('another installation is warned that the money of a new project is not counted', async () => {
    const { app, chain, platform } = await registeredApp()
    await app.platform.synchronize()
    const other = createApp(chain, platform)
    await restore(other)
    await other.platform.discover(PASSWORD)
    await app.platform.unlock(PASSWORD)

    for (let i = 0; i < 24; i++) {
      if (i === 20) {
        await app.platform.unlock(PASSWORD)
      }

      await app.metadata.createProject({ name: `Project ${i}`, description: '', website: '' })
    }

    await app.platform.synchronize()
    await other.platform.pull()
    await other.core.refresh()
    expect(other.view.core.warning).toMatch(/Project 23/)
    await other.platform.unlock(PASSWORD)
    await other.core.refresh()
    expect(other.view.core.warning).toBeNull()
  })
})

describe('Long texts', () => {
  test('a text that Platform can not store is refused when it is typed, not when everything is published', async () => {
    const { app } = await registeredApp()
    await expect(app.metadata.createProject({ name: 'Long', description: 'я'.repeat(2000), website: '' })).rejects.toThrow(/too long|too large/)
    await app.metadata.createProject({ name: 'Short', description: 'я'.repeat(1500), website: '' })
    await app.platform.synchronize()
    // The public key of a shared treasury still fits
    await app.share.create('Auditor', PASSWORD)
    expect(app.view.platform.pending).toHaveLength(0)
  })

  test('a note that does not fit stops a payment before the signature', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    await expect(app.core.prepareSend({ ...payment, note: '€'.repeat(2000) })).rejects.toThrow(/too long|too large/)
    expect(app.view.sends).toHaveLength(0)
  })
})

describe('Payments', () => {
  test('a payment that the network has dropped is offered again', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    expect(await app.core.confirmSend((await app.core.prepareSend(payment)).id, PASSWORD)).toBe('sent')
    const [{ id, txid }] = app.view.sends
    chain.txs = chain.txs.filter(tx => tx.txid !== txid)
    chain.raw.delete(txid)
    app.workspace.sends[0].broadcastAt = Date.now() - 3_600_000
    await app.core.refresh()
    expect(app.view.sends[0].status).toBe('unknown')
    await app.core.retrySend(id)
    await app.core.refresh()
    expect(app.view.sends[0].status).toBe('sent')
  })

  test('the change index never goes back', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    const { rawTransaction } = chain
    chain.rawTransaction = async txid => {
      // A refresh that ends while the coins are checked
      app.workspace.nextIndex['0/1'] = 9

      return await rawTransaction.call(chain, txid)
    }
    await app.platform.createLock(app.context.requireSession(), { password: PASSWORD, amount: 10_000_000n, source: RESERVE }, 'register', 0, null)
    expect(app.workspace.nextIndex['0/1']).toBe(9)
  })

  test('a coin reported twice is not counted twice', async () => {
    const { app, chain } = await freshApp()
    await fundReserve(app, chain)
    const { utxos } = chain
    chain.utxos = async addresses => (await utxos.call(chain, addresses)).flatMap(utxo => [utxo, utxo])
    await app.core.refresh().catch(() => {})
    expect(app.view.totals.balance).toBe(100_000_000n)
  })
})

describe('Links', () => {
  test('a node behind the network does not open a closed link again', async () => {
    const { app, platform } = await registeredApp()
    await app.platform.synchronize()
    const id = await app.share.create('Auditor', PASSWORD)
    const before = structuredClone(platform.shares)
    await app.share.close(id, PASSWORD)
    const after = platform.shares
    platform.shares = before
    await app.share.refresh()
    expect(app.view.sharing.links).toHaveLength(0)
    platform.shares = after

    await app.share.setPublic({ enabled: true, password: PASSWORD, confirmation: 'Test Treasury' })
    const open = structuredClone(platform.shares)
    await app.share.setPublic({ enabled: false, password: PASSWORD, confirmation: '' })
    platform.shares = open
    await app.share.refresh()
    expect(app.view.sharing.public?.state).toBe('off')
  })
})

describe('Records of Platform', () => {
  test('a record of a wrong shape is reported and does not break the window', async () => {
    const { app, platform } = await registeredApp()
    await app.metadata.createProject({ name: 'A', description: '', website: '' })
    await app.platform.synchronize()
    const key = Buffer.from(app.workspace.metadataKey, 'hex')
    const document = platform.documents.find(({ documentType }) => documentType === 'record')

    for (const data of [{ name: { html: 1 }, accountIndex: 1 }, { name: 'A', accountIndex: 4_000_000_000 }]) {
      const recordId = document?.recordId as string
      Object.assign(document as object, { payload: app.context.cipher.encrypt(key, app.context.payloadContext(app.workspace, recordId), 'project', data as never), revision: (document?.revision ?? 0) + 1 })
      await app.platform.pull()
      expect(app.view.platform.lastError).toMatch(/could not be read/)
      expect(app.view.projects[0].name).toBe('A')
      expect(app.workspace.records.find(({ kind }) => kind === 'project')?.data).toMatchObject({ name: 'A', accountIndex: 1 })
    }
  })
})
