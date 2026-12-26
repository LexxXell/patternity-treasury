import { useState } from 'react'
import type { LedgerEntry } from '../../../shared/types'
import { Backdrop } from '../Backdrop'
import { AddressModal, AddressTable } from './Addresses'
import { ExportMenu } from '../ExportButtons'
import { FundingModal, FundingTable } from '../FundingSources'
import { Icon } from '../icons'
import { Names } from '../NamesCard'
import { ProjectModal } from './Projects'
import { Availability, Badge, Card, FormModal, Menu, Money, Notice, OpenLink, PasswordField, ProjectGlyph, Result, Tabs, Totals, TransactionList, Worth } from '../components'
import { call, projectName, shortDash, useAction, useTreasury } from '../lib'
import { TransactionModal } from '../TransactionModal'

type Tab = 'transactions' | 'addresses' | 'names' | 'funding'

/** A project, or the reserve of the treasury when the id is null */
export function ProjectPage (props: { id: string | null }) {
  const view = useTreasury()
  const { symbol } = view.asset
  const action = useAction()
  const { id } = props
  const [tab, setTab] = useState<Tab>('transactions')
  const [dialog, setDialog] = useState<'edit' | 'address' | 'funding' | 'change' | null>(null)
  const [selected, setSelected] = useState<LedgerEntry | null>(null)
  const project = view.projects.find(project => project.id === id)

  const unassigned = view.unassigned.find(account => account.id === id)

  if (id != null && project == null && unassigned == null) {
    return <Notice tone='warn'>The project list changed. Open Wallets to check the current project for this account.</Notice>
  }

  const totals = project?.totals ?? unassigned?.totals ?? view.reserve
  const addresses = view.addresses.filter(address => address.projectId === id)
  const sources = view.fundingSources.filter(source => source.projectId === id)
  const entries = view.projectTransactions[id ?? ''] ?? []
  const archive = async (): Promise<void> => {
    if (project != null) {
      const { name, description, website, archived } = project
      await action.run(async () => { await call('project.update', { id: project.id, name, description, website, archived: !archived }) })
    }
  }

  const stopReturning = async (): Promise<void> => {
    await action.run(async () => {
      await call('project.setChange', { id: project?.id ?? '', toSource: false, password: '' })

      return 'Change goes to new addresses again'
    })
  }

  return (
    <>
      <Card className='hero'>
        <Backdrop />
        <div className='spread' style={{ alignItems: 'flex-start' }}>
          <div className='row'>
            <ProjectGlyph id={id} size={44} />
            <div><div className='row'><h2 style={{ fontSize: 18 }}>{projectName(view, id)}</h2>{project?.archived === true && <Badge>Archived</Badge>}{project?.changeToSource === true && <Badge>Change to the same address</Badge>}{project?.website != null && project.website !== '' && <OpenLink kind='website' value={project.website}>{project.website.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')}</OpenLink>}</div>
              <p className='muted'>{project != null ? project.description : unassigned != null ? 'Found on the chain, but no project describes this account' : 'Funds that belong to no project'}</p></div>
          </div>
          <div className='row nowrap'>
            <ExportMenu scope={{ projectId: id }} action={action} />
            {project != null && !view.readOnly && <Menu label='Project actions' disabled={!view.recovery.complete}><button onClick={() => setDialog('edit')}>Edit…</button><button onClick={() => { void archive() }}>{project.archived ? 'Restore from archive' : 'Archive'}</button><button onClick={() => { if (project.changeToSource === true) { void stopReturning() } else { setDialog('change') } }}>{project.changeToSource === true ? 'Send change to new addresses' : 'Return change to the same address…'}</button></Menu>}
          </div>
        </div>
        <div><div className='amount'><Money value={totals.balance} /><small>{symbol}</small></div><Worth value={totals.balance} />{totals.unconfirmed > 0n && <span className='muted fine'>{shortDash(totals.unconfirmed)} of it is not confirmed yet</span>}</div>
        <Availability projectId={id} />
        <Totals totals={totals} transfers />
      </Card>
      <Result action={action} />
      <Tabs<Tab> value={tab} onChange={setTab} items={[
        { id: 'transactions', label: 'Transactions', count: entries.length },
        { id: 'addresses', label: 'Addresses', count: addresses.filter(address => address.branch === 0 && !address.archived).length },
        ...(project != null && !view.readOnly ? [{ id: 'names' as const, label: 'Names', count: (project.dpns?.names.length ?? 0) + (project.dpns?.requests.length ?? 0) }] : []),
        { id: 'funding', label: 'Funding sources', count: sources.length }
      ]} />
      {tab === 'transactions' && <Card className='flush'><TransactionList entries={entries} onSelect={setSelected} scoped /></Card>}
      {tab === 'addresses' && <AddressTable addresses={addresses} onCreate={() => setDialog('address')} />}
      {tab === 'names' && project != null && <Names project={project} />}
      {tab === 'funding' && <>{!view.readOnly && <div className='toolbar'><span className='grow' /><button disabled={!view.recovery.complete} onClick={() => setDialog('funding')}><Icon name='plus' size={15} />New source</button></div>}<FundingTable sources={sources} /></>}
      {dialog === 'edit' && <ProjectModal project={project} onClose={() => setDialog(null)} />}
      {dialog === 'change' && project != null && <ChangeModal id={project.id} name={project.name} onClose={() => setDialog(null)} />}
      {dialog === 'address' && <AddressModal projectId={id} onClose={() => setDialog(null)} />}
      {dialog === 'funding' && <FundingModal projectId={id} onClose={() => setDialog(null)} />}
      {selected != null && <TransactionModal entry={selected} onClose={() => setSelected(null)} />}
    </>
  )
}

function ChangeModal (props: { id: string, name: string, onClose: () => void }) {
  const [password, setPassword] = useState('')

  return (
    <FormModal danger title='Return change to the same address' submit='Turn on' disabled={password === ''} onClose={props.onClose}
      onSubmit={async () => { await call('project.setChange', { id: props.id, toSource: true, password }) }}>
      <Notice tone='warn'>This makes the project less private and less secure, and goes against the idea of an HD wallet, where every change gets a new address.</Notice>
      <ul className='plain'>
        <li><strong>Everyone sees the rest.</strong> Each payment shows what was paid and what stayed with {props.name}.</li>
        <li><strong>One address collects the history.</strong> All its payments are linked to each other for good.</li>
        <li><strong>Its public key becomes known</strong> with the first payment, while coins are still on it. A new address hides the key until it pays.</li>
      </ul>
      <p className='soft'>It is useful for a public project: the published address keeps showing the real balance. When several addresses pay, the change goes to the one that paid most.</p>
      <p className='muted fine'>Applies to every payment of this project from now on, until you turn it off. It moves no coins by itself. What the chain already shows stays there.</p>
      <PasswordField value={password} onChange={setPassword} autoFocus />
    </FormModal>
  )
}
