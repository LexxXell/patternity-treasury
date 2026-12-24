import { useState } from 'react'
import type { AddressView } from '../../../shared/types'
import { ExportButtons } from '../ExportButtons'
import { Badge, Card, Copy, Field, FormModal, Modal, Money, ProjectSelect, PurposeInput, Qr } from '../components'
import { call, projectName, useTreasury } from '../lib'

export function Addresses () {
  const view = useTreasury()
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const needle = search.trim().toLowerCase()
  const addresses = view.addresses.filter(address => [address.address, address.label, address.purpose, address.description, projectName(view, address.projectId)].some(value => value.toLowerCase().includes(needle)))

  return (
    <>
      <div className='row spread'>
        <input className='search' placeholder='Search by address, label, purpose or project' value={search} onChange={event => setSearch(event.target.value)} />
        <button className='primary' disabled={!view.recovery.complete} onClick={() => setCreating(true)}>New address</button>
      </div>
      <Card title='Addresses'><AddressTable addresses={addresses} withProject /></Card>
      {creating && <AddressModal projectId={null} onClose={() => setCreating(false)} />}
    </>
  )
}

export function AddressTable (props: { addresses: AddressView[], withProject?: boolean }) {
  const view = useTreasury()
  const [hidden, setHidden] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const visible = props.addresses.filter(address => hidden || (!address.archived && address.branch === 0))
  const current = view.addresses.find(address => address.id === selected)

  return (
    <>
      {visible.length === 0
        ? <p className='muted'>No addresses.</p>
        : (
          <table>
            <thead><tr><th>Label</th>{props.withProject === true && <th>Project</th>}<th>Purpose</th><th>Address</th><th className='right'>Balance, DASH</th></tr></thead>
            <tbody>
              {visible.map(address => (
                <tr key={address.id} className='clickable' tabIndex={0} onClick={() => setSelected(address.id)} onKeyDown={event => { if (event.key === 'Enter') { setSelected(address.id) } }}>
                  <td>{address.label} {address.archived && <Badge>Archived</Badge>} {address.conflict ? <Badge tone='bad'>Conflict</Badge> : address.dirty && <Badge tone='warn'>Not synced</Badge>}</td>
                  {props.withProject === true && <td>{projectName(view, address.projectId)}</td>}
                  <td>{address.purpose}</td>
                  <td className='mono'>{address.address}</td>
                  <td className='right'><Money value={address.balance} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
      <label className='check'><input type='checkbox' checked={hidden} onChange={event => setHidden(event.target.checked)} />Show archived and change addresses</label>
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
    <Modal title={address.label} onClose={props.onClose}>
      <div className='stack center'>
        <Qr value={address.address} />
        <div className='mono select'>{address.address}</div>
        <div className='row'><Copy value={address.address} label='Copy address' />{address.branch === 0 && <button className='small' disabled={!view.recovery.complete} onClick={() => setEditing(true)}>Edit</button>}</div>
      </div>
      <dl>
        <dt>Balance</dt><dd><Money value={address.balance} /> DASH</dd>
        <dt>Project</dt><dd>{projectName(view, address.projectId)}</dd>
        <dt>Purpose</dt><dd>{address.purpose}</dd>
        {address.description !== '' && <><dt>Description</dt><dd>{address.description}</dd></>}
        <dt>Derivation path</dt><dd className='mono'>{address.path}</dd>
        <dt>Used on the chain</dt><dd>{address.used ? 'Yes' : 'No'}</dd>
      </dl>
      <ExportButtons scope={{ addressId: address.id }} only={['transactions']} />
    </Modal>
  )
}

export function AddressModal (props: { projectId: string | null, address?: AddressView, onClose: () => void }) {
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
      await call('address.create', { projectId, label, purpose, description })
    }
  }

  return (
    <FormModal title={address != null ? 'Edit address' : 'New address'} submit='Save' onClose={props.onClose} onSubmit={submit}>
      {address == null && <ProjectSelect value={projectId} onChange={setProjectId} />}
      <Field label='Label'><input value={label} maxLength={100} autoFocus onChange={event => setLabel(event.target.value)} /></Field>
      <PurposeInput value={purpose} onChange={setPurpose} />
      <Field label='Description'><textarea rows={2} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
      {address != null && <label className='check'><input type='checkbox' checked={archived} onChange={event => setArchived(event.target.checked)} />Archived. The address stays valid and is still watched</label>}
    </FormModal>
  )
}
