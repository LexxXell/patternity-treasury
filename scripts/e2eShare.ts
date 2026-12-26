// End-to-end check of the sharing links against the real testnet. Never runs on mainnet.
//
// Usage: tsx scripts/e2eShare.ts <mnemonic file of a funded testnet wallet> <work dir> <phase>
//   contract  registers the contract of the links with the identity of the funded wallet, runs once
//   prepare   a new wallet with an identity and one published project, paid by the funded wallet, runs once
//   links     creates, opens, updates, recovers and closes links, and measures the price of every write
//   records   a contact and funding sources: published, restored from the phrase, seen or not seen by a link
//   donate    0.001 DASH from the funded wallet to the new one, through the donation of the application
// The new wallet is written to <work dir>/share.mnemonic, the links that stay open to <work dir>/links.json.
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { formatCredits, formatDash, parseDash } from '../src/shared/money'
import { CoreController } from '../src/main/controllers/CoreController'
import { DonationController } from '../src/main/controllers/DonationController'
import { MetadataController } from '../src/main/controllers/MetadataController'
import { PlatformController } from '../src/main/controllers/PlatformController'
import { ShareController } from '../src/main/controllers/ShareController'
import { TreasuryController } from '../src/main/controllers/TreasuryController'
import type { WorkspaceStore } from '../src/main/services/WorkspaceStore'
import { TreasuryContext } from '../src/main/TreasuryContext'
import { loadRecords, openSession } from '../src/viewer/access'

const [mnemonicFile, dir, phase] = process.argv.slice(2)
const PASSWORD = 'e2e test password'
const NAME = 'Share E2E'
const RESERVE = { projectIds: [null], addressIds: [] }
const walletFile = join(dir, 'share.mnemonic')

const step = (text: string): void => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`)

function check (name: string, passed: boolean, details: unknown = ''): void {
  console.log(`${passed ? 'SUCCESS' : 'FAIL'}: ${name}`, passed ? '' : details)

  if (!passed) {
    process.exitCode = 1
  }
}

function app (root: string) {
  const context = new TreasuryContext({ root, kdfCost: 2 ** 14 })
  const core = new CoreController(context)
  const platform = new PlatformController(context, core)

  return { context, core, platform, treasury: new TreasuryController(context), metadata: new MetadataController(context), share: new ShareController(context, platform) }
}

async function openProfile (name: string, file: string) {
  const opened = app(join(dir, name))
  const [item] = (await opened.context.state()).treasuries

  if (item == null) {
    await opened.treasury.restore({ network: 'testnet', mnemonic: (await readFile(file, 'utf8')).trim(), passphrase: '', password: PASSWORD, descriptor: null })
    await opened.platform.discover(PASSWORD)
  } else {
    await opened.treasury.open(item.id, PASSWORD)
  }

  await opened.core.refresh()

  return { ...opened, workspace: opened.context.requireSession().workspace }
}

type Opened = Awaited<ReturnType<typeof openProfile>>

const view = ({ context }: Pick<Opened, 'context'>) => context.view(context.requireSession())

async function waitFor (what: string, ready: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await ready()) {
      return
    }

    await new Promise(resolve => setTimeout(resolve, 2_000))
  }

  throw new Error(`${what} did not happen in time`)
}

/** What a stranger with only the link sees */
async function visit (link: string) {
  const context = new TreasuryContext({ root: '', readOnly: true, store: { list: async () => [], writeWorkspace: async () => {} } as unknown as WorkspaceStore })
  const core = new CoreController(context)
  await openSession(context, link)
  await loadRecords(context, new PlatformController(context, core))
  await core.refresh()

  return view({ context })
}

const refusal = async (work: Promise<unknown>): Promise<string> => await work.then(() => 'nothing was refused', (error: Error) => error.message)

async function contract (): Promise<void> {
  const { context, platform, workspace } = await openProfile('payer', mnemonicFile)
  const source = context.platformSource('testnet')
  const identityId = workspace.identity?.id ?? ''
  let credits = await source.balance(identityId)
  step(`credits ${formatCredits(credits)}`)

  if (credits < 25_000_000_000n) {
    await platform.topUp({ password: PASSWORD, amount: parseDash('0.25'), source: RESERVE })
    credits = await source.balance(identityId)
    step(`credits after the top up ${formatCredits(credits)}`)
  }

  await platform.unlock(PASSWORD)
  const { signer } = context.requireSession()

  if (signer == null) {
    throw new Error('Signing is locked')
  }

  step(`contract ${await source.registerContract(identityId, signer, 'share')}`)
  await new Promise(resolve => setTimeout(resolve, 4_000))
  step(`price ${formatCredits(credits - await source.balance(identityId))} DASH`)
}

async function prepare (): Promise<void> {
  if (!existsSync(walletFile)) {
    const { context } = app(join(dir, 'none'))
    await writeFile(walletFile, context.keys.generateMnemonic(12), { mode: 0o600 })
  }

  const owner = await openProfile('owner', walletFile)

  if (!owner.workspace.recovery.complete) {
    await owner.platform.startEmpty(NAME)
  }

  if (view(owner).totals.balance === 0n && owner.workspace.identity == null) {
    const payer = await openProfile('payer', mnemonicFile)
    const preview = await payer.core.prepareSend({ source: RESERVE, recipient: owner.context.derive(owner.workspace, 0, 0, 0), amount: parseDash('0.2'), allowMixing: false, note: 'Share E2E', category: 'Other' })
    step(`funding ${await payer.core.confirmSend(preview.id, PASSWORD)}`)
    await waitFor('The funding', async () => { await owner.core.refresh(); return view(owner).totals.balance > 0n })
  }

  if (owner.workspace.identity == null) {
    const unfinished = owner.workspace.assetLocks.find(({ status }) => status !== 'done')
    step(`identity ${unfinished != null ? await owner.platform.resumeLock(unfinished.id, PASSWORD) : await owner.platform.register({ password: PASSWORD, amount: parseDash('0.1'), source: RESERVE })}`)
  }

  await owner.platform.unlock(PASSWORD)

  if (view(owner).projects.length === 0) {
    await owner.metadata.createProject({ name: 'Garden', description: 'A test project', website: '' })
  }

  step(await owner.platform.synchronize())
}

async function links (): Promise<void> {
  const owner = await openProfile('owner', walletFile)
  const { context, share, metadata, platform, workspace } = owner
  const source = context.platformSource('testnet')
  const identityId = workspace.identity?.id ?? ''
  const credits = async (): Promise<bigint> => await source.balance(identityId)
  let last = await credits()

  // Measure the real price of every write
  for (const method of ['writeDocument', 'writeShare'] as const) {
    const write = source[method].bind(source) as (...args: unknown[]) => Promise<{ documentId: string }>
    Object.assign(source, {
      [method]: async (...args: unknown[]) => {
        const { documentType, documentId } = args[2] as { documentType: string, documentId: string | null }
        const result = await write(...args)
        let now = await credits()

        for (let attempt = 0; now === last && attempt < 5; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 1_000))
          now = await credits()
        }

        step(`${documentType} ${documentId == null ? 'create' : 'replace'}: ${last - now} credits = ${formatCredits(last - now)} DASH`)
        last = now

        return result
      }
    })
  }

  await share.refresh()

  for (const { id, label } of view(owner).sharing.links) {
    step(`left from an earlier run: ${label}`)
    await share.close(id, PASSWORD)
  }

  const stamp = new Date().toISOString().slice(11, 19)
  const auditor = await share.create(`Auditor ${stamp}`, PASSWORD)
  const partner = await share.create(`Partner ${stamp}`, PASSWORD)
  const [auditorUrl, partnerUrl] = [await share.reveal(auditor, PASSWORD), await share.reveal(partner, PASSWORD)]
  check(`a private link has 22 characters, the whole address ${auditorUrl.length}`, /#p\/[\w-]{22}$/.test(auditorUrl))

  const seen = await visit(auditorUrl)
  check('the viewer sees the same projects and balance', seen.totals.balance === view(owner).totals.balance && seen.projects.length === view(owner).projects.length, [formatDash(seen.totals.balance), seen.projects.length])

  const name = `Project ${stamp}`
  await metadata.createProject({ name, description: '', website: '' })
  await platform.unlock(PASSWORD)
  await share.prepareRecords()
  step(await platform.synchronize())
  check('a new project appears in the same link', (await visit(auditorUrl)).projects.some(project => project.name === name))

  await share.setPublic({ enabled: true, password: PASSWORD, confirmation: NAME })
  const publicUrl = view(owner).sharing.public?.url ?? ''
  check(`a public link has 11 characters, the whole address ${publicUrl.length}`, /#u\/[\w-]{11}$/.test(publicUrl))
  check('the public link opens', (await visit(publicUrl)).treasury.name === NAME)

  await share.setPublic({ enabled: false, password: PASSWORD, confirmation: '' })
  check('the public link closes', /closed this link/.test(await refusal(visit(publicUrl))))
  await share.setPublic({ enabled: true, password: PASSWORD, confirmation: NAME })
  check('it opens again at the same address', view(owner).sharing.public?.url === publicUrl && (await visit(publicUrl)).treasury.name === NAME)

  const root = await mkdtemp(join(dir, 'recovered-'))

  try {
    const recovered = app(root)
    await recovered.treasury.restore({ network: 'testnet', mnemonic: (await readFile(walletFile, 'utf8')).trim(), passphrase: '', password: PASSWORD, descriptor: null })
    await recovered.platform.discover(PASSWORD)
    await recovered.share.refresh()
    const sharing = view(recovered).sharing
    check('the phrase alone brings back both links and the public address', sharing.links.length === 2 && sharing.public?.url === publicUrl, sharing)
    check('the recovered link is the same', await recovered.share.reveal(auditor, PASSWORD) === auditorUrl)
    await recovered.share.close(auditor, PASSWORD)
  } finally {
    await rm(root, { recursive: true, force: true })
  }

  check('a link closed after the recovery does not open', /closed this link/.test(await refusal(visit(auditorUrl))))
  check('the other link still works', (await visit(partnerUrl)).projects.length === view(owner).projects.length)
  const last22 = partnerUrl.at(-3) === 'A' ? 'B' : 'A'
  check('a wrong secret opens nothing', /knows no such link/.test(await refusal(visit(`${partnerUrl.slice(0, -3)}${last22}${partnerUrl.slice(-2)}`))))
  await share.refresh()
  check('the first computer knows about the closed link', view(owner).sharing.links.length === 1, view(owner).sharing)

  // Another identity tries to overwrite the public document
  const payer = await openProfile('payer', mnemonicFile)
  await payer.platform.unlock(PASSWORD)
  const { signer } = payer.context.requireSession()
  const contractId = payer.context.shareContracts.testnet ?? ''
  const [target] = await source.shareDocuments(contractId, { ownerId: identityId, documentType: 'publicAccess' })
  const thief = payer.workspace.identity?.id ?? ''
  const attack = async (documentId: string | null): Promise<string> => await refusal((async () => {
    const nonce = await payer.context.platformSource('testnet').contractNonce(thief, contractId)

    return await payer.context.platformSource('testnet').writeShare(contractId, thief, { documentType: 'publicAccess', properties: target.properties, documentId, revision: documentId == null ? 1 : target.revision + 1 }, nonce + 1n, signer as never)
  })())
  const [overwritten, copied] = [await attack(target.documentId), await attack(null)]
  step(`the network answers the foreign owner: ${overwritten.slice(0, 160)}`)
  step(`the network answers the copy: ${copied.slice(0, 160)}`)
  const [after] = await source.shareDocuments(contractId, { publicId: target.properties.publicId })
  check('nobody else can change or copy the public document', overwritten !== 'nothing was refused' && copied !== 'nothing was refused' && after.ownerId === identityId && after.revision === target.revision, [overwritten, copied])

  await writeFile(join(dir, 'links.json'), JSON.stringify({ privateUrl: partnerUrl, publicUrl, closedUrl: auditorUrl, legacyUrl: await share.viewLink(PASSWORD), balance: view(owner).totals.balance.toString(), projects: view(owner).projects.map(project => project.name) }), { mode: 0o600 })
}

async function records (): Promise<void> {
  const { metadata, platform, share, ...owner } = await openProfile('owner', walletFile)
  await platform.unlock(PASSWORD)
  await platform.synchronize()
  const project = view(owner).projects[0]
  const contact = { name: 'Contact of the check', address: 'yXMdWkpWrn2zhc8a4npbL3k5Ya8wBKAkSS', note: 'Private note' }

  if (!view(owner).contacts.some(({ name }) => name === contact.name)) {
    await metadata.saveContact(null, contact)
  }

  for (const [type, name] of [['grant', 'Grant of the check'], ['dao', 'Proposal of the check']] as const) {
    if (!view(owner).fundingSources.some(source => source.name === name)) {
      await metadata.saveFundingSource(null, { type, projectId: project.id, addressId: null, name, proposalHash: type === 'dao' ? 'ab'.repeat(32) : '', url: '', description: '', archived: false })
    }
  }

  await platform.synchronize()
  check('everything is published', view(owner).platform.pending.length === 0, view(owner).platform)
  const expected = view(owner).fundingSources.map(({ type, name, proposalHash }) => `${type} ${name} ${proposalHash}`).sort()
  step(`funding sources: ${expected.map(line => line.slice(0, 40)).join(', ')}`)

  const profile = `restored-${Date.now()}`
  const [restored, visitor] = await Promise.all([openProfile(profile, walletFile), share.viewLink(PASSWORD).then(visit)])
  const same = ({ fundingSources }: ReturnType<typeof view>): boolean => fundingSources.map(({ type, name, proposalHash }) => `${type} ${name} ${proposalHash}`).sort().join() === expected.join()
  check('the phrase restores the funding sources', same(view(restored)), view(restored).fundingSources)
  check('the phrase restores the contacts', view(restored).contacts.some(({ name, address, note }) => name === contact.name && address === contact.address && note === contact.note), view(restored).contacts)
  check('a link shows the funding sources', same(visitor), visitor.fundingSources)
  check('a link shows no contacts', visitor.contacts.length === 0 && !JSON.stringify(visitor, (_, value) => typeof value === 'bigint' ? value.toString() : value).includes(contact.name), visitor.contacts)
  await rm(join(dir, profile), { recursive: true })
}

/** The funded wallet donates 0.001 DASH to the new one, whose treasury is public */
async function donate (): Promise<void> {
  const owner = await openProfile('owner', walletFile)
  await owner.platform.unlock(PASSWORD)

  if (!view(owner).addresses.some(({ projectId, purpose, archived }) => projectId == null && purpose === 'Donations' && !archived)) {
    await owner.metadata.createAddress({ projectId: null, purpose: 'Donations', label: 'Donations of the check', description: '' })
  }

  if (view(owner).sharing.public?.state !== 'active') {
    await owner.share.setPublic({ enabled: true, password: PASSWORD, confirmation: view(owner).treasury.name })
  }

  await owner.platform.synchronize()
  const payer = await openProfile('payer', mnemonicFile)
  const donations = new DonationController(payer.context, payer.core)
  check('no recipient is built in', await refusal(donations.recipients()).then(text => text.includes('not available')))
  payer.context.donations.testnet = { identityId: owner.workspace.identity?.id ?? '', treasuryId: owner.workspace.treasuryId, projectId: null }
  const [recipient] = await donations.recipients()
  const expected = view(owner).addresses.filter(({ projectId, purpose, archived }) => projectId == null && purpose === 'Donations' && !archived).map(({ address }) => address)
  check('the address is read from Platform', expected.includes(recipient.address), recipient)
  check('another address is refused', (await refusal(donations.prepare({ projectId: null, address: view(owner).addresses[0].address === recipient.address ? 'x' : view(owner).addresses[0].address, amount: 100_000n }))).includes('changed'))
  const preview = await donations.prepare({ projectId: null, address: recipient.address, amount: 100_000n })
  check('the network accepts the donation', await payer.core.confirmSend(preview.id, PASSWORD) === 'sent')
  const [entry] = view(payer).transactions
  check('the history shows a donation', entry.direction === 'outgoing' && entry.category === 'Donation' && entry.amount === 100_000n, entry)
  await waitFor('The donation', async () => {
    await owner.core.refresh()

    return view(owner).transactions.some(({ txid }) => txid === entry.txid)
  })
  check('the recipient has it', true)
}

await mkdir(dir, { recursive: true })
const phases: Record<string, () => Promise<void>> = { contract, prepare, links, records, donate }

phases[phase]().then(() => process.exit(), error => {
  console.error('FAIL:', error)
  process.exit(1)
})
