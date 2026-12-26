import type { AddressData, AppState, CardDesign, FundingSourceData, IdentityCandidate, NameCheck, Network, ProjectData, SendPreview, SendResult, Settings, TreasuryData, TxNoteData } from './types'
import type { DonationRecipient } from './donation'
import type { FundingType } from './funding'

export type Report = 'projects' | 'addresses' | 'balances' | 'transactions' | 'incoming' | 'funding' | 'dao' | 'expenses'

export interface CoinSource {
  /** null in the list is the treasury reserve */
  projectIds: Array<string | null>
  /** Restricts the selection when it is not empty */
  addressIds: string[]
}

export interface ReportScope {
  /** undefined is the whole organization, null is the treasury reserve */
  projectId?: string | null
  addressId?: string
}

type Funding = { password: string, amount: bigint, source: CoinSource }

/**
 * Everything the renderer can ask for. A path or a key never crosses this border.
 * Where an open treasury asks for a password, a PIN of four digits is accepted too.
 */
export interface Api {
  'state.get': (input: null) => AppState
  'app.openLink': (input: { kind: 'transaction' | 'website', value: string }) => void

  'treasury.beginCreate': (input: { words: 12 | 24 }) => { mnemonic: string, check: number[] }
  'treasury.cancelCreate': (input: null) => void
  'treasury.finishCreate': (input: { network: Network, name: string, passphrase: string, password: string, answers: Array<{ position: number, word: string }> }) => void
  'treasury.restore': (input: { network: Network, mnemonic: string, passphrase: string, password: string, useDescriptor: boolean }) => void
  'treasury.open': (input: { id: string, password: string }) => void
  'treasury.openWithKeyring': (input: { id: string }) => void
  'treasury.setLabel': (input: { id: string, label: string }) => void
  /** Deletes the local files, the confirmation is the fingerprint of the wallet */
  'treasury.remove': (input: { id: string, confirmation: string }) => void
  'treasury.lock': (input: null) => void
  'treasury.close': (input: null) => void
  'treasury.changePassword': (input: { current: string, next: string }) => void
  /** Needs the master password: a stolen PIN must not raise its own limit */
  'treasury.setPin': (input: { password: string, pin: string, limit: bigint | null }) => void
  'treasury.removePin': (input: null) => void
  'treasury.setKeyring': (input: { enabled: boolean }) => void
  'treasury.updateSettings': (input: Settings) => void
  'treasury.update': (input: Pick<TreasuryData, 'name' | 'description' | 'website'>) => void

  /**
   * Answers with links that open the treasury for reading. Whatever gives new access needs the
   * master password, never the PIN
   */
  'share.create': (input: { label: string, password: string }) => string
  'share.reveal': (input: { id: string, password: string }) => string
  'share.close': (input: { id: string, password: string }) => void
  /** The confirmation is the name of the treasury, only for turning it on */
  'share.setPublic': (input: { enabled: boolean, password: string, confirmation: string }) => void
  'share.refresh': (input: null) => void
  'share.retry': (input: { password: string }) => void
  /** The long link that needs no document on Platform */
  'share.viewLink': (input: { password: string }) => string

  'card.setDesign': (input: { design: CardDesign | null }) => void
  /** The picture is drawn by the renderer, the main process only writes a PNG to the chosen place */
  'card.save': (input: { kind: 'private' | 'public', png: Uint8Array }) => { path: string } | null

  /** File operations return null when the user closed the file dialog */
  'backup.pickDescriptor': (input: null) => { name: string } | null
  'backup.saveDescriptor': (input: null) => { path: string } | null
  'backup.saveWallet': (input: null) => { path: string } | null
  'backup.restoreWallet': (input: { password: string }) => { path: string } | null
  'backup.saveMetadata': (input: { password: string }) => { path: string } | null
  'backup.importMetadata': (input: { password: string }) => { added: number, skipped: number } | null
  'report.save': (input: { report: Report, scope: ReportScope }) => { path: string } | null

  'project.create': (input: Pick<ProjectData, 'name' | 'description' | 'website'>) => string
  /** The master password is needed to turn it on */
  'project.setChange': (input: { id: string, toSource: boolean, password: string }) => void
  'project.update': (input: { id: string } & Pick<ProjectData, 'name' | 'description' | 'website' | 'archived'>) => void
  'address.create': (input: Pick<AddressData, 'projectId' | 'purpose' | 'label' | 'description'>) => string
  'address.update': (input: { id: string } & Pick<AddressData, 'label' | 'purpose' | 'description' | 'archived'>) => void
  /** The id is null for a new source. The address `new` is created together with it */
  'funding.save': (input: { id: string | null, type: FundingType, addressId: string | 'new' | null } & Omit<FundingSourceData, 'createdAt' | 'type' | 'addressId'>) => string
  /** The id is null for a new contact. A changed address makes another record */
  'contact.save': (input: { id: string | null, name: string, address: string, note: string }) => string
  'contact.remove': (input: { id: string }) => void
  'txNote.save': (input: TxNoteData) => void
  'record.resolve': (input: { id: string, choice: 'local' | 'remote' }) => void

  'name.check': (input: { projectId: string, label: string }) => NameCheck
  'name.register': (input: { projectId: string, label: string, password: string, source: CoinSource }) => string
  'name.refresh': (input: { projectId: string }) => void

  'core.refresh': (input: null) => void
  'send.prepare': (input: { source: CoinSource, recipient: string, amount: bigint, allowMixing: boolean, note: string, category: string }) => SendPreview
  /** Read from Dash Platform at every call. An error tells why donations are not available */
  'donation.recipients': (input: null) => DonationRecipient[]
  /** The address is the one the user saw: when it is not the current one any more, nothing is prepared. Confirmed with send.confirm */
  'donation.prepare': (input: { projectId: string | null, address: string, amount: bigint }) => SendPreview
  'send.confirm': (input: { id: string, password: string }) => SendResult
  'send.retry': (input: { id: string }) => void
  'send.discard': (input: { id: string }) => void

  'platform.discover': (input: { password: string }) => IdentityCandidate[]
  'platform.startEmpty': (input: { name: string }) => void
  'platform.selectIdentity': (input: { identityId: string, password: string }) => void
  'platform.setContract': (input: { contractId: string }) => void
  'platform.unlock': (input: { password: string }) => void
  'platform.register': (input: Funding) => string
  'platform.topUp': (input: Funding) => string
  'platform.resumeLock': (input: { id: string, password: string }) => string
  'platform.discardLock': (input: { id: string }) => void
  'platform.registerContract': (input: { confirmation: string }) => string
  'platform.pull': (input: null) => string
  'platform.synchronize': (input: null) => string
}

export type Channel = keyof Api
export type Input<K extends Channel> = Parameters<Api[K]>[0]
export type Output<K extends Channel> = ReturnType<Api[K]>

/** Errors travel as data, so the renderer gets the message without the Electron prefix */
export type Reply<T> = { ok: true, value: T } | { ok: false, error: string }

export interface Bridge {
  invoke: <K extends Channel>(channel: K, input: Input<K>) => Promise<Reply<Output<K>>>
  onChange: (listener: () => void) => () => void
}
