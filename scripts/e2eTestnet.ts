// End-to-end check of the controllers against the real testnet. Never runs on mainnet.
//
// Usage: tsx scripts/e2eTestnet.ts <mnemonic file> <profile dir> <phase>
//   setup    identity and Data Contract (costs about 0.2 tDASH, runs once)
//   work     projects, addresses, proposal, payment, synchronization
//   topUp    converts 0.02 tDASH to credits
//   names    registers DPNS names of a project
//   recover  restores into a new profile and compares it with the first one
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatCredits, formatDash, parseDash } from '../src/shared/money'
import { CoreController } from '../src/main/controllers/CoreController'
import { MetadataController } from '../src/main/controllers/MetadataController'
import { NameController } from '../src/main/controllers/NameController'
import { PlatformController } from '../src/main/controllers/PlatformController'
import { TreasuryController } from '../src/main/controllers/TreasuryController'
import { TreasuryContext } from '../src/main/TreasuryContext'
import { canonical } from '../src/main/services/PlatformService'

const [mnemonicFile, profile, phase] = process.argv.slice(2)
const PASSWORD = 'e2e test password'
const RESERVE = { projectIds: [null], addressIds: [] }

function app (root: string) {
  const context = new TreasuryContext({ root, kdfCost: 2 ** 14 })
  const core = new CoreController(context)

  return { context, core, treasury: new TreasuryController(context), metadata: new MetadataController(context), platform: new PlatformController(context, core) }
}

const step = (text: string): void => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`)

function assertEqual (name: string, a: unknown, b: unknown): void {
  if (canonical(a) !== canonical(b)) {
    console.log(`FAIL: ${name}`, a, b)
    process.exit(1)
  }

  console.log(`SUCCESS: ${name}`)
}

async function openProfile () {
  const { context, core, treasury, metadata, platform } = app(profile)
  const [item] = (await context.state()).treasuries

  if (item == null) {
    await treasury.restore({ network: 'testnet', mnemonic: await readFile(mnemonicFile, 'utf8'), passphrase: '', password: PASSWORD, descriptor: null })
  } else {
    await treasury.open(item.id, PASSWORD)
  }

  return { context, core, treasury, metadata, platform, workspace: context.requireSession().workspace }
}

async function setup (): Promise<void> {
  const { core, platform, workspace } = await openProfile()

  await core.refresh()
  step(`balance ${formatDash(workspace.core.utxos.reduce((sum, utxo) => sum + utxo.amount, 0n))}, warning ${workspace.core.warning}`)

  if (!workspace.recovery.complete) {
    step(`identities found: ${JSON.stringify(await platform.discover(PASSWORD))}`)
    await platform.startEmpty('E2E Treasury')
  }

  if (workspace.identity == null) {
    const unfinished = workspace.assetLocks.find(({ status }) => status !== 'done')
    const id = unfinished != null
      ? await platform.resumeLock(unfinished.id, PASSWORD)
      : await platform.register({ password: PASSWORD, amount: parseDash('0.3'), source: RESERVE })
    step(`identity ${id}, proof ${workspace.assetLocks[0].proof?.type}, lock ${workspace.assetLocks[0].txid}, credits ${formatCredits(workspace.platform.credits ?? 0n)}`)
  }

  await platform.unlock(PASSWORD)

  if (workspace.contractId == null) {
    step(`contract ${await platform.registerContract()}`)
    await platform.pull()
    step(`credits after the contract ${formatCredits(workspace.platform.credits ?? 0n)}`)
  }
}

async function work (): Promise<void> {
  const { context, core, metadata, platform, workspace } = await openProfile()
  await core.refresh()
  await platform.unlock(PASSWORD)

  if (context.recordsOf(workspace, 'project').length === 0) {
    for (const name of ['Patternity', 'EngiScrolls', 'DashABC', 'Ebiks']) {
      const projectId = await metadata.createProject({ name, description: `${name} project`, website: 'https://patternity.dev' })
      const addressId = await metadata.createAddress({ projectId, purpose: name === 'DashABC' ? 'DAO Proposal' : 'Donations', label: `${name} main`, description: '' })

      if (name === 'DashABC') {
        await metadata.saveFundingSource(null, { type: 'dao', projectId, addressId, name: 'DashABC January 2027', proposalHash: 'ab'.repeat(32), url: 'https://www.dashcentral.org/p/dashabc', description: 'Test proposal', archived: false })
      }
    }
  }

  // Measure the real price of every write
  let credits = await context.platformSource('testnet').balance(workspace.identity?.id ?? '')
  const source = context.platformSource('testnet')
  const write = source.writeDocument.bind(source)
  source.writeDocument = async (...args) => {
    const result = await write(...args)
    const after = await source.balance(args[1])
    step(`${args[2].documentType} ${args[2].documentId == null ? 'create' : 'replace'} payload ${args[2].payload.length} B: ${credits - after} credits`)
    credits = after

    return result
  }

  step(await platform.synchronize())

  if (workspace.sends.length === 0) {
    const target = context.recordsOf(workspace, 'address').find(({ data }) => data.purpose === 'DAO Proposal')
    const preview = await core.prepareSend({ source: RESERVE, recipient: target?.data.address ?? '', amount: parseDash('0.05'), allowMixing: false, note: 'E2E payment', category: 'DAO funding' })
    step(`prepared: fee ${preview.fee}, size ${preview.unsignedHex.length / 2}`)
    step(`payment ${await core.confirmSend(preview.id, PASSWORD)} ${workspace.sends[0].txid}`)

    const second = await core.confirmSend(preview.id, PASSWORD).then(() => 'accepted', (error: Error) => error.message)
    assertEqual('the same payment can not be confirmed twice', second, 'This payment was already processed or replaced, prepare it again')
  }

  const [project] = context.recordsOf(workspace, 'project')
  await metadata.updateProject(project.id, { ...project.data, description: `Updated ${new Date().toISOString()}` })
  step(await platform.synchronize())
  step(`again: ${await platform.synchronize()}`)
  await new Promise(resolve => setTimeout(resolve, 4_000))
  await core.refresh()
  const view = context.view(context.requireSession())
  step(`total ${formatDash(view.totals.balance)}, DashABC ${formatDash(view.projects[2].totals.balance)}, sent ${formatDash(view.totals.sent)}, fees ${formatDash(view.totals.fees)}, warning ${view.core.warning}`)
  const { totals } = view
  assertEqual('balance = received - sent - fees', totals.balance.toString(), (totals.received - totals.sent - totals.fees).toString())
}

async function recover (): Promise<void> {
  const original = await openProfile()
  const root = await mkdtemp(join(tmpdir(), 'patternity-treasury-e2e-'))

  try {
    const { context, core, treasury, platform } = app(root)
    const { contractId } = original.workspace
    // The registry of a released build knows the contract, the descriptor is the other way
    const descriptor = context.contractRegistry.testnet === contractId ? null : original.treasury.descriptor()
    step(descriptor == null ? 'recovery phrase only' : 'recovery phrase and descriptor')
    await treasury.restore({ network: 'testnet', mnemonic: await readFile(mnemonicFile, 'utf8'), passphrase: '', password: 'another password', descriptor })
    step(`discovered ${JSON.stringify(await platform.discover('another password'))}`)
    await Promise.all([core.refresh(), original.core.refresh()])

    const restored = context.requireSession().workspace
    const sorted = (records: typeof restored.records) => records.map(({ id, kind, data, documentId, revision }) => ({ id, kind, data, documentId, revision })).sort((a, b) => a.id < b.id ? -1 : 1)
    const before = original.context.view(original.context.requireSession())
    const after = context.view(context.requireSession())

    assertEqual('identity', restored.identity, original.workspace.identity)
    assertEqual('treasury id', restored.treasuryId, original.workspace.treasuryId)
    assertEqual('encryption key', restored.metadataKey, original.workspace.metadataKey)
    assertEqual(`records (${restored.records.length})`, sorted(restored.records), sorted(original.workspace.records))
    assertEqual('derivation paths', after.addresses.map(({ path, address }) => `${path} ${address}`).sort(), before.addresses.map(({ path, address }) => `${path} ${address}`).sort())
    assertEqual(`history (${after.transactions.length})`, after.transactions.map(({ txid, amount, fee, note }) => [txid, amount, fee, note]), before.transactions.map(({ txid, amount, fee, note }) => [txid, amount, fee, note]))
    assertEqual('balances', Object.values(after.totals), Object.values(before.totals))
    const owned = Object.values(original.workspace.projectIdentities).map(({ identityId, names }) => [identityId, names])
    assertEqual(`DPNS names (${owned.flatMap(([, names]) => names).length})`, Object.values(restored.projectIdentities).map(({ identityId, names }) => [identityId, names]), owned)
    assertEqual('nothing is pending after the recovery', after.platform.pending.length, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function topUp (): Promise<void> {
  const { core, platform, workspace } = await openProfile()
  await core.refresh()
  await platform.pull()
  const before = workspace.platform.credits ?? 0n
  await platform.topUp({ password: PASSWORD, amount: parseDash('0.02'), source: RESERVE })
  const added = (workspace.platform.credits ?? 0n) - before
  step(`credits ${formatCredits(before)} + ${formatCredits(added)}, proof ${workspace.assetLocks.at(-1)?.proof?.type}`)
  assertEqual('credits have grown', added > 1_900_000_000n, true)
}

// One ordinary and one contested name for the project Ebiks
async function names (): Promise<void> {
  const { context, core, platform, workspace } = await openProfile()
  const controller = new NameController(context, platform)
  await core.refresh()
  await platform.pull()
  const projectId = context.recordsOf(workspace, 'project').find(({ data }) => data.name === 'Ebiks')?.id ?? ''

  for (const label of ['ebiks2027', 'treasury-app-test']) {
    const check = await controller.check(projectId, label)
    step(`${label}: contested ${check.contested}, problem ${check.problem}, to lock ${formatDash(check.funding)}`)

    if (check.problem == null) {
      const before = (workspace.projectIdentities[projectId]?.credits ?? 0n) + check.funding * 1000n
      step(await controller.register({ projectId, label, password: PASSWORD, source: RESERVE }))
      step(`spent ${formatCredits(before - (workspace.projectIdentities[projectId].credits ?? 0n))}`)
      await core.refresh()
    }
  }

  await controller.refresh(projectId)
  console.log(workspace.projectIdentities[projectId])
}

const phases: Record<string, () => Promise<void>> = { setup, work, topUp, names, recover }

phases[phase]().then(() => process.exit(0), error => {
  console.error('FAIL:', error)
  process.exit(1)
})
