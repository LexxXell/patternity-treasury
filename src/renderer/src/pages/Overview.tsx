import { useState } from 'react'
import { formatDash } from '../../../shared/money'
import type { LedgerEntry } from '../../../shared/types'
import { Badge, Card, Money, Result, Stat, Totals, TransactionTable } from '../components'
import { ago, call, formatTime, RESERVE_NAME, short, useAction, useTreasury } from '../lib'
import { TransactionModal } from '../TransactionModal'

export function Overview (props: { onProject: (id: string) => void }) {
  const view = useTreasury()
  const action = useAction()
  const [selected, setSelected] = useState<LedgerEntry | null>(null)
  const { totals, platform } = view
  const unsettled = view.sends.filter(send => send.status === 'unknown' || send.status === 'broadcasting')
  const rows = [...view.projects.filter(project => !project.archived || project.totals.balance > 0n).map(({ id, name, totals }) => ({ id, name, balance: totals.balance })), { id: null, name: RESERVE_NAME, balance: view.reserve.balance }]
  const share = (balance: bigint): number => totals.balance > 0n ? Number(balance * 1000n / totals.balance) / 10 : 0

  return (
    <>
      {unsettled.length > 0 && (
        <Card title='Payments with an unknown result'>
          <p className='muted'>Their coins are reserved. Resending repeats the same signed transaction, so the recipient can not be paid twice.</p>
          {unsettled.map(send => (
            <div className='row spread' key={send.id}>
              <span>{formatTime(send.createdAt)} · {formatDash(send.amount)} DASH → <span className='mono'>{short(send.recipient)}</span> {send.error != null && <span className='muted'>{send.error}</span>}</span>
              <span className='row'>
                <button disabled={action.busy} onClick={() => { void action.run(async () => { await call('send.retry', { id: send.id }) }) }}>Check and resend</button>
                <button className='danger' disabled={action.busy} onClick={() => { void action.run(async () => { await call('send.discard', { id: send.id }); return 'The payment was discarded, its coins are free' }) }}>Discard</button>
              </span>
            </div>
          ))}
          <Result action={action} />
        </Card>
      )}
      <Card className='hero'>
        <Stat big label={view.core.lastSync == null ? 'Total balance, not loaded yet' : 'Total balance, DASH'} value={view.core.lastSync == null ? null : totals.balance} />
        <div className='stats'><Stat label='Confirmed' value={view.core.lastSync == null ? null : totals.confirmed} /><Stat label='Unconfirmed' value={view.core.lastSync == null ? null : totals.unconfirmed} /></div>
      </Card>
      <Card title='All time'><Totals totals={totals} /></Card>
      <div className='grid-2'>
        <Card title='Balance by project'>
          {rows.map(row => (
            <button key={row.id ?? ''} className='bar-row' disabled={row.id == null} onClick={() => { if (row.id != null) { props.onProject(row.id) } }}>
              <span className='row spread'><span>{row.name}</span><Money value={row.balance} /></span>
              <span className='bar'><span style={{ width: `${share(row.balance)}%` }} /></span>
            </button>
          ))}
        </Card>
        <Card title='Metadata on Platform'>
          <dl>
            <dt>State</dt><dd>{!view.recovery.complete ? <Badge tone='warn'>Recovery not finished</Badge> : platform.pending.length > 0 ? <Badge tone='warn'>{platform.pending.length} change(s) only on this computer</Badge> : platform.initialized ? <Badge tone='good'>Synchronized</Badge> : <Badge tone='warn'>Not published</Badge>}</dd>
            <dt>Last synchronization</dt><dd>{ago(platform.lastSync ?? platform.lastPull)}</dd>
            <dt>Projects</dt><dd>{view.projects.filter(project => !project.archived).length}</dd>
            <dt>Addresses</dt><dd>{view.addresses.filter(address => !address.archived && address.branch === 0).length}</dd>
            <dt>Proposals</dt><dd>{view.proposals.filter(proposal => !proposal.archived).length}</dd>
          </dl>
          {platform.pending.length > 0 && <p className='muted'>Until it is published, this part can not be recovered from the phrase alone.</p>}
        </Card>
      </div>
      <Card title='Recent transactions'><TransactionTable entries={view.transactions.slice(0, 8)} onSelect={setSelected} /></Card>
      {selected != null && <TransactionModal entry={selected} onClose={() => setSelected(null)} />}
    </>
  )
}
