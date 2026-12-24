import { useState } from 'react'
import type { LedgerEntry, ProposalView } from '../../../shared/types'
import { AddressModal, AddressTable } from './Addresses'
import { ExportButtons } from '../ExportButtons'
import { NamesCard } from '../NamesCard'
import { ProjectModal } from './Projects'
import { Badge, Card, Field, FormModal, OpenLink, Result, Stat, Totals, TransactionTable } from '../components'
import { call, short, useAction, useTreasury } from '../lib'
import { TransactionModal } from '../TransactionModal'

export function ProjectPage (props: { id: string, onBack: () => void, onSend: () => void }) {
  const view = useTreasury()
  const action = useAction()
  const [dialog, setDialog] = useState<'edit' | 'address' | 'proposal' | null>(null)
  const [proposal, setProposal] = useState<ProposalView | undefined>()
  const [selected, setSelected] = useState<LedgerEntry | null>(null)
  const project = view.projects.find(project => project.id === props.id)

  if (project == null) {
    return null
  }

  const { id, name, description, website, archived, totals } = project
  const proposals = view.proposals.filter(item => item.projectId === id)

  return (
    <>
      <div className='row spread'>
        <button className='ghost' onClick={props.onBack}>← All projects</button>
        <div className='row'>
          <button onClick={() => setDialog('edit')}>Edit</button>
          <button onClick={() => { void action.run(async () => { await call('project.update', { id, name, description, website, archived: !archived }) }) }}>{archived ? 'Restore from archive' : 'Archive'}</button>
          <button className='primary' disabled={totals.balance === 0n} onClick={props.onSend}>Send from project</button>
        </div>
      </div>
      <Result action={action} />
      <Card className='hero' title={<>{name} {archived && <Badge>Archived</Badge>}</>} actions={website !== '' && <OpenLink kind='website' value={website}>{website.replace('https://', '')}</OpenLink>}>
        {description !== '' && <p className='muted'>{description}</p>}
        <Stat big label='Balance, DASH' value={totals.balance} hint={totals.unconfirmed > 0n ? 'Includes unconfirmed coins' : undefined} />
        <Totals totals={totals} transfers />
      </Card>
      <Card title='Addresses' actions={<button onClick={() => setDialog('address')}>New address</button>}><AddressTable addresses={view.addresses.filter(address => address.projectId === id)} /></Card>
      <NamesCard project={project} />
      <Card title='DAO proposals' actions={<button onClick={() => { setProposal(undefined); setDialog('proposal') }}>Add proposal</button>}>
        {proposals.length === 0
          ? <p className='muted'>No proposals.</p>
          : (
            <table>
              <thead><tr><th>Name</th><th>Hash</th><th>Payout address</th><th>Link</th><th /></tr></thead>
              <tbody>
                {proposals.map(item => (
                  <tr key={item.id}>
                    <td>{item.name} {item.archived && <Badge>Archived</Badge>} {item.dirty && <Badge tone='warn'>Not synced</Badge>}<div className='muted'>{item.description}</div></td>
                    <td className='mono' title={item.proposalHash}>{short(item.proposalHash, 6)}</td>
                    <td>{view.addresses.find(address => address.id === item.addressId)?.label ?? '—'}</td>
                    <td>{item.url !== '' && <OpenLink kind='website' value={item.url}>Open</OpenLink>}</td>
                    <td className='right'><button className='ghost small' onClick={() => { setProposal(item); setDialog('proposal') }}>Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
      </Card>
      <Card title='Transactions'><TransactionTable entries={view.projectTransactions[id] ?? []} onSelect={setSelected} scoped /></Card>
      <Card title='Reports of this project'><p className='muted'>CSV files with data of this project only: no keys, no xpub, no names of other projects.</p><ExportButtons scope={{ projectId: id }} /></Card>
      {dialog === 'edit' && <ProjectModal project={project} onClose={() => setDialog(null)} />}
      {dialog === 'address' && <AddressModal projectId={id} onClose={() => setDialog(null)} />}
      {dialog === 'proposal' && <ProposalModal projectId={id} proposal={proposal} onClose={() => setDialog(null)} />}
      {selected != null && <TransactionModal entry={selected} onClose={() => setSelected(null)} />}
    </>
  )
}

function ProposalModal (props: { projectId: string, proposal?: ProposalView, onClose: () => void }) {
  const view = useTreasury()
  const { proposal, projectId } = props
  const [name, setName] = useState(proposal?.name ?? '')
  const [proposalHash, setHash] = useState(proposal?.proposalHash ?? '')
  const [url, setUrl] = useState(proposal?.url ?? '')
  const [description, setDescription] = useState(proposal?.description ?? '')
  const [addressId, setAddressId] = useState(proposal?.addressId ?? '')
  const [archived, setArchived] = useState(proposal?.archived ?? false)

  return (
    <FormModal title={proposal != null ? 'Edit proposal' : 'Add proposal'} submit='Save' onClose={props.onClose}
      onSubmit={async () => { await call('proposal.save', { id: proposal?.id ?? null, projectId, addressId: addressId === '' ? null : addressId, name, proposalHash, url, description, archived }) }}>
      <Field label='Name'><input value={name} maxLength={100} autoFocus onChange={event => setName(event.target.value)} /></Field>
      <Field label='Proposal hash' hint='64 hexadecimal characters, can be added later'><input className='mono' value={proposalHash} onChange={event => setHash(event.target.value)} /></Field>
      <Field label='Dash Central URL'><input value={url} placeholder='https://www.dashcentral.org/p/…' onChange={event => setUrl(event.target.value)} /></Field>
      <Field label='Payout address'>
        <select value={addressId} onChange={event => setAddressId(event.target.value)}>
          <option value=''>Not selected</option>
          {view.addresses.filter(address => address.projectId === projectId && address.branch === 0 && address.createdAt > 0).map(address => <option key={address.id} value={address.id}>{address.label} · {short(address.address)}</option>)}
        </select>
      </Field>
      <Field label='Description'><textarea rows={3} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
      {proposal != null && <label className='check'><input type='checkbox' checked={archived} onChange={event => setArchived(event.target.checked)} />Archived</label>}
    </FormModal>
  )
}
