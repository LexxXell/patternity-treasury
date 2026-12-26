import { useState } from 'react'
import type { Page } from '../App'
import { Backdrop } from '../Backdrop'
import { BalanceChart } from '../BalanceChart'
import { Card, Money, Notice, ProjectGlyph, Result, Totals, TransactionList, Worth } from '../components'
import { Icon } from '../icons'
import type { LedgerEntry } from '../../../shared/types'
import { call, formatTime, knownAddress, projectName, RESERVE_NAME, short, shortDash, useAction, useTreasury } from '../lib'
import { TransactionModal } from '../TransactionModal'

export function Overview (props: { onPage: (page: Page) => void, onPlatform: () => void, onProject: (id: string | null) => void, onReceive: () => void, onNewProject: () => void }) {
  const view = useTreasury()
  const { symbol } = view.asset
  const [selected, setSelected] = useState<LedgerEntry | null>(null)
  const { totals, core } = view
  const rows = [...view.projects.filter(project => !project.archived || project.totals.balance > 0n).map(({ id, name, totals }) => ({ id: id as string | null, name, balance: totals.balance })), ...view.unassigned.map(({ id, totals }) => ({ id, name: projectName(view, id), balance: totals.balance })), { id: null, name: RESERVE_NAME, balance: view.reserve.balance }]
    .sort((a, b) => a.balance === b.balance ? 0 : a.balance > b.balance ? -1 : 1)
  const share = (balance: bigint): number => totals.balance > 0n ? Number(balance * 1000n / totals.balance) / 10 : 0

  return (
    <>
      <UnsettledPayments />
      <Card className='hero'>
        <Backdrop />
        <div className='hero-top'>
          <div>
            <span className='muted'>Total balance</span>
            <div className='amount'>{core.lastSync == null ? <span className='muted'>…</span> : <><Money value={totals.balance} /><small>{symbol}</small></>}</div>
            {core.lastSync != null && <Worth value={totals.balance} rate />}
            {totals.unconfirmed > 0n && <span className='muted fine'>{shortDash(totals.unconfirmed)} of it is not confirmed yet</span>}
          </div>
          <BalanceChart entries={view.transactions.filter(({ dust }) => !dust)} balance={totals.balance} />
        </div>
        <Totals totals={totals} />
      </Card>
      <Setup {...props} />
      <div className='columns'>
        <Card className='flush' title='Recent transactions' actions={view.transactions.length > 0 && <button className='link' onClick={() => props.onPage('Transactions')}>All transactions</button>}>
          <TransactionList compact entries={view.transactions.filter(({ dust }) => !dust).slice(0, 7)} onSelect={setSelected} />
        </Card>
        <Card title='Where the funds are'>
          <div className='allocation'>
            {rows.map(row => (
              <button key={row.id ?? ''} onClick={() => props.onProject(row.id)}>
                <ProjectGlyph id={row.id} /><span className='ellipsis'>{row.name}</span><Money value={row.balance} />
                <span className='bar'><i style={{ width: `${row.balance > 0n ? Math.max(share(row.balance), .8) : 0}%` }} /></span>
              </button>
            ))}
          </div>
        </Card>
      </div>
      {selected != null && <TransactionModal entry={selected} onClose={() => setSelected(null)} />}
    </>
  )
}

/** The way from an empty treasury to one that the phrase alone brings back */
function Setup (props: { onPlatform: () => void, onReceive: () => void, onNewProject: () => void }) {
  const view = useTreasury()
  const { symbol } = view.asset
  const { platform, projects, totals } = view

  if (!view.recovery.complete || platform.initialized) {
    return null
  }

  const steps = [
    { title: 'Add the first project', text: 'Each project has its own addresses and coins', done: projects.length > 0, action: 'New project', run: props.onNewProject },
    { title: `Receive some ${symbol}`, text: 'About 0.05 DASH is enough to publish the records', done: totals.received > 0n || totals.balance > 0n, action: 'Receive', run: props.onReceive },
    { title: 'Create a Platform identity', text: 'It owns the encrypted records and pays for them', done: platform.identityId != null, action: 'Open Platform', run: props.onPlatform },
    { title: 'Publish the records', text: 'After that the phrase alone restores everything', done: false, action: 'Open Platform', run: props.onPlatform }
  ]
  const next = steps.findIndex(({ done }) => !done)

  return (
    <Card className='flush' title='Finish the setup'>
      <ol className='steps'>
        {steps.map((step, index) => (
          <li key={step.title} className={step.done ? 'done' : ''}>
            <span className='step-mark'>{step.done ? <Icon name='check' size={14} /> : index + 1}</span>
            <span className='grow'><strong>{step.title}</strong>{!step.done && <div className='muted fine'>{step.text}</div>}</span>
            {index === next && <button className='small' onClick={step.run}>{step.action}</button>}
          </li>
        ))}
      </ol>
    </Card>
  )
}

function UnsettledPayments () {
  const view = useTreasury()
  const { symbol } = view.asset
  const action = useAction()
  const unsettled = view.sends.filter(send => send.status === 'unknown' || send.status === 'broadcasting')

  if (unsettled.length === 0) {
    return action.done != null || action.error != null ? <Result action={action} /> : null
  }

  return (
    <Card title='Payments with an unknown result'>
      <Notice tone='warn'>Do not pay again. The coins are reserved, and resending repeats the same signed transaction, so the recipient can not be paid twice.</Notice>
      {unsettled.map(send => (
        <div className='spread' key={send.id}>
          <div><strong className='money'>{shortDash(send.amount)} {symbol}</strong> to <span title={send.recipient}>{knownAddress(view, send.recipient)?.name ?? <span className='mono'>{short(send.recipient)}</span>}</span><div className='muted fine'>{formatTime(send.createdAt)}{send.error != null && ` · ${send.error}`}</div></div>
          <div className='row'>
            <button className='small danger' disabled={action.busy} onClick={() => { void action.run(async () => { await call('send.discard', { id: send.id }); return 'The payment was discarded, its coins are free' }) }}>Discard</button>
            <button className='small' disabled={action.busy} onClick={() => { void action.run(async () => { await call('send.retry', { id: send.id }) }) }}>Check and resend</button>
          </div>
        </div>
      ))}
      <Result action={action} />
    </Card>
  )
}
