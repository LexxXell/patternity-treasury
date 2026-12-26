import { useState } from 'react'
import type { Direction, LedgerEntry } from '../../../shared/types'
import { ExportMenu } from '../ExportButtons'
import { Card, entryTitle, Result, TransactionList } from '../components'
import { Icon } from '../icons'
import { knownAddress, plural, projectName, RESERVE_NAME, useAction, useTreasury } from '../lib'
import { TransactionModal } from '../TransactionModal'

const PAGE_SIZE = 100

export function Transactions () {
  const view = useTreasury()
  const action = useAction()
  const [search, setSearch] = useState('')
  const [scope, setScope] = useState('all')
  const [addressId, setAddressId] = useState('')
  const [direction, setDirection] = useState<Direction | ''>('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [more, setMore] = useState(false)
  const [dust, setDust] = useState(false)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [selected, setSelected] = useState<LedgerEntry | null>(null)

  const scoped = scope === 'all' ? view.transactions : view.projectTransactions[scope] ?? []
  const dusty = scoped.filter(entry => entry.dust).length
  const all = dust ? scoped : scoped.filter(entry => !entry.dust)
  const addresses = view.addresses.filter(address => address.used && (scope === 'all' || (address.projectId ?? '') === scope))
  const address = view.addresses.find(item => item.id === addressId)
  const needle = search.trim().toLowerCase()
  // A pending transaction happens now
  const start = from !== '' ? new Date(`${from}T00:00:00`).getTime() : 0
  const end = to !== '' ? new Date(`${to}T23:59:59.999`).getTime() : Infinity
  const entries = all.filter(entry => {
    const time = entry.time ?? Date.now()

    return (direction === '' || entry.direction === direction) && (address == null || entry.addresses.includes(address.address)) && time >= start && time <= end &&
      (needle === '' || [entryTitle(entry), entry.category, entry.txid, ...entry.addresses, ...entry.counterparties.flatMap(({ address }) => address != null ? [address, knownAddress(view, address)?.name ?? ''] : [])].some(value => value.toLowerCase().includes(needle)))
  })
  const filtered = needle !== '' || scope !== 'all' || direction !== '' || addressId !== '' || from !== '' || to !== ''
  const clear = (): void => {
    setSearch('')
    setScope('all')
    setDirection('')
    setAddressId('')
    setFrom('')
    setTo('')
  }

  return (
    <>
      <div className='toolbar'>
        <span className='with-icon'><Icon name='search' size={16} /><input aria-label='Search transactions' placeholder='Search by note, recipient, address or id' value={search} onChange={event => setSearch(event.target.value)} /></span>
        <select aria-label='Project' value={scope} onChange={event => { setScope(event.target.value); setAddressId('') }}>
          <option value='all'>All projects</option>{view.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}<option value=''>{RESERVE_NAME}</option>
        </select>
        <select aria-label='Direction' value={direction} onChange={event => setDirection(event.target.value as Direction | '')}>
          <option value=''>In and out</option><option value='incoming'>Received</option><option value='outgoing'>Sent</option><option value='internal'>Internal</option><option value='mixed'>Shared with other wallets</option>
        </select>
        <button aria-expanded={more} onClick={() => setMore(!more)}><Icon name='settings' size={15} />Filters</button>
        <ExportMenu action={action} except={['projects', 'addresses', 'balances', 'funding']} scope={address != null ? { addressId: address.id } : scope === 'all' ? {} : { projectId: scope === '' ? null : scope }} />
      </div>
      {more && (
        <div className='toolbar'>
          <select aria-label='Address' value={addressId} onChange={event => setAddressId(event.target.value)}><option value=''>Any address</option>{addresses.map(item => <option key={item.id} value={item.id}>{projectName(view, item.projectId)} · {item.label}</option>)}</select>
          <label className='row tight muted'>From <input type='date' value={from} onChange={event => setFrom(event.target.value)} /></label>
          <label className='row tight muted'>to <input type='date' value={to} onChange={event => setTo(event.target.value)} /></label>
          <span className='muted fine'>Export takes the project or address, not the other filters</span>
        </div>
      )}
      <Result action={action} />
      {filtered && <div className='row muted'>{plural(entries.length, 'transaction')} found<button className='link' onClick={clear}>Clear filters</button></div>}
      {dusty > 0 && <label className='check'><input type='checkbox' checked={dust} onChange={event => setDust(event.target.checked)} />Show dust ({dusty})</label>}
      <Card className='flush'>
        <TransactionList entries={entries.slice(0, limit)} onSelect={setSelected} scoped={scope !== 'all'} empty={filtered ? 'Nothing matches these filters.' : undefined} />
        {entries.length > limit && <button onClick={() => setLimit(limit + PAGE_SIZE)}>Show more</button>}
      </Card>
      {selected != null && <TransactionModal entry={selected} onClose={() => setSelected(null)} />}
    </>
  )
}
