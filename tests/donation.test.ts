import { describe, expect, test } from 'vitest'
import { DASH } from '../src/shared/assets'
import { DONATION_REGISTRY } from '../src/shared/constants'
import { donationOptions, type DonationRecipient } from '../src/shared/donation'
import type { AddressData, WalletView } from '../src/shared/types'
import { DonationController } from '../src/main/controllers/DonationController'
import { createApp, freshApp, fundReserve, PASSWORD, registeredApp, restore } from './fakes'

const DONOR = 'legal winner thank year wave sausage worth useful legal winner thank yellow'

/** A public treasury with a donation address, and another wallet that wants to donate */
async function setup () {
  const { app: owner, chain, platform } = await registeredApp()
  const id = await owner.metadata.createAddress({ projectId: null, purpose: 'Donations', label: 'Donate', description: '' })
  await owner.metadata.createAddress({ projectId: null, purpose: 'Other', label: 'Salaries', description: '' })
  await owner.platform.synchronize()
  await owner.share.setPublic({ enabled: true, password: PASSWORD, confirmation: 'Test Treasury' })
  await owner.platform.synchronize()
  const config = { identityId: owner.workspace.identity?.id ?? '', treasuryId: owner.workspace.treasuryId, projectId: null }
  const donor = createApp(chain, platform, { donations: { mainnet: null, testnet: config } })
  await restore(donor, DONOR)
  await donor.platform.discover(PASSWORD)
  await donor.platform.startEmpty('Donor')
  await fundReserve(donor, chain)
  const address = owner.view.addresses.find(address => address.id === id)?.address as string

  return { owner, donor, chain, config, id, address, donations: new DonationController(donor.context, donor.core) }
}

describe('Donations', () => {
  test('without a recipient of the network nothing can be sent', async () => {
    // Mainnet needs its own treasury, never the one of testnet
    expect(DONATION_REGISTRY.mainnet).toBeNull()
    expect(DONATION_REGISTRY.testnet?.projectId).toBeNull()
    const { app } = await freshApp()
    await expect(new DonationController(app.context, app.core).recipients()).rejects.toThrow(/not available on testnet/)
  })

  test('the address comes from the records of the owner and the payment is an ordinary one', async () => {
    const { donor, donations, address, chain } = await setup()
    expect(await donations.recipients()).toEqual([{ organization: 'Test Treasury', network: 'testnet', asset: DASH, address }])
    const preview = await donations.prepare({ projectId: null, address, amount: 1_000_000n })
    expect(preview).toMatchObject({ recipient: address, amount: 1_000_000n })
    await expect(donor.core.confirmSend(preview.id, 'wrong password')).rejects.toThrow()
    expect(await donor.core.confirmSend(preview.id, PASSWORD)).toBe('sent')
    chain.mine()
    await donor.core.refresh()
    expect(donor.view.transactions[0]).toMatchObject({ direction: 'outgoing', amount: 1_000_000n, category: 'Donation', counterparties: [{ address, amount: 1_000_000n }] })
    await expect(donations.prepare({ projectId: null, address, amount: 10_000_000_000n })).rejects.toThrow(/Insufficient/)
  })

  test('a changed address is never replaced silently, an archived one is not used', async () => {
    const { owner, donations, address, id } = await setup()
    await owner.metadata.updateAddress(id, { label: 'Old', purpose: 'Donations', description: '', archived: true })
    await owner.platform.synchronize()
    await expect(donations.recipients()).rejects.toThrow(/no address for donations/)
    await owner.metadata.createAddress({ projectId: null, purpose: 'Donations', label: 'New', description: '' })
    await owner.platform.synchronize()
    expect((await donations.recipients())[0].address).not.toBe(address)
    await expect(donations.prepare({ projectId: null, address, amount: 1_000_000n })).rejects.toThrow(/changed its donation address/)
  })

  test('another identity, a closed treasury and a foreign address are refused', async () => {
    const { owner, donor, donations, config, id } = await setup()
    donor.context.donations.testnet = { ...config, identityId: 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec' }
    await expect(donations.recipients()).rejects.toThrow(/not public/)
    donor.context.donations.testnet = config
    const record = owner.context.record(owner.workspace, 'address', id)
    owner.context.putRecord(owner.workspace, 'address', id, { ...(record?.data as AddressData), address: 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U' })
    await owner.platform.synchronize()
    await expect(donations.recipients()).rejects.toThrow(/can not be verified/)
    await owner.share.setPublic({ enabled: false, password: PASSWORD, confirmation: '' })
    await expect(donations.recipients()).rejects.toThrow(/not public/)
  })

  test('wallets match by network, blockchain and token, never by the symbol', () => {
    const wallet: WalletView = { network: 'testnet', canSpend: true, asset: DASH, balance: 1n, accounts: [] }
    const recipient: DonationRecipient = { organization: 'P', network: 'testnet', asset: { ...DASH, symbol: 'OTHER' }, address: 'y' }
    expect(donationOptions([recipient], [wallet])).toHaveLength(1)
    expect(donationOptions([{ ...recipient, network: 'mainnet' }], [wallet])).toEqual([])
    expect(donationOptions([{ ...recipient, asset: { ...DASH, token: 'contract' } }], [wallet])).toEqual([])
    expect(donationOptions([recipient], [{ ...wallet, canSpend: false }])).toEqual([])
  })
})
