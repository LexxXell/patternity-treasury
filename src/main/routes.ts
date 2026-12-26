import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import type { Api, Channel, Input, Output, Reply } from '../shared/api'
import { MAX_CONTACT_NOTE, MAX_DESIGN_LENGTH, MAX_DUST_LIMIT, MAX_LINK_LABEL, MAX_PICTURE_BYTES } from '../shared/constants'
import { FUNDING_TYPES, type FundingType } from '../shared/funding'
import { CoreController } from './controllers/CoreController'
import { DonationController } from './controllers/DonationController'
import { ExportController } from './controllers/ExportController'
import { MetadataController } from './controllers/MetadataController'
import { NameController } from './controllers/NameController'
import { PlatformController } from './controllers/PlatformController'
import { PriceController } from './controllers/PriceController'
import { ShareController } from './controllers/ShareController'
import { TreasuryController } from './controllers/TreasuryController'
import { writeAtomic } from './services/WorkspaceStore'
import type { TreasuryContext } from './TreasuryContext'

/** Parts of the desktop the routes need, replaced in tests */
export interface Desktop {
  pickSavePath: (name: string) => Promise<string | null>
  pickOpenPath: (title: string) => Promise<string | null>
  openExternal: (url: string) => Promise<void>
}

interface Route<K extends Channel> {
  schema: z.ZodType<Input<K>>
  run: (input: Input<K>) => Promise<Output<K>> | Output<K>
}

export type Routes = { [K in Channel]: Route<K> }

const nothing = z.null()
const id = z.string().min(1).max(100)
const name = z.string().trim().min(1, 'Name is required').max(100)
const text = z.string().trim().max(2000)
const password = z.string().min(1, 'Enter the master password').max(1000)
const passphrase = z.string().max(1000)
const network = z.enum(['mainnet', 'testnet'])
const amount = z.bigint().positive('Amount must be greater than zero').max(21_000_000n * 100_000_000n)
const txid = z.string().regex(/^[0-9a-f]{64}$/)
const identifier = z.string().trim().regex(/^[1-9A-HJ-NP-Za-km-z]{42,44}$/, 'This is not a Platform identifier')
const website = z.string().trim().max(500).refine(value => value === '' || isWebsite(value), 'Website must start with https://')
const source = z.strictObject({ projectIds: z.array(id.nullable()).min(1, 'Select where to pay from').max(1000), addressIds: z.array(id).max(1000) })
const label = z.string().trim().toLowerCase().max(68).transform(value => value.replace(/\.dash$/, ''))
const project = { name, description: text, website }
const address = { label: name, purpose: name, description: text }
const funding = z.strictObject({ password, amount, source })

export function isWebsite (value: string): boolean {
  try {
    const { protocol, username, password } = new URL(value)

    return protocol === 'https:' && username === '' && password === ''
  } catch {
    return false
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function isPng (bytes: Uint8Array): boolean {
  return bytes.length <= MAX_PICTURE_BYTES && PNG_SIGNATURE.equals(bytes.subarray(0, 8))
}

export function createRoutes (context: TreasuryContext, desktop: Desktop): Routes {
  const treasury = new TreasuryController(context)
  const metadata = new MetadataController(context)
  const core = new CoreController(context)
  const platform = new PlatformController(context, core)
  const donations = new DonationController(context, core)
  const prices = new PriceController(context)
  const names = new NameController(context, platform)
  const reports = new ExportController(context)
  const share = new ShareController(context, platform)
  let descriptor: unknown = null

  const save = async (fileName: string, write: (path: string) => Promise<void>): Promise<{ path: string } | null> => {
    const path = await desktop.pickSavePath(fileName)

    if (path == null) {
      return null
    }

    await write(path)

    return { path }
  }

  const fileName = (kind: string): string => `patternity-treasury-${context.requireSession().id}-${kind}.json`

  return {
    'state.get': { schema: nothing, run: async () => await context.state() },
    'app.openLink': {
      schema: z.strictObject({ kind: z.enum(['transaction', 'website']), value: z.string().max(500) }),
      run: async ({ kind, value }) => {
        if (kind === 'website') {
          if (!isWebsite(value)) {
            throw new Error('Only https links can be opened')
          }

          await desktop.openExternal(new URL(value).toString())
          return
        }

        await desktop.openExternal(context.chain.explorerUrl(context.requireSession().workspace.network, txid.parse(value)))
      }
    },

    'treasury.beginCreate': { schema: z.strictObject({ words: z.union([z.literal(12), z.literal(24)]) }), run: ({ words }) => treasury.beginCreate(words) },
    'treasury.cancelCreate': { schema: nothing, run: () => treasury.cancelCreate() },
    'treasury.finishCreate': {
      schema: z.strictObject({ network, name, passphrase, password, answers: z.array(z.strictObject({ position: z.int().min(0).max(23), word: z.string().max(20) })).max(24) }),
      run: async input => await treasury.finishCreate(input)
    },
    'treasury.restore': {
      schema: z.strictObject({ network, mnemonic: z.string().max(1000), passphrase, password, useDescriptor: z.boolean() }),
      run: async ({ useDescriptor, ...input }) => {
        await treasury.restore({ ...input, descriptor: useDescriptor ? descriptor : null })
        descriptor = null
      }
    },
    'treasury.open': { schema: z.strictObject({ id, password }), run: async ({ id, password }) => await treasury.open(id, password) },
    'treasury.openWithKeyring': { schema: z.strictObject({ id }), run: async ({ id }) => await treasury.openWithKeyring(id) },
    'treasury.setLabel': { schema: z.strictObject({ id, label: z.string().trim().max(60) }), run: async ({ id, label }) => await treasury.setLabel(id, label) },
    'treasury.remove': { schema: z.strictObject({ id, confirmation: z.string().max(100) }), run: async ({ id, confirmation }) => await treasury.remove(id, confirmation) },
    'treasury.lock': { schema: nothing, run: () => treasury.lock() },
    'treasury.close': { schema: nothing, run: () => treasury.close() },
    'treasury.setPin': { schema: z.strictObject({ password, pin: z.string().max(10), limit: amount.nullable() }), run: async input => await treasury.setPin(input.password, input.pin, input.limit) },
    'treasury.removePin': { schema: nothing, run: async () => await treasury.removePin() },
    'treasury.changePassword': { schema: z.strictObject({ current: password, next: password }), run: async ({ current, next }) => await treasury.changePassword(current, next) },
    'treasury.setKeyring': { schema: z.strictObject({ enabled: z.boolean() }), run: async ({ enabled }) => await treasury.setKeyring(enabled) },
    'treasury.updateSettings': { schema: z.strictObject({ autoLockMinutes: z.int().min(1).max(240), hideOnLock: z.boolean(), dustLimit: z.bigint().min(0n).max(MAX_DUST_LIMIT), showPrice: z.boolean() }), run: async settings => await treasury.updateSettings(settings) },
    'treasury.update': { schema: z.strictObject(project), run: async input => await treasury.updateTreasury(input) },

    'share.create': { schema: z.strictObject({ label: z.string().trim().min(1, 'Name the link').max(MAX_LINK_LABEL), password }), run: async ({ label, password }) => await share.create(label, password) },
    'share.reveal': { schema: z.strictObject({ id, password }), run: async ({ id, password }) => await share.reveal(id, password) },
    'share.close': { schema: z.strictObject({ id, password }), run: async ({ id, password }) => await share.close(id, password) },
    'share.setPublic': { schema: z.strictObject({ enabled: z.boolean(), password, confirmation: z.string().max(100) }), run: async input => await share.setPublic(input) },
    'share.refresh': { schema: nothing, run: async () => await share.refresh() },
    'share.retry': { schema: z.strictObject({ password }), run: async ({ password }) => await share.retry(password) },
    'share.viewLink': { schema: z.strictObject({ password }), run: async ({ password }) => await share.viewLink(password) },

    'card.setDesign': {
      schema: z.strictObject({ design: z.strictObject({ html: z.string(), css: z.string() }).refine(({ html, css }) => html.length + css.length <= MAX_DESIGN_LENGTH, 'The design is too long').nullable() }),
      run: async ({ design }) => await share.setCardDesign(design)
    },
    'card.save': {
      schema: z.strictObject({ kind: z.enum(['private', 'public']), png: z.instanceof(Uint8Array).refine(isPng, 'This is not a PNG picture') }),
      run: async ({ kind, png }) => await save(`patternity-treasury-${kind}-link.png`, async path => await writeAtomic(path, png))
    },

    'backup.pickDescriptor': {
      schema: nothing,
      run: async () => {
        const path = await desktop.pickOpenPath('Open a recovery descriptor')

        if (path == null) {
          return null
        }

        const content = await readFile(path, 'utf8')

        if (content.length > 10_000) {
          throw new Error('File is not a recovery descriptor of Patternity Treasury')
        }

        descriptor = JSON.parse(content)

        return { name: basename(path) }
      }
    },
    'backup.saveDescriptor': { schema: nothing, run: async () => await save(fileName('recovery-descriptor'), async path => await writeAtomic(path, JSON.stringify(treasury.descriptor(), null, 2))) },
    'backup.saveWallet': { schema: nothing, run: async () => await save(fileName('wallet-backup'), async path => await treasury.exportWalletBackup(path)) },
    'backup.restoreWallet': {
      schema: z.strictObject({ password }),
      run: async ({ password }) => {
        const path = await desktop.pickOpenPath('Open a wallet backup')

        if (path == null) {
          return null
        }

        await treasury.restoreWalletBackup(path, password)

        return { path }
      }
    },
    'backup.saveMetadata': { schema: z.strictObject({ password }), run: async ({ password }) => await save(fileName('metadata-backup'), async path => await treasury.exportMetadataBackup(path, password)) },
    'backup.importMetadata': {
      schema: z.strictObject({ password }),
      run: async ({ password }) => {
        const path = await desktop.pickOpenPath('Open a metadata backup')

        return path != null ? await treasury.importMetadataBackup(path, password) : null
      }
    },
    'report.save': {
      schema: z.strictObject({
        report: z.enum(['projects', 'addresses', 'balances', 'transactions', 'incoming', 'funding', 'dao', 'expenses']),
        scope: z.strictObject({ projectId: id.nullable().optional(), addressId: id.optional() })
      }),
      run: async ({ report, scope }) => {
        const { name, csv } = reports.report(report, scope)

        return await save(name, async path => await writeAtomic(path, csv))
      }
    },

    'project.create': { schema: z.strictObject(project), run: async input => await metadata.createProject(input) },
    'project.setChange': { schema: z.strictObject({ id, toSource: z.boolean(), password: z.string().max(1000) }), run: async ({ id, toSource, password }) => await metadata.setChange(id, toSource, password) },
    'project.update': { schema: z.strictObject({ ...project, id, archived: z.boolean() }), run: async ({ id, ...input }) => await metadata.updateProject(id, input) },
    'address.create': { schema: z.strictObject({ ...address, projectId: id.nullable() }), run: async input => await metadata.createAddress(input) },
    'address.update': { schema: z.strictObject({ ...address, id, archived: z.boolean() }), run: async ({ id, ...input }) => await metadata.updateAddress(id, input) },
    'funding.save': {
      schema: z.strictObject({
        id: id.nullable(),
        projectId: id.nullable(),
        addressId: z.union([id, z.literal('new')]).nullable(),
        type: z.enum(Object.keys(FUNDING_TYPES) as FundingType[]),
        name,
        proposalHash: z.string().trim().toLowerCase().regex(/^([0-9a-f]{64})?$/, 'Proposal hash must have 64 hexadecimal characters'),
        url: website,
        description: text,
        archived: z.boolean()
      }),
      run: async ({ id, ...input }) => await metadata.saveFundingSource(id, input)
    },
    'contact.save': { schema: z.strictObject({ id: id.nullable(), name, address: z.string().trim().min(1, 'Enter the address').max(100), note: z.string().trim().max(MAX_CONTACT_NOTE) }), run: async ({ id, ...input }) => await metadata.saveContact(id, input) },
    'contact.remove': { schema: z.strictObject({ id }), run: async ({ id }) => await metadata.removeContact(id) },
    'txNote.save': { schema: z.strictObject({ txid, note: text, category: z.string().trim().max(100), projectId: id.nullable() }), run: async input => await metadata.saveTxNote(input) },
    'record.resolve': { schema: z.strictObject({ id, choice: z.enum(['local', 'remote']) }), run: async ({ id, choice }) => await metadata.resolveConflict(id, choice) },

    'name.check': { schema: z.strictObject({ projectId: id, label }), run: async ({ projectId, label }) => await names.check(projectId, label) },
    'name.register': { schema: z.strictObject({ projectId: id, label, password, source }), run: async input => await names.register(input) },
    'name.refresh': { schema: z.strictObject({ projectId: id }), run: async ({ projectId }) => await names.refresh(projectId) },

    'core.refresh': { schema: nothing, run: async () => { await Promise.all([core.refresh(), prices.refresh()]) } },
    'send.prepare': {
      schema: z.strictObject({ source, recipient: z.string().trim().min(1, 'Enter the recipient').max(100), amount, allowMixing: z.boolean(), note: text, category: z.string().trim().max(100) }),
      run: async input => await core.prepareSend(input)
    },
    'donation.recipients': { schema: nothing, run: async () => await donations.recipients() },
    'donation.prepare': { schema: z.strictObject({ projectId: id.nullable(), address: z.string().min(1).max(100), amount }), run: async input => await donations.prepare(input) },
    'send.confirm': { schema: z.strictObject({ id, password }), run: async ({ id, password }) => await core.confirmSend(id, password) },
    'send.retry': { schema: z.strictObject({ id }), run: async ({ id }) => await core.retrySend(id) },
    'send.discard': { schema: z.strictObject({ id }), run: async ({ id }) => await core.discardSend(id) },

    'platform.discover': {
      schema: z.strictObject({ password }),
      run: async ({ password }) => {
        const found = await platform.discover(password)
        // The links are a convenience here, the recovery of the records does not depend on them
        await share.refresh().catch(() => {})
        // The state of the balances shows its own error
        await platform.coverAccounts(password).catch(() => {})

        return found
      }
    },
    'platform.startEmpty': { schema: z.strictObject({ name }), run: async ({ name }) => await platform.startEmpty(name) },
    'platform.selectIdentity': { schema: z.strictObject({ identityId: identifier, password }), run: async ({ identityId, password }) => await platform.selectIdentity(identityId, password) },
    'platform.setContract': { schema: z.strictObject({ contractId: identifier }), run: async ({ contractId }) => await platform.setContract(contractId) },
    'platform.unlock': { schema: z.strictObject({ password }), run: async ({ password }) => await platform.unlock(password) },
    'platform.register': { schema: funding, run: async input => await platform.register(input) },
    'platform.topUp': { schema: funding, run: async input => await platform.topUp(input) },
    'platform.resumeLock': { schema: z.strictObject({ id, password }), run: async ({ id, password }) => await platform.resumeLock(id, password) },
    'platform.discardLock': { schema: z.strictObject({ id }), run: async ({ id }) => await platform.discardLock(id) },
    'platform.registerContract': {
      schema: z.strictObject({ confirmation: z.string().max(100) }),
      run: async ({ confirmation }) => {
        // The most expensive operation, confirmed by the name of the network
        if (confirmation !== context.requireSession().workspace.network) {
          throw new Error('Type the name of the network to confirm the registration')
        }

        return await platform.registerContract()
      }
    },
    'platform.pull': { schema: nothing, run: async () => await platform.pull() },
    'platform.synchronize': {
      schema: nothing,
      run: async () => {
        await share.prepareRecords()
        const result = await platform.synchronize()
        await share.synchronize()

        return result
      }
    }
  }
}

/** The single entrance for messages of the renderer: known channel, valid input, no stack traces */
export async function dispatch (routes: Routes, channel: unknown, input: unknown): Promise<Reply<unknown>> {
  if (typeof channel !== 'string' || !Object.hasOwn(routes, channel)) {
    return { ok: false, error: 'Unknown operation' }
  }

  const route = routes[channel as Channel] as Route<Channel>
  const parsed = route.schema.safeParse(input)

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  }

  try {
    return { ok: true, value: await (route.run as (input: unknown) => unknown)(parsed.data) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Operation failed' }
  }
}

export type { Api }
