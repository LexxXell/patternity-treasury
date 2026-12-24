import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import QRCode from 'qrcode'
import { PURPOSES } from '../../shared/constants'
import { formatDash } from '../../shared/money'
import type { LedgerEntry, ScopeTotals } from '../../shared/types'
import { call, formatTime, projectName, short, useAction, useTreasury, type Action } from './lib'

export function Card (props: { title?: ReactNode, actions?: ReactNode, children: ReactNode, className?: string }) {
  return (
    <section className={`card ${props.className ?? ''}`}>
      {(props.title != null || props.actions != null) && <header className='card-head'><h2>{props.title}</h2><div className='row'>{props.actions}</div></header>}
      {props.children}
    </section>
  )
}

export function Money (props: { value: bigint, sign?: boolean, className?: string }) {
  const [whole, fraction] = formatDash(props.value).split('.')

  return <span className={`money ${props.className ?? ''}`}>{props.sign === true && props.value > 0n ? '+' : ''}{whole}<small>.{fraction}</small></span>
}

export function Stat (props: { label: string, value: bigint | null, hint?: string, big?: boolean }) {
  return (
    <div className={props.big === true ? 'stat stat-big' : 'stat'}>
      <span className='label'>{props.label}</span>
      {props.value != null ? <Money value={props.value} /> : <span>—</span>}
      {props.hint != null && <span className='muted'>{props.hint}</span>}
    </div>
  )
}

export function Totals (props: { totals: ScopeTotals, transfers?: boolean }) {
  const { totals } = props

  return (
    <div className='stats'>
      <Stat label='Received' value={totals.received} />
      <Stat label='From DAO proposals' value={totals.receivedDao} />
      <Stat label='Donations' value={totals.receivedDonations} />
      <Stat label='Sent' value={totals.sent} />
      <Stat label='Network fees' value={totals.fees} />
      {props.transfers === true && <Stat label='Moved in / out internally' value={totals.transfersIn - totals.transfersOut} />}
    </div>
  )
}

export function Badge (props: { tone?: 'good' | 'warn' | 'bad' | 'info', children: ReactNode, title?: string }) {
  return <span className={`badge ${props.tone ?? ''}`} title={props.title}>{props.children}</span>
}

export function Notice (props: { tone: 'good' | 'warn' | 'bad' | 'info', children: ReactNode }) {
  return <div className={`notice ${props.tone}`} role={props.tone === 'bad' ? 'alert' : 'status'}>{props.children}</div>
}

export function Result (props: { action: Action }) {
  const { error, done } = props.action

  if (error != null) {
    return <Notice tone='bad'>{error}</Notice>
  }

  return done != null ? <Notice tone='good'>{done}</Notice> : null
}

export function Field (props: { label: string, hint?: string, children: ReactNode }) {
  return <label className='field'><span className='label'>{props.label}</span>{props.children}{props.hint != null && <span className='muted'>{props.hint}</span>}</label>
}

export function PasswordField (props: { label?: string, hint?: string, value: string, onChange: (value: string) => void, autoFocus?: boolean }) {
  return (
    <Field label={props.label ?? 'Master password'} hint={props.hint}>
      <input type='password' autoComplete='off' value={props.value} autoFocus={props.autoFocus} onChange={event => props.onChange(event.target.value)} />
    </Field>
  )
}

export function Modal (props: { title: string, onClose: () => void, children: ReactNode, wide?: boolean }) {
  const { onClose } = props

  useEffect(() => {
    const close = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', close)

    return () => window.removeEventListener('keydown', close)
  }, [onClose])

  return (
    <div className='backdrop'>
      <div className={props.wide === true ? 'modal wide' : 'modal'} role='dialog' aria-modal='true' aria-label={props.title}>
        <header className='card-head'><h2>{props.title}</h2><button className='ghost' aria-label='Close' onClick={onClose}>✕</button></header>
        {props.children}
      </div>
    </div>
  )
}

/** A form in a dialog that closes itself after success */
export function FormModal (props: { title: string, submit: string, onClose: () => void, onSubmit: () => Promise<void>, children: ReactNode, danger?: boolean }) {
  const action = useAction()
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()

    if (await action.run(props.onSubmit)) {
      props.onClose()
    }
  }

  return (
    <Modal title={props.title} onClose={props.onClose}>
      <form className='stack' onSubmit={event => { void submit(event) }}>
        {props.children}
        <Result action={action} />
        <div className='row end'>
          <button type='button' className='ghost' onClick={props.onClose}>Cancel</button>
          <button type='submit' className={props.danger === true ? 'danger' : 'primary'} disabled={action.busy}>{action.busy ? 'Working…' : props.submit}</button>
        </div>
      </form>
    </Modal>
  )
}

export function PasswordModal (props: { title: string, text: ReactNode, submit: string, onClose: () => void, onSubmit: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState('')

  return (
    <FormModal title={props.title} submit={props.submit} onClose={props.onClose} onSubmit={async () => await props.onSubmit(password)}>
      <div>{props.text}</div>
      <PasswordField value={password} onChange={setPassword} autoFocus />
    </FormModal>
  )
}

export function Copy (props: { value: string, label?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(props.value)
    setCopied(true)
    setTimeout(() => setCopied(false), 1_500)
  }

  return <button type='button' className='ghost small' title={props.value} onClick={() => { void copy() }}>{copied ? 'Copied' : props.label ?? 'Copy'}</button>
}

export function Qr (props: { value: string }) {
  const [image, setImage] = useState<string | null>(null)

  useEffect(() => {
    void QRCode.toDataURL(props.value, { width: 220, margin: 2, color: { dark: '#120f33', light: '#ffffff' } }).then(setImage)
  }, [props.value])

  return image != null ? <img className='qr' src={image} alt={`QR code of ${props.value}`} /> : <div className='qr' />
}

export function PurposeInput (props: { value: string, onChange: (value: string) => void }) {
  return (
    <Field label='Purpose' hint='Pick one or type your own'>
      <input list='purposes' value={props.value} maxLength={100} onChange={event => props.onChange(event.target.value)} />
      <datalist id='purposes'>{PURPOSES.map(purpose => <option key={purpose} value={purpose} />)}</datalist>
    </Field>
  )
}

export function ProjectSelect (props: { value: string | null, onChange: (value: string | null) => void, label?: string }) {
  const view = useTreasury()

  return (
    <Field label={props.label ?? 'Project'}>
      <select value={props.value ?? ''} onChange={event => props.onChange(event.target.value === '' ? null : event.target.value)}>
        <option value=''>Treasury reserve (no project)</option>
        {view.projects.filter(project => !project.archived || project.id === props.value).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
    </Field>
  )
}

const DIRECTIONS = { incoming: 'Received', outgoing: 'Sent', internal: 'Internal transfer', mixed: 'Shared' }

export function signedAmount (entry: LedgerEntry): bigint {
  return entry.direction === 'outgoing' ? -entry.amount : entry.amount
}

export function TransactionTable (props: { entries: LedgerEntry[], onSelect: (entry: LedgerEntry) => void, scoped?: boolean }) {
  const view = useTreasury()

  if (props.entries.length === 0) {
    return <p className='muted'>{view.core.lastSync == null ? 'The history was not loaded yet.' : 'No transactions.'}</p>
  }

  return (
    <table>
      <thead><tr><th>Date</th><th>Type</th><th>Project</th><th>Note</th><th>Status</th><th className='right'>Amount, DASH</th></tr></thead>
      <tbody>
        {props.entries.map(entry => (
          <tr key={entry.txid} className='clickable' tabIndex={0} onClick={() => props.onSelect(entry)} onKeyDown={event => { if (event.key === 'Enter') { props.onSelect(entry) } }}>
            <td>{entry.time != null ? formatTime(entry.time) : 'Pending'}</td>
            <td><span className={`dot ${entry.direction}`} />{DIRECTIONS[entry.direction]}{entry.source === 'dao' && <> <Badge tone='info'>DAO</Badge></>}</td>
            <td>{entry.projectIds.map(id => projectName(view, id)).join(', ')}</td>
            <td className='ellipsis'>{[entry.category, entry.note].filter(Boolean).join(' · ') || <span className='muted'>{short(entry.txid, 6)}</span>}</td>
            <td><Confirmations entry={entry} /></td>
            <td className='right'><Money value={signedAmount(entry)} sign={entry.direction !== 'internal' || props.scoped === true} className={entry.direction} />{entry.uncertainty != null && <span title={entry.uncertainty}> ≈</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function Confirmations (props: { entry: LedgerEntry }) {
  const { confirmations, chainLocked, instantLocked } = props.entry

  if (chainLocked) {
    return <Badge tone='good' title={`${confirmations} confirmations`}>ChainLock</Badge>
  }

  if (confirmations > 0) {
    return <Badge tone={confirmations >= 6 ? 'good' : 'warn'}>{confirmations} conf.</Badge>
  }

  return instantLocked ? <Badge tone='info'>InstantSend</Badge> : <Badge tone='warn'>Unconfirmed</Badge>
}

export function OpenLink (props: { kind: 'transaction' | 'website', value: string, children: ReactNode }) {
  const action = useAction()

  return <button type='button' className='link' title={action.error ?? undefined} onClick={() => { void action.run(async () => { await call('app.openLink', { kind: props.kind, value: props.value }) }) }}>{props.children} ↗</button>
}
