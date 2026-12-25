import { useState } from 'react'
import type { AddressView } from '../../../shared/types'
import { ExportButtons } from '../ExportButtons'
import { AddressChunks, Badge, Card, Copy, Empty, Field, FormModal, Modal, Money, ProjectSelect, PurposeInput, Qr } from '../components'
import { Icon } from '../icons'
import { call, projectName, RESERVE_NAME, short, useTreasury } from '../lib'

export function Addresses () {
  const view = useTreasury()
  const [scope, setScope] = useState('all')
  const [creating, setCreating] = useState(false)

  return (
    <>
      <AddressTable withProject addresses={view.addresses.filter(address => scope === 'all' || (address.projectId ?? '') === scope)} onCreate={() => setCreating(true)} filter={
        <select aria-label='Project' value={scope} onChange={event => setScope(event.target.value)}>
          <option value='all'>All projects</option>{view.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}<option value=''>{RESERVE_NAME}</option>
        </select>
      } />
      {creating && <AddressModal projectId={scope === 'all' || scope === '' ? null : scope} onClose={() => setCreating(false)} />}
    </>
  )
}

export function AddressTable (props: { addresses: AddressView[], withProject?: boolean, filter?: React.ReactNode, onCreate: () => void }) {
  const view = useTreasury()
  const [search, setSearch] = useState('')
  const [hidden, setHidden] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const needle = search.trim().toLowerCase()
  const listed = props.addresses.filter(address => hidden || (!address.archived && address.branch === 0))
  const visible = listed.filter(address => [address.address, address.label, address.purpose, address.description, projectName(view, address.projectId)].some(value => value.toLowerCase().includes(needle)))
  const current = view.addresses.find(address => address.id === selected)

  return (
    <>
      <div className='toolbar'>
        <span className='with-icon'><Icon name='search' size={16} /><input aria-label='Search addresses' placeholder='Search by label, address or purpose' value={search} onChange={event => setSearch(event.target.value)} /></span>
        {props.filter}
        {props.addresses.some(address => address.archived || address.branch === 1) && <label className='check'><input type='checkbox' checked={hidden} onChange={event => setHidden(event.target.checked)} />Archived and change</label>}
        {!view.readOnly && <button disabled={!view.recovery.complete} onClick={props.onCreate}><Icon name='plus' size={15} />New address</button>}
      </div>
      <Card className='flush'>
        {visible.length === 0
          ? <Empty title={listed.length === 0 ? 'No addresses yet' : 'Nothing found'}>{listed.length === 0 ? 'Give every source of money its own address: donations, a proposal, a client. Then the history explains itself.' : 'Try a part of the label or of the address.'}</Empty>
          : (
            <table className='addresses'>
              <thead><tr><th>Label</th>{props.withProject === true && <th className='place'>Project</th>}<th>Address</th><th className='right'>Balance, DASH</th></tr></thead>
              <tbody>
                {visible.map(address => (
                  <tr key={address.id} className='clickable' tabIndex={0} onClick={() => setSelected(address.id)} onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) { setSelected(address.id) } }}>
                    <td><span className='row'><strong>{address.label}</strong>{address.archived && <Badge>Archived</Badge>}{address.conflict && <Badge tone='bad'>Conflict</Badge>}</span>{address.branch === 0 && <small>{address.purpose}</small>}</td>
                    {props.withProject === true && <td className='soft place'>{projectName(view, address.projectId)}</td>}
                    <td><span className='row tight'><span className='mono soft' title={address.address}>{short(address.address)}</span><Copy value={address.address} /></span></td>
                    <td className='right'><Money value={address.balance} pad /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
      </Card>
      {current != null && <AddressDetails address={current} onClose={() => setSelected(null)} />}
    </>
  )
}

function AddressDetails (props: { address: AddressView, onClose: () => void }) {
  const view = useTreasury()
  const { address } = props
  const [editing, setEditing] = useState(false)

  if (editing) {
    return <AddressModal projectId={address.projectId} address={address} onClose={() => setEditing(false)} />
  }

  return (
    <Modal title={address.label} kind='drawer' onClose={props.onClose}>
      <div className='receive'>
        <Qr value={address.address} />
        <AddressChunks value={address.address} />
        <div className='row'><Copy value={address.address} label='Copy address' className='' />{address.branch === 0 && !view.readOnly && <button type='button' disabled={!view.recovery.complete} onClick={() => setEditing(true)}>Edit</button>}</div>
      </div>
      <dl className='facts'>
        <dt>Balance</dt><dd><Money value={address.balance} /> DASH{address.dust > 0n && <div className='muted fine'>And <Money value={address.dust} /> of dust, set aside</div>}</dd>
        <dt>Project</dt><dd>{projectName(view, address.projectId)}</dd>
        <dt>Purpose</dt><dd>{address.purpose}</dd>
        {address.description !== '' && <><dt>Description</dt><dd className='wrap'>{address.description}</dd></>}
        <dt>Used before</dt><dd>{address.used ? 'Yes' : 'No'}</dd>
        <dt>Derivation path</dt><dd className='mono'>{address.path}</dd>
      </dl>
      <Field label='History as CSV'><ExportButtons scope={{ addressId: address.id }} only={['transactions']} /></Field>
    </Modal>
  )
}

export function AddressModal (props: { projectId: string | null, address?: AddressView, onClose: () => void, onCreated?: (id: string) => void }) {
  const { address } = props
  const [projectId, setProjectId] = useState(props.projectId)
  const [label, setLabel] = useState(address?.label ?? '')
  const [purpose, setPurpose] = useState(address?.purpose ?? 'Donations')
  const [description, setDescription] = useState(address?.description ?? '')
  const [archived, setArchived] = useState(address?.archived ?? false)
  const submit = async (): Promise<void> => {
    if (address != null) {
      await call('address.update', { id: address.id, label, purpose, description, archived })
    } else {
      const id = await call('address.create', { projectId, label, purpose, description })
      props.onCreated?.(id)
    }
  }

  return (
    <FormModal title={address != null ? 'Edit address' : 'New address'} submit={address != null ? 'Save' : 'Create address'} disabled={label.trim() === '' || purpose.trim() === ''} onClose={props.onClose} onSubmit={submit}>
      {address == null && <ProjectSelect value={projectId} onChange={setProjectId} />}
      <Field label='Label'><input value={label} maxLength={100} placeholder='Donations from the website' autoFocus onChange={event => setLabel(event.target.value)} /></Field>
      <PurposeInput value={purpose} onChange={setPurpose} />
      <Field label='Description'><textarea rows={2} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
      {address != null && <label className='check'><input type='checkbox' checked={archived} onChange={event => setArchived(event.target.checked)} /><span>Archived<span className='muted fine' style={{ display: 'block' }}>The address stays valid and is still watched</span></span></label>}
    </FormModal>
  )
}
