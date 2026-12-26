import { useState } from 'react'
import { FUNDING_TYPES, type FundingType } from '../../shared/funding'
import type { FundingSourceView } from '../../shared/types'
import { Badge, Card, Copy, Empty, Field, FormModal, Modal, Money, Notice, OpenLink, OpenRow, ProjectSelect } from './components'
import { call, projectName, short, useTreasury } from './lib'

const TYPES = Object.entries(FUNDING_TYPES) as Array<[FundingType, string]>

/** What arrived from a source, as far as its address tells */
function Received (props: { source: FundingSourceView }) {
  const { addressId, received } = props.source

  return received != null
    ? <Money value={received} />
    : <span className='muted' title={addressId == null ? 'The source has no address' : 'Several sources share this address'}>{addressId == null ? '—' : 'Shared address'}</span>
}

export function FundingTable (props: { sources: FundingSourceView[], withProject?: boolean, empty?: string }) {
  const view = useTreasury()
  const { symbol } = view.asset
  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const current = view.fundingSources.find(({ id }) => id === selected)

  return (
    <>
      <List {...props} symbol={symbol} onOpen={setSelected} />
      {current != null && !editing && <Details source={current} onEdit={() => setEditing(true)} onClose={() => setSelected(null)} />}
      {current != null && editing && <FundingModal source={current} projectId={current.projectId} onClose={() => setEditing(false)} />}
    </>
  )
}

function List (props: { sources: FundingSourceView[], withProject?: boolean, empty?: string, symbol: string, onOpen: (id: string) => void }) {
  const view = useTreasury()

  return (
    <Card className='flush'>
      {props.sources.length === 0
        ? <Empty title={props.empty != null ? 'Nothing found' : 'No funding sources yet'}>{props.empty ?? 'A grant, a DAO proposal, an investor, a client. Give a source its own address, and everything that arrives there is counted as its funding.'}</Empty>
        : (
          <table className='addresses'>
            <thead><tr><th>Name</th><th>Type</th>{props.withProject === true && <th className='place'>Project</th>}<th className='right'>Received, {props.symbol}</th></tr></thead>
            <tbody>
              {props.sources.map(source => (
                <OpenRow key={source.id} onOpen={() => props.onOpen(source.id)}>
                  <td><span className='row'><strong>{source.name}</strong>{source.archived && <Badge>Archived</Badge>}{source.conflict && <Badge tone='bad'>Conflict</Badge>}</span>{source.description !== '' && <small className='clamp'>{source.description}</small>}</td>
                  <td className='soft'>{FUNDING_TYPES[source.type]}</td>
                  {props.withProject === true && <td className='soft place'>{projectName(view, source.projectId)}</td>}
                  <td className='right'><Received source={source} /></td>
                </OpenRow>
              ))}
            </tbody>
          </table>
          )}
    </Card>
  )
}

function Details (props: { source: FundingSourceView, onEdit: () => void, onClose: () => void }) {
  const view = useTreasury()
  const { source } = props
  const address = view.addresses.find(({ id }) => id === source.addressId)
  const shared = source.addressId != null && view.fundingSources.some(other => other.id !== source.id && other.addressId === source.addressId)

  return (
    <Modal title={source.name} kind='drawer' onClose={props.onClose} footer={view.readOnly ? undefined : <button type='button' disabled={!view.recovery.complete || source.conflict} onClick={props.onEdit}>Edit</button>}>
      {shared && <Notice tone='warn'>Another source has the same address, so nobody can tell what each of them brought.{!view.readOnly && ' Edit one of them and choose a new address.'}</Notice>}
      <dl className='facts'>
        <dt>Type</dt><dd>{FUNDING_TYPES[source.type]}{source.archived && ', archived'}</dd>
        <dt>Project</dt><dd>{projectName(view, source.projectId)}</dd>
        <dt>Received</dt><dd><Received source={source} />{source.received != null && ` ${view.asset.symbol}`}</dd>
        <dt>Address</dt><dd>{address != null ? <>{address.label}<div className='row tight'><span className='mono soft'>{short(address.address)}</span><Copy value={address.address} /></div></> : <span className='muted'>Not selected</span>}</dd>
        {source.type === 'dao' && source.proposalHash !== '' && <><dt>Proposal hash</dt><dd className='mono wrap'>{source.proposalHash} <Copy value={source.proposalHash} /></dd></>}
        {source.url !== '' && <><dt>Link</dt><dd><OpenLink kind='website' value={source.url}>{source.type === 'dao' ? 'Open the proposal' : source.url.replace(/^https:\/\/(www\.)?/, '').slice(0, 40)}</OpenLink></dd></>}
        {source.description !== '' && <><dt>Description</dt><dd className='wrap'>{source.description}</dd></>}
      </dl>
    </Modal>
  )
}

export function FundingModal (props: { projectId: string | null, source?: FundingSourceView, onClose: () => void }) {
  const view = useTreasury()
  const { source } = props
  const [projectId, setProjectId] = useState(props.projectId)
  const [type, setType] = useState<FundingType>(source?.type ?? 'grant')
  const [name, setName] = useState(source?.name ?? '')
  // Kept when the type changes, so nothing is lost by a wrong choice
  const [proposalHash, setHash] = useState(source?.proposalHash ?? '')
  const [url, setUrl] = useState(source?.url ?? '')
  const [description, setDescription] = useState(source?.description ?? '')
  const [addressId, setAddressId] = useState(source != null ? source.addressId ?? '' : 'new')
  const [archived, setArchived] = useState(source?.archived ?? false)
  const dao = type === 'dao'
  const badHash = dao && proposalHash !== '' && !/^[0-9a-f]{64}$/i.test(proposalHash.trim())
  const owners = new Map(view.fundingSources.filter(other => other.id !== source?.id && other.addressId != null).map(other => [other.addressId, other.name]))
  const moved = source?.addressId != null && addressId !== source.addressId

  return (
    <FormModal title={source != null ? 'Edit funding source' : 'New funding source'} submit={source != null ? 'Save' : 'Add source'} disabled={name.trim() === '' || badHash} onClose={props.onClose}
      onSubmit={async () => { await call('funding.save', { id: source?.id ?? null, projectId, addressId: addressId === '' ? null : addressId, type, name, proposalHash, url, description, archived }) }}>
      <div className='grid-2'>
        <Field label='Type'><select value={type} onChange={event => setType(event.target.value as FundingType)}>{TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        <ProjectSelect value={projectId} onChange={id => { setProjectId(id); setAddressId(id === source?.projectId ? source.addressId ?? '' : 'new') }} />
      </div>
      <Field label='Name'><input value={name} maxLength={100} autoFocus onChange={event => setName(event.target.value)} /></Field>
      <Field label='Receiving address' hint={moved ? 'What the previous address received will not be counted for this source any more' : addressId === '' ? 'Without an address nothing can be counted for this source' : 'Every source has its own address, so it is always clear what it brought'}>
        <select value={addressId} onChange={event => setAddressId(event.target.value)}>
          <option value='new'>New address for this source</option>
          <option value=''>No address yet</option>
          {view.addresses.filter(address => address.projectId === projectId && address.branch === 0 && address.createdAt > 0).map(address => <option key={address.id} value={address.id} disabled={owners.has(address.id) && address.id !== source?.addressId}>{address.label} · {short(address.address)}{owners.has(address.id) ? ` · used by ${owners.get(address.id)}` : ''}</option>)}
        </select>
      </Field>
      {dao && <Field label='Proposal hash' tone={badHash ? 'bad' : undefined} hint='64 hexadecimal characters, can be added later'><input className='mono' value={proposalHash} onChange={event => setHash(event.target.value)} /></Field>}
      <Field label={dao ? 'Dash Central URL' : 'Link'}><input value={url} placeholder={dao ? 'https://www.dashcentral.org/p/…' : 'https://'} onChange={event => setUrl(event.target.value)} /></Field>
      <Field label='Description'><textarea rows={3} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
      {source != null && <label className='check'><input type='checkbox' checked={archived} onChange={event => setArchived(event.target.checked)} />Archived</label>}
    </FormModal>
  )
}
