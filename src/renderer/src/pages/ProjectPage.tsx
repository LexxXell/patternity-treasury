import { useState } from 'react'
import type { LedgerEntry, ProposalView } from '../../../shared/types'
import { AddressModal, AddressTable } from './Addresses'
import { ExportMenu } from '../ExportButtons'
import { Names } from '../NamesCard'
import { ProjectModal } from './Projects'
import { Badge, Card, Empty, Field, FormModal, Menu, Money, OpenLink, ProjectGlyph, Result, Tabs, Totals, TransactionList } from '../components'
import { call, projectName, short, shortDash, useAction, useTreasury } from '../lib'
import { TransactionModal } from '../TransactionModal'

type Tab = 'transactions' | 'addresses' | 'names' | 'proposals'

/** A project, or the reserve of the treasury when the id is null */
export function ProjectPage (props: { id: string | null }) {
  const view = useTreasury()
  const action = useAction()
  const { id } = props
  const [tab, setTab] = useState<Tab>('transactions')
  const [dialog, setDialog] = useState<'edit' | 'address' | 'proposal' | null>(null)
  const [proposal, setProposal] = useState<ProposalView | undefined>()
  const [selected, setSelected] = useState<LedgerEntry | null>(null)
  const project = view.projects.find(project => project.id === id)

  if (id != null && project == null) {
    return null
  }

  const totals = project?.totals ?? view.reserve
  const addresses = view.addresses.filter(address => address.projectId === id)
  const proposals = view.proposals.filter(item => item.projectId === id)
  const entries = view.projectTransactions[id ?? ''] ?? []
  const archive = async (): Promise<void> => {
    if (project != null) {
      const { name, description, website, archived } = project
      await action.run(async () => { await call('project.update', { id: project.id, name, description, website, archived: !archived }) })
    }
  }

  return (
    <>
      <Card className='hero'>
        <div className='spread' style={{ alignItems: 'flex-start' }}>
          <div className='row'>
            <ProjectGlyph id={id} size={44} />
            <div><div className='row'><h2 style={{ fontSize: 18 }}>{projectName(view, id)}</h2>{project?.archived === true && <Badge>Archived</Badge>}{project?.website != null && project.website !== '' && <OpenLink kind='website' value={project.website}>{project.website.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')}</OpenLink>}</div>
              <p className='muted'>{project == null ? 'Funds that belong to no project' : project.description}</p></div>
          </div>
          <div className='row nowrap'>
            <ExportMenu scope={{ projectId: id }} action={action} />
            {project != null && !view.readOnly && <Menu label='Project actions' disabled={!view.recovery.complete}><button onClick={() => setDialog('edit')}>Edit…</button><button onClick={() => { void archive() }}>{project.archived ? 'Restore from archive' : 'Archive'}</button></Menu>}
          </div>
        </div>
        <div><div className='amount'><Money value={totals.balance} /><small>DASH</small></div>{totals.unconfirmed > 0n && <span className='muted fine'>{shortDash(totals.unconfirmed)} of it is not confirmed yet</span>}</div>
        <Totals totals={totals} transfers />
      </Card>
      <Result action={action} />
      <Tabs<Tab> value={tab} onChange={setTab} items={[
        { id: 'transactions', label: 'Transactions', count: entries.length },
        { id: 'addresses', label: 'Addresses', count: addresses.filter(address => address.branch === 0 && !address.archived).length },
        ...(project != null && !view.readOnly ? [{ id: 'names' as const, label: 'Names', count: (project.dpns?.names.length ?? 0) + (project.dpns?.requests.length ?? 0) }] : []),
        { id: 'proposals', label: 'DAO proposals', count: proposals.length }
      ]} />
      {tab === 'transactions' && <Card className='flush'><TransactionList entries={entries} onSelect={setSelected} scoped /></Card>}
      {tab === 'addresses' && <AddressTable addresses={addresses} onCreate={() => setDialog('address')} />}
      {tab === 'names' && project != null && <Names project={project} />}
      {tab === 'proposals' && <Proposals proposals={proposals} onEdit={item => { setProposal(item); setDialog('proposal') }} />}
      {dialog === 'edit' && <ProjectModal project={project} onClose={() => setDialog(null)} />}
      {dialog === 'address' && <AddressModal projectId={id} onClose={() => setDialog(null)} />}
      {dialog === 'proposal' && <ProposalModal projectId={id} proposal={proposal} onClose={() => setDialog(null)} />}
      {selected != null && <TransactionModal entry={selected} onClose={() => setSelected(null)} />}
    </>
  )
}

function Proposals (props: { proposals: ProposalView[], onEdit: (proposal?: ProposalView) => void }) {
  const view = useTreasury()
  const add = view.readOnly ? null : <button className='small' disabled={!view.recovery.complete} onClick={() => props.onEdit()}>Add proposal</button>

  if (props.proposals.length === 0) {
    return <Card><Empty title='No proposals yet' action={add}>Record a proposal with its payout address, and payments to that address are counted as DAO funding.</Empty></Card>
  }

  return (
    <Card title='DAO proposals' actions={add} className='flush'>
      <table>
        <thead><tr><th>Name</th><th>Payout address</th><th>Hash</th><th /></tr></thead>
        <tbody>
          {props.proposals.map(item => (
            <tr key={item.id}>
              <td><span className='row'><strong>{item.name}</strong>{item.archived && <Badge>Archived</Badge>}</span>{item.description !== '' && <small>{item.description}</small>}</td>
              <td>{view.addresses.find(address => address.id === item.addressId)?.label ?? <span className='muted'>Not selected</span>}</td>
              <td className='mono' title={item.proposalHash}>{item.proposalHash !== '' ? short(item.proposalHash, 6) : <span className='muted'>—</span>}</td>
              <td className='right'><span className='row end'>{item.url !== '' && <OpenLink kind='website' value={item.url}>Open</OpenLink>}{!view.readOnly && <button className='small' onClick={() => props.onEdit(item)}>Edit</button>}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function ProposalModal (props: { projectId: string | null, proposal?: ProposalView, onClose: () => void }) {
  const view = useTreasury()
  const { proposal, projectId } = props
  const [name, setName] = useState(proposal?.name ?? '')
  const [proposalHash, setHash] = useState(proposal?.proposalHash ?? '')
  const [url, setUrl] = useState(proposal?.url ?? '')
  const [description, setDescription] = useState(proposal?.description ?? '')
  const [addressId, setAddressId] = useState(proposal?.addressId ?? '')
  const [archived, setArchived] = useState(proposal?.archived ?? false)
  const badHash = proposalHash !== '' && !/^[0-9a-f]{64}$/i.test(proposalHash.trim())

  return (
    <FormModal title={proposal != null ? 'Edit proposal' : 'Add proposal'} submit='Save' disabled={name.trim() === '' || badHash} onClose={props.onClose}
      onSubmit={async () => { await call('proposal.save', { id: proposal?.id ?? null, projectId, addressId: addressId === '' ? null : addressId, name, proposalHash, url, description, archived }) }}>
      <Field label='Name'><input value={name} maxLength={100} autoFocus onChange={event => setName(event.target.value)} /></Field>
      <Field label='Payout address'>
        <select value={addressId} onChange={event => setAddressId(event.target.value)}>
          <option value=''>Not selected</option>
          {view.addresses.filter(address => address.projectId === projectId && address.branch === 0 && address.createdAt > 0).map(address => <option key={address.id} value={address.id}>{address.label} · {short(address.address)}</option>)}
        </select>
      </Field>
      <Field label='Proposal hash' tone={badHash ? 'bad' : undefined} hint='64 hexadecimal characters, can be added later'><input className='mono' value={proposalHash} onChange={event => setHash(event.target.value)} /></Field>
      <Field label='Dash Central URL'><input value={url} placeholder='https://www.dashcentral.org/p/…' onChange={event => setUrl(event.target.value)} /></Field>
      <Field label='Description'><textarea rows={3} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
      {proposal != null && <label className='check'><input type='checkbox' checked={archived} onChange={event => setArchived(event.target.checked)} />Archived</label>}
    </FormModal>
  )
}
