import { useState } from 'react'
import type { Direction, LedgerEntry } from '../../../shared/types'
import { ExportButtons } from '../ExportButtons'
import { Card, Field, TransactionTable } from '../components'
import { projectName, RESERVE_NAME, useTreasury } from '../lib'
import { TransactionModal } from '../TransactionModal'

const PAGE_SIZE = 100

export function Transactions () {
  const view = useTreasury()
  const [scope, setScope] = useState('all')
  const [addressId, setAddressId] = useState('')
  const [direction, setDirection] = useState<Direction | ''>('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [selected, setSelected] = useState<LedgerEntry | null>(null)

  const all = scope === 'all' ? view.transactions : view.projectTransactions[scope] ?? []
  const addresses = view.addresses.filter(address => address.used && (scope === 'all' || (address.projectId ?? '') === scope))
  const address = view.addresses.find(item => item.id === addressId)
  // A pending transaction happens now
  const start = from !== '' ? new Date(`${from}T00:00:00`).getTime() : 0
  const end = to !== '' ? new Date(`${to}T23:59:59.999`).getTime() : Infinity
  const entries = all.filter(entry => {
    const time = entry.time ?? Date.now()

    return (direction === '' || entry.direction === direction) && (address == null || entry.addresses.includes(address.address)) && time >= start && time <= end
  })

  return (
    <>
      <Card title='Filters'>
        <div className='filters'>
          <Field label='Project'>
            <select value={scope} onChange={event => { setScope(event.target.value); setAddressId('') }}>
              <option value='all'>Whole organization</option>
              <option value=''>{RESERVE_NAME}</option>
              {view.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </Field>
          <Field label='Address'>
            <select value={addressId} onChange={event => setAddressId(event.target.value)}>
              <option value=''>Any</option>
              {addresses.map(item => <option key={item.id} value={item.id}>{projectName(view, item.projectId)} · {item.label} · {item.address.slice(0, 8)}…</option>)}
            </select>
          </Field>
          <Field label='Direction'>
            <select value={direction} onChange={event => setDirection(event.target.value as Direction | '')}>
              <option value=''>Any</option><option value='incoming'>Incoming</option><option value='outgoing'>Outgoing</option><option value='internal'>Internal</option><option value='mixed'>Shared with other wallets</option>
            </select>
          </Field>
          <Field label='From'><input type='date' value={from} onChange={event => setFrom(event.target.value)} /></Field>
          <Field label='To'><input type='date' value={to} onChange={event => setTo(event.target.value)} /></Field>
        </div>
      </Card>
      <Card title={`${entries.length} transaction(s)`}>
        <TransactionTable entries={entries.slice(0, limit)} onSelect={setSelected} scoped={scope !== 'all'} />
        {entries.length > limit && <button onClick={() => setLimit(limit + PAGE_SIZE)}>Show more</button>}
      </Card>
      <Card title='Export to CSV'>
        <p className='muted'>Exports the full history of the selected project or address, the direction and date filters are not applied.</p>
        <ExportButtons scope={address != null ? { addressId: address.id } : scope === 'all' ? {} : { projectId: scope === '' ? null : scope }} />
      </Card>
      {selected != null && <TransactionModal entry={selected} onClose={() => setSelected(null)} />}
    </>
  )
}
