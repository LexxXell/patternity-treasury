import { randomBytes } from 'node:crypto'
import { RESERVE_ACCOUNT } from '../../shared/constants'
import type { AddressData, ContactData, FundingSourceData, LocalRecord, ProjectData, TxNoteData } from '../../shared/types'
import { unassignedAccount } from '../../shared/accounts'
import { purposeOf, type FundingType } from '../../shared/funding'
import { isPin } from '../services/VaultService'
import type { Workspace } from '../services/WorkspaceStore'
import type { TreasuryContext } from '../TreasuryContext'

/** Projects, addresses, funding sources, contacts and notes. Every change is local until the synchronization */
export class MetadataController {
  constructor (private readonly context: TreasuryContext) {}

  createProject = async (input: Pick<ProjectData, 'name' | 'description' | 'website'>): Promise<string> => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    this.assertIndexesKnown(workspace)
    this.assertUniqueName(workspace, input.name, null)

    const accounts = [
      RESERVE_ACCOUNT,
      ...this.context.recordsOf(workspace, 'project').map(({ data }) => data.accountIndex),
      ...Object.entries(workspace.nextIndex).filter(([, next]) => next > 0).map(([key]) => Number(key.split('/')[0]))
    ]
    let accountIndex = Math.max(...accounts) + 1

    // A project that could not be read holds its account all the same
    while (this.context.isUnread(workspace, `project-account:${accountIndex}`)) {
      accountIndex++
    }

    if (workspace.xpubs[accountIndex] == null) {
      throw new Error('Unlock Platform signing once: more project accounts have to be prepared from the recovery phrase')
    }

    const id = this.context.recordId(workspace, `project-account:${accountIndex}`)
    this.context.putRecord(workspace, 'project', id, { ...input, accountIndex, archived: false, createdAt: Date.now() })
    await this.context.persist(session)

    return id
  }

  updateProject = async (id: string, input: Pick<ProjectData, 'name' | 'description' | 'website' | 'archived'>): Promise<void> => {
    const session = this.context.requireRecovered()
    const project = this.context.record(session.workspace, 'project', id)

    if (project == null) {
      throw new Error('Project not found')
    }

    this.assertUniqueName(session.workspace, input.name, id)
    this.context.putRecord(session.workspace, 'project', id, { ...project.data, ...input })
    await this.context.persist(session)
  }

  /** Reusing an address costs privacy, so turning it on needs the master password. Turning it off is always allowed */
  setChange = async (id: string, toSource: boolean, password: string): Promise<void> => {
    const session = this.context.requireRecovered()

    if (toSource) {
      if (isPin(password)) {
        throw new Error('This needs the master password, not the PIN')
      }

      await this.context.vault.openSecrets(session.vault, password)
    }

    // Read after the password: the record may have changed in the meantime
    const project = this.context.record(session.workspace, 'project', id)

    if (project == null) {
      throw new Error('Project not found')
    }

    if ((project.data.changeToSource === true) === toSource) {
      return
    }

    this.context.putRecord(session.workspace, 'project', id, { ...project.data, changeToSource: toSource })
    await this.context.persist(session)
  }

  createAddress = async (input: Pick<AddressData, 'projectId' | 'purpose' | 'label' | 'description'>): Promise<string> => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    const { id, data } = this.nextAddress(workspace, input)
    this.putAddress(workspace, id, data)
    // The index is on the disk before anybody sees the address
    await this.context.persist(session)

    return id
  }

  private nextAddress (workspace: Workspace, input: Pick<AddressData, 'projectId' | 'purpose' | 'label' | 'description'>): { id: string, data: AddressData } {
    this.assertIndexesKnown(workspace)

    const accountIndex = this.accountOf(workspace, input.projectId)
    const highest = Math.max(-1, ...this.context.recordsOf(workspace, 'address')
      .filter(({ data }) => data.accountIndex === accountIndex && data.branch === 0)
      .map(({ data }) => data.index))
    let index = Math.max(workspace.nextIndex[`${accountIndex}/0`] ?? 0, highest + 1)

    while (this.context.isUnread(workspace, `address:${accountIndex}/0/${index}`)) {
      index++
    }

    const address = this.context.derive(workspace, accountIndex, 0, index)

    return { id: this.context.recordId(workspace, `address:${accountIndex}/0/${index}`), data: { ...input, accountIndex, branch: 0, index, address, archived: false, createdAt: Date.now() } }
  }

  private putAddress (workspace: Workspace, id: string, data: AddressData): void {
    this.context.putRecord(workspace, 'address', id, data)
    workspace.nextIndex[`${data.accountIndex}/0`] = data.index + 1
  }

  updateAddress = async (id: string, input: Pick<AddressData, 'label' | 'purpose' | 'description' | 'archived'>): Promise<void> => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    const stored = this.context.record(workspace, 'address', id)?.data
    const current = stored ?? this.context.view(session).addresses.find(address => address.id === id && address.branch === 0)

    if (current == null) {
      throw new Error('Address not found')
    }

    const { accountIndex, branch, index, address, createdAt } = current
    // The project may have arrived later than the label. An account without one has no id that a record could name
    const owner = this.context.projectOf(workspace, accountIndex)
    const projectId = unassignedAccount(owner) == null ? owner : stored?.projectId ?? null
    this.context.putRecord(workspace, 'address', id, { projectId, accountIndex, branch, index, address, createdAt, ...input })
    await this.context.persist(session)
  }

  /** Every source has an address of its own, otherwise nobody could tell what each of them brought */
  saveFundingSource = async (id: string | null, input: Omit<FundingSourceData, 'createdAt' | 'type' | 'addressId'> & { type: FundingType, addressId: string | 'new' | null }): Promise<string> => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    const accountIndex = this.accountOf(workspace, input.projectId)

    if (input.addressId != null && input.addressId !== 'new' && this.context.record(workspace, 'address', input.addressId)?.data.accountIndex !== accountIndex) {
      throw new Error('The address belongs to another project')
    }

    const current = id != null ? this.context.record(workspace, 'proposal', id) : undefined

    if (id != null && current == null) {
      throw new Error('Funding source not found')
    }

    const taken = this.context.recordsOf(workspace, 'proposal').find(record => record.id !== id && record.data.addressId === input.addressId)

    // Sources of earlier versions may share an address already, they can still be edited
    if (input.addressId != null && taken != null && input.addressId !== current?.data.addressId) {
      throw new Error(`This address already belongs to the funding source “${taken.data.name}”. Every source needs its own`)
    }

    const created = input.addressId === 'new' ? this.nextAddress(workspace, { projectId: input.projectId, purpose: purposeOf(input.type), label: input.name, description: '' }) : null
    const recordId = id ?? randomBytes(32).toString('hex')
    // The source goes first: when it is refused, no address is left behind
    this.context.putRecord(workspace, 'proposal', recordId, { ...current?.data, ...input, addressId: created?.id ?? input.addressId, createdAt: current?.data.createdAt ?? Date.now() })

    if (created != null) {
      this.putAddress(workspace, created.id, created.data)
    }

    await this.context.persist(session)

    return recordId
  }

  saveTxNote = async (input: TxNoteData): Promise<void> => {
    const session = this.context.requireRecovered()
    this.context.putRecord(session.workspace, 'txNote', this.context.recordId(session.workspace, `tx:${input.txid}`),
      { ...input, projectId: unassignedAccount(input.projectId) == null ? input.projectId : null })
    await this.context.persist(session)
  }

  /** The id follows from the address, so two installations never save the same one twice */
  saveContact = async (id: string | null, input: Pick<ContactData, 'name' | 'address' | 'note'>): Promise<string> => {
    const session = this.context.requireRecovered()
    const { workspace } = session
    this.context.chain.assertAddress(input.address, workspace.network)

    const own = this.context.owned(workspace).get(input.address)

    if (own != null) {
      throw new Error('This address is your own, it is already named after its project')
    }

    const current = id != null ? this.contact(workspace, id) : null
    const others = this.context.recordsOf(workspace, 'contact').filter(record => record.id !== id && record.data.deleted !== true)
    const same = others.find(({ data }) => data.address === input.address)

    if (same != null) {
      throw new Error(`This address is already saved as “${same.data.name}”`)
    }

    if (others.some(({ data }) => data.name.toLowerCase() === input.name.toLowerCase())) {
      throw new Error('A contact with this name already exists')
    }

    const recordId = this.context.recordId(workspace, `contact:${input.address}`)
    this.context.putRecord(workspace, 'contact', recordId, { ...input, createdAt: current?.data.createdAt ?? Date.now() })

    if (id != null && id !== recordId) {
      this.eraseContact(workspace, id)
    }

    await this.context.persist(session)

    return recordId
  }

  removeContact = async (id: string): Promise<void> => {
    const session = this.context.requireRecovered()
    this.contact(session.workspace, id)
    this.eraseContact(session.workspace, id)
    await this.context.persist(session)
  }

  resolveConflict = async (id: string, choice: 'local' | 'remote'): Promise<void> => {
    const session = this.context.requireSession()
    const { records } = session.workspace
    const position = records.findIndex(record => record.id === id)

    if (position < 0) {
      throw new Error('Record not found')
    }

    records[position] = this.context.sync.resolve(records[position], choice, Date.now())
    await this.context.persist(session)
  }

  private contact (workspace: Workspace, id: string): LocalRecord<'contact'> {
    const record = this.context.record(workspace, 'contact', id)

    if (record == null || record.data.deleted === true) {
      throw new Error('Contact not found')
    }

    if (record.conflict != null) {
      throw new Error('Resolve the conflict of this record first')
    }

    return record
  }

  private eraseContact (workspace: Workspace, id: string): void {
    // Not while something is published: the document may be on its way
    if (this.context.record(workspace, 'contact', id)?.documentId == null && !this.context.busy) {
      workspace.records = workspace.records.filter(record => record.id !== id)
      return
    }

    this.context.putRecord(workspace, 'contact', id, { address: '', name: '', note: '', createdAt: 0, deleted: true })
  }

  // On a restored wallet an index may be used by a payment nobody described
  private assertIndexesKnown (workspace: Workspace): void {
    if (!workspace.createdHere && workspace.core.lastSync == null) {
      throw new Error('Load the transaction history once before creating addresses, otherwise a used address could be issued again')
    }
  }

  private assertUniqueName (workspace: Workspace, name: string, except: string | null): void {
    const taken = this.context.recordsOf(workspace, 'project').some(({ id, data }) => id !== except && data.name.toLowerCase() === name.toLowerCase())

    if (taken) {
      throw new Error('A project with this name already exists')
    }
  }

  private accountOf (workspace: Workspace, projectId: string | null): number {
    if (projectId == null) {
      return RESERVE_ACCOUNT
    }

    const project = this.context.record(workspace, 'project', projectId)

    if (project == null) {
      throw new Error('Project not found')
    }

    return project.data.accountIndex
  }
}
