import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import QRCode from 'qrcode'
import { sameAsset } from '../../shared/assets'
import { CATEGORIES, PURPOSES } from '../../shared/constants'
import { FUNDING_TYPES, type FundingType } from '../../shared/funding'
import { formatUnits } from '../../shared/money'
import type { LedgerEntry, ScopeTotals, TreasuryView } from '../../shared/types'
import { Glyph, Icon, type IconName } from './icons'
import { type Action, ago, call, formatClock, formatDay, inUsd, type KnownAddress, knownAddress, lookalikeOf, projectName, RESERVE_NAME, short, shortDash, splitDash, useAction, useTreasury } from './lib'

export type Tone = 'good' | 'warn' | 'bad' | 'info'

export function Card (props: { title?: ReactNode, actions?: ReactNode, children: ReactNode, className?: string }) {
  return (
    <section className={`card ${props.className ?? ''}`}>
      {(props.title != null || props.actions != null) && <header className='card-head'><h2>{props.title}</h2><div className='row'>{props.actions}</div></header>}
      {props.children}
    </section>
  )
}

/** `pad` keeps the decimal points of a column in line, the empty digits are only hinted */
export function Money (props: { value: bigint, sign?: boolean, pad?: boolean, className?: string }) {
  const { value } = props
  const { asset } = useTreasury()
  const { whole, fraction, zeros } = splitDash(value)
  // In large balances the whole digits take nearly twice the space of the fraction.
  const long = whole.length * 2 + fraction.length >= 18

  if (value === 0n) {
    return <span className={`money nothing ${props.className ?? ''}`}>0</span>
  }

  return (
    <span className={`money ${props.className ?? ''}`} data-long={long || undefined} title={`${formatUnits(value, asset.decimals)} ${asset.symbol}`}>
      {value < 0n ? '−' : props.sign === true ? '+' : ''}{whole}<span className='fraction'>.{fraction}</span>{props.pad === true && zeros !== '' && <span className='zeros' aria-hidden='true'>{zeros}</span>}
    </span>
  )
}

/** A viewer has no local payment reservations. Only the owner sees what can be spent. */
export function Availability (props: { projectId?: string | null }) {
  const view = useTreasury()
  const wallet = view.wallets.find(item => item.canSpend && item.network === view.network && sameAsset(item.asset, view.asset))

  if (wallet == null || view.readOnly || !view.recovery.complete || view.core.lastSync == null || view.core.lastError != null || view.core.warning != null) {
    return null
  }

  const accounts = wallet.accounts.filter(account => props.projectId === undefined || account.projectId === props.projectId)
  const balance = accounts.reduce((total, account) => total + account.balance, 0n)
  const available = accounts.reduce((total, account) => total + account.available, 0n)

  if (available >= balance) {
    return null
  }

  return (
    <div className='availability fine'>
      <span>Available before fees <strong className='money'>{shortDash(available)} {wallet.asset.symbol}</strong></span>
      <span>Pending or reserved <strong className='money'>{shortDash(balance - available)} {wallet.asset.symbol}</strong></span>
    </div>
  )
}

/** The rest of what was received needs no line of its own */
const NAMED_FUNDING: FundingType[] = ['dao', 'grant', 'donation', 'investment', 'client']

/** Only what happened is shown, a row of zeros says nothing */
export function Totals (props: { totals: ScopeTotals, transfers?: boolean }) {
  const { totals } = props
  const values: Array<[string, bigint]> = [
    ['Received', totals.received], ...NAMED_FUNDING.map((type): [string, bigint] => [FUNDING_TYPES[type], totals.receivedBy[type]]), ['Sent', totals.sent], ['Network fees', totals.fees], ['Dust set aside', totals.dust],
    ...(props.transfers === true ? [['Moved in', totals.transfersIn], ['Moved out', totals.transfersOut]] as Array<[string, bigint]> : [])
  ]
  const shown = values.filter(([, value]) => value !== 0n)

  return shown.length === 0 ? null : <div className='stats'>{shown.map(([label, value]) => <div className='stat' key={label}><span>{label}</span><Money value={value} /></div>)}</div>
}

export function Badge (props: { tone?: Tone, children: ReactNode, title?: string }) {
  return <span className={`badge ${props.tone ?? ''}`} title={props.title}>{props.children}</span>
}

const NOTICE_ICONS: Record<Tone, IconName> = { good: 'check', warn: 'warn', bad: 'warn', info: 'info' }

export function Notice (props: { tone: Tone, children: ReactNode }) {
  return <div className={`notice ${props.tone}`} role={props.tone === 'bad' ? 'alert' : 'status'}><Icon name={NOTICE_ICONS[props.tone]} /><div>{props.children}</div></div>
}

export function Result (props: { action: Action }) {
  const { error, done } = props.action

  if (error != null) {
    return <Notice tone='bad'>{error}</Notice>
  }

  return done != null ? <Notice tone='good'>{done}</Notice> : null
}

export function Empty (props: { title: string, children: ReactNode, action?: ReactNode }) {
  return <div className='empty'><strong>{props.title}</strong><p>{props.children}</p>{props.action}</div>
}

export function Tabs<T extends string> (props: { items: Array<{ id: T, label: string, count?: number, tone?: 'warn' | 'bad' }>, value: T, onChange: (id: T) => void }) {
  return (
    <div className='tabs' role='tablist'>
      {props.items.map(({ id, label, count, tone }) => <button key={id} type='button' role='tab' aria-selected={id === props.value} onClick={() => props.onChange(id)}>{label}{count != null && count > 0 && <small className={tone != null ? `alert ${tone}` : undefined}>{count}</small>}</button>)}
    </div>
  )
}

export function Menu (props: { label: string, children: ReactNode, trigger?: ReactNode, disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) {
      return
    }

    const outside = (event: Event): void => {
      if (anchor.current?.contains(event.target as Node) !== true) {
        setOpen(false)
      }
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', escape)

    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div className='menu-anchor' ref={anchor}>
      <button type='button' className={props.trigger == null ? 'square' : ''} aria-label={props.trigger == null ? props.label : undefined} aria-expanded={open} disabled={props.disabled} onClick={() => setOpen(!open)}>{props.trigger ?? <Icon name='more' />}</button>
      {open && <div className='popover' onClick={() => setOpen(false)}>{props.children}</div>}
    </div>
  )
}

export function Field (props: { label: string, hint?: ReactNode, tone?: 'good' | 'bad', children: ReactNode }) {
  return <label className='field'><span className='label'>{props.label}</span>{props.children}{props.hint != null && <span className={`hint ${props.tone ?? ''}`}>{props.hint}</span>}</label>
}

export function PasswordField (props: { label?: string, hint?: ReactNode, tone?: 'good' | 'bad', value: string, onChange: (value: string) => void, autoFocus?: boolean }) {
  const [visible, setVisible] = useState(false)

  return (
    <Field label={props.label ?? 'Master password'} hint={props.hint} tone={props.tone}>
      <span className='with-button'>
        <input type={visible ? 'text' : 'password'} autoComplete='off' spellCheck={false} value={props.value} autoFocus={props.autoFocus} onChange={event => props.onChange(event.target.value)} />
        <button type='button' className='square' aria-label={visible ? 'Hide' : 'Show'} aria-pressed={visible} onClick={event => { event.preventDefault(); setVisible(!visible) }}><Icon name='eye' /></button>
      </span>
    </Field>
  )
}

/** The PIN when it works for this amount, otherwise the master password with the reason */
export function SecretField (props: { value: string, onChange: (value: string) => void, spend?: bigint, hint?: ReactNode, autoFocus?: boolean }) {
  const { pin, asset } = useTreasury()
  const [password, setPassword] = useState(false)
  const above = pin.left != null && (props.spend ?? 0n) > pin.left
  const usePin = pin.ready && !above && !password
  const { onChange } = props

  // Digits of a PIN are not the beginning of a password. Before the paint, so nothing typed is lost
  useLayoutEffect(() => { onChange('') }, [usePin]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!usePin) {
    const reason = !pin.enabled || password ? props.hint : !pin.ready ? 'Once, then the PIN works until the lock' : `Above the limit of the PIN, ${shortDash(pin.left ?? 0n)} ${asset.symbol} left. The master password starts it again`

    return <PasswordField key='password' value={props.value} onChange={onChange} autoFocus={props.autoFocus} hint={reason} />
  }

  return (
    <div className='field'>
      <span className='spread'><span className='label'>PIN</span><button type='button' className='link' onClick={() => setPassword(true)}>Use master password</button></span>
      <input key='pin' className='pin' type='password' aria-label='PIN' inputMode='numeric' autoComplete='off' maxLength={4} value={props.value} autoFocus={props.autoFocus} onFocus={event => event.target.select()} onChange={event => onChange(event.target.value.replace(/\D/g, ''))} />
      {props.hint != null && <span className='hint'>{props.hint}</span>}
    </div>
  )
}

const MIN_PASSWORD = 10

export const isNewPassword = (password: string, repeated: string): boolean => password.length >= MIN_PASSWORD && password === repeated

/** Tells while typing what would be refused after sending */
export function NewPassword (props: { password: string, repeated: string, onPassword: (value: string) => void, onRepeated: (value: string) => void, label?: string }) {
  const { password, repeated } = props
  const missing = MIN_PASSWORD - password.length

  return (
    <div className='grid-2'>
      <PasswordField label={props.label ?? 'Master password'} value={password} onChange={props.onPassword} tone={password !== '' && missing <= 0 ? 'good' : undefined}
        hint={password === '' ? 'At least 10 characters' : missing > 0 ? `${missing} more to go` : 'Long enough'} />
      <PasswordField label='Repeat it' value={repeated} onChange={props.onRepeated} tone={repeated === '' ? undefined : repeated === password ? 'good' : password.startsWith(repeated) ? undefined : 'bad'}
        hint={repeated === '' || (password.startsWith(repeated) && repeated !== password) ? ' ' : repeated === password ? 'The passwords match' : 'The passwords are different'} />
    </div>
  )
}

/** The native dialog keeps the focus inside and the page behind it inactive */
export function Modal (props: { title: ReactNode, name?: string, onClose: () => void, children: ReactNode, footer?: ReactNode, kind?: 'wide' | 'drawer' | 'editor', onSubmit?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    props.onSubmit?.()
  }

  // Close while the dialog is still mounted so the browser restores keyboard focus.
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()

    return () => element?.close()
  }, [])

  return (
    <dialog ref={dialog} className={props.kind ?? ''} aria-label={props.name ?? String(props.title)} onCancel={event => { event.preventDefault(); props.onClose() }}>
      <header className='dialog-head'><h2 className='ellipsis'>{props.title}</h2><button type='button' className='square' aria-label='Close' onClick={props.onClose}><Icon name='close' /></button></header>
      <form onSubmit={submit}>
        <div className='dialog-body'>{props.children}</div>
        {props.footer != null && <footer className='dialog-foot'>{props.footer}</footer>}
      </form>
    </dialog>
  )
}

/** A form in a dialog that closes itself after success */
export function FormModal (props: { title: string, submit: string, busy?: string, onClose: () => void, onSubmit: () => Promise<void>, children: ReactNode, danger?: boolean, disabled?: boolean }) {
  const action = useAction()
  const submit = async (): Promise<void> => {
    if (await action.run(props.onSubmit)) {
      props.onClose()
    }
  }

  return (
    <Modal title={props.title} onClose={props.onClose} onSubmit={() => { void submit() }} footer={
      <>
        <button type='button' className='ghost' onClick={props.onClose}>Cancel</button>
        <button type='submit' className={props.danger === true ? 'danger' : 'primary'} disabled={action.busy || props.disabled}>{action.busy ? props.busy ?? 'Working…' : props.submit}</button>
      </>
    }>
      {props.children}
      <Result action={action} />
    </Modal>
  )
}

export function PasswordModal (props: { title: string, text: ReactNode, submit: string, master?: boolean, onClose: () => void, onSubmit: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState('')

  return (
    <FormModal title={props.title} submit={props.submit} disabled={password === ''} onClose={props.onClose} onSubmit={async () => await props.onSubmit(password)}>
      <p className='soft'>{props.text}</p>
      {props.master === true ? <PasswordField value={password} onChange={setPassword} autoFocus /> : <SecretField value={password} onChange={setPassword} autoFocus />}
    </FormModal>
  )
}

export function Copy (props: { value: string, label?: string, className?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(props.value)
    setCopied(true)
    setTimeout(() => setCopied(false), 1_500)
  }

  return (
    <button type='button' className={props.className ?? (props.label != null ? 'small' : 'square tiny')} aria-label={props.label ?? 'Copy'} title={copied ? 'Copied' : 'Copy'} onClick={event => { event.stopPropagation(); event.preventDefault(); void copy() }}>
      <Icon name={copied ? 'check' : 'copy'} size={15} />{props.label != null && (copied ? 'Copied' : props.label)}
    </button>
  )
}

/** What the coins are worth. Coins of testnet are worth nothing, and that has to be said */
export function Worth (props: { value: bigint, rate?: boolean }) {
  const view = useTreasury()
  const { price, asset } = view

  if (price == null) {
    return null
  }

  const { change } = price

  return (
    <div className='worth'>
      <span>≈ {inUsd(props.value, price)}{view.network === 'testnet' && <span className='muted'> if it were real {asset.symbol}</span>}</span>
      {props.rate === true && <span className='muted' title={`CoinGecko, ${ago(price.time)}`}>1 {asset.symbol} = {inUsd(10n ** BigInt(asset.decimals), price)}{change != null && <span className={change < 0 ? 'down' : 'up'}> {change < 0 ? '−' : '+'}{Math.abs(change).toFixed(1)}%</span>}</span>}
    </div>
  )
}

export function AddressOwner (props: { known: KnownAddress }) {
  const { known } = props

  return known.kind === 'own'
    ? <span className='owner'><ProjectGlyph id={known.projectId} size={18} /><strong>{known.name}</strong><span className='muted'>{known.label}</span></span>
    : <span className='owner'><Icon name='contact' size={16} /><strong>{known.name}</strong><span className='muted'>Contact</span></span>
}

export function LookalikeNotice (props: { address: string }) {
  const view = useTreasury()
  const similar = lookalikeOf(view, props.address)

  return similar == null
    ? null
    : (
      <Notice tone='bad'>
        <strong>This is not the address of {similar.name}.</strong> Only the ends are the same. Scammers make such addresses and pay a trifle from them, so that you copy them from the history.
        <span className='compare'><span>Entered</span><AddressChunks value={props.address} /><span>Known</span><AddressChunks value={similar.address} /></span>
      </Notice>
      )
}

/** Groups of four are how people compare an address with another screen */
export function AddressChunks (props: { value: string }) {
  return <span className='chunks select' aria-label={props.value}>{props.value.match(/.{1,4}/g)?.map((part, index) => <b key={index}>{part}</b>)}</span>
}

export function Qr (props: { value: string, large?: boolean }) {
  const [image, setImage] = useState<string | null>(null)

  useEffect(() => {
    void QRCode.toDataURL(props.value, { width: props.large === true ? 1200 : 392, margin: 2, errorCorrectionLevel: props.large === true ? 'L' : 'M', color: { dark: '#120f33', light: '#ffffff' } }).then(setImage)
  }, [props.value, props.large])

  const className = props.large === true ? 'qr large' : 'qr'

  return image != null ? <img className={className} src={image} alt={props.large === true ? 'QR code' : `QR code of ${props.value}`} /> : <div className={className} />
}

function Suggested (props: { label: string, hint?: string, value: string, options: readonly string[], onChange: (value: string) => void }) {
  const id = `list-${props.label.toLowerCase()}`

  return (
    <Field label={props.label} hint={props.hint}>
      <input list={id} value={props.value} maxLength={100} onChange={event => props.onChange(event.target.value)} />
      <datalist id={id}>{props.options.map(option => <option key={option} value={option} />)}</datalist>
    </Field>
  )
}

/** The value is `all`, the id of a project, or empty for the reserve */
export function ScopeSelect (props: { value: string, onChange: (value: string) => void, all?: string }) {
  const view = useTreasury()

  return (
    <select aria-label='Project' className={props.all != null ? 'wide' : undefined} value={props.value} onChange={event => props.onChange(event.target.value)}>
      <option value='all'>{props.all ?? 'All projects'}</option>{view.projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}<option value=''>{RESERVE_NAME}</option>
    </select>
  )
}

/** A row of a table that opens its details, with the mouse or with Enter */
export function OpenRow (props: { onOpen: () => void, children: ReactNode }) {
  return <tr className='clickable' tabIndex={0} onClick={props.onOpen} onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) { props.onOpen() } }}>{props.children}</tr>
}

export const PurposeInput = (props: { value: string, onChange: (value: string) => void }) => <Suggested label='Purpose' hint='Pick one or type your own' options={PURPOSES} {...props} />
export const CategoryInput = (props: { value: string, onChange: (value: string) => void }) => <Suggested label='Category' options={CATEGORIES} {...props} />

export function ProjectSelect (props: { value: string | null, onChange: (value: string | null) => void, label?: string, balances?: boolean }) {
  const view = useTreasury()
  const balance = (value: bigint): string => props.balances === true ? ` · ${shortDash(value)} ${view.asset.symbol}` : ''
  // Without a matching option the browser shows the reserve above another account's address.
  const missing = view.projects.some(project => project.id === props.value) ? null : props.value
  const account = view.unassigned.find(item => item.id === missing)

  return (
    <>
      <Field label={props.label ?? 'Project'}>
        <select value={props.value ?? ''} onChange={event => props.onChange(event.target.value === '' ? null : event.target.value)}>
          <option value=''>{RESERVE_NAME}{balance(view.reserve.balance)}</option>
          {missing != null && <option value={missing} disabled>{projectName(view, missing)}</option>}
          {view.projects.filter(project => !project.archived || project.id === props.value).map(project => <option key={project.id} value={project.id}>{project.name}{balance(project.totals.balance)}</option>)}
        </select>
      </Field>
      {missing != null && <Notice tone='warn'>{account != null
        ? 'This account is separate from the treasury reserve. Verify its purpose before sharing an address. New addresses and funding sources need a project or the reserve.'
        : 'The project list changed. Check the account in Wallets before continuing.'}</Notice>}
      {props.balances === true && <Availability projectId={props.value} />}
    </>
  )
}

export const ProjectGlyph = (props: { id: string | null, size?: number }) => <Glyph seed={props.id ?? 'reserve'} size={props.size} />

const DIRECTIONS = { incoming: 'Received', outgoing: 'Sent', internal: 'Moved between own addresses', mixed: 'Shared transaction' }
const DIRECTION_ICONS: Record<LedgerEntry['direction'], IconName> = { incoming: 'receive', outgoing: 'send', internal: 'transactions', mixed: 'transactions' }

export function signedAmount (entry: LedgerEntry): bigint {
  return entry.direction === 'outgoing' ? -entry.amount : entry.amount
}

export function entryTitle (entry: LedgerEntry): string {
  return entry.note !== '' ? entry.note : entry.category !== '' ? entry.category : /asset.?lock/i.test(entry.type) ? 'Converted to Platform credits' : DIRECTIONS[entry.direction]
}

/** The other side in a few characters. Senders are left to the details, because the coins may come from a service */
function recipient (view: TreasuryView, entry: LedgerEntry): string {
  const [first, ...rest] = entry.counterparties
  const known = first?.address != null ? knownAddress(view, first.address) : null

  return entry.direction !== 'outgoing' || first?.address == null ? '' : ` · to ${known?.name ?? short(first.address, 6)}${rest.length > 0 ? ` and ${rest.length} more` : ''}`
}

const FUNDING_BADGES: Record<FundingType, string> = { dao: 'DAO', grant: 'Grant', donation: 'Donation', investment: 'Investment', client: 'Client', internal: 'Internal', other: 'Other' }

export function DirectionIcon (props: { entry: LedgerEntry }) {
  return <span className={`direction ${props.entry.direction}`}><Icon name={DIRECTION_ICONS[props.entry.direction]} size={16} /></span>
}

/** One line per transaction, grouped by day. A final state is normal and needs no mark */
export function TransactionList (props: { entries: LedgerEntry[], onSelect: (entry: LedgerEntry) => void, compact?: boolean, scoped?: boolean, empty?: string }) {
  const view = useTreasury()

  if (props.entries.length === 0) {
    return <Empty title={view.core.lastSync == null ? 'The history is not loaded yet' : 'No transactions'}>{view.core.lastSync == null ? 'It appears after the first connection to the network.' : props.empty ?? 'Payments show up here seconds after they are sent to one of your addresses.'}</Empty>
  }

  return (
    <div className={props.compact === true ? 'entries compact' : 'entries'}>
      {props.entries.flatMap((entry, index) => {
        const day = formatDay(entry.time)
        const first = index === 0 || formatDay(props.entries[index - 1].time) !== day
        const place = entry.projectIds.map(id => projectName(view, id)).join(', ')

        return [
          first && <div className='day' key={`${day}-${index}`}>{day}</div>,
          <button key={entry.txid} type='button' className='entry' onClick={() => props.onSelect(entry)}>
            <DirectionIcon entry={entry} />
            <span><span className='title'><span className='ellipsis'>{entryTitle(entry)}</span>{entry.dust && <Badge>Dust</Badge>}{entry.source != null && entry.source !== 'other' && !entry.dust && <Badge tone='info'>{FUNDING_BADGES[entry.source]}</Badge>}{!isFinal(entry) && <Confirmations entry={entry} />}</span><small className='ellipsis'>{entry.time != null ? formatClock(entry.time) : 'Now'}{recipient(view, entry)}{props.compact === true ? ` · ${place}` : entry.note !== '' && entry.category !== '' ? ` · ${entry.category}` : ''}</small></span>
            <span className='where soft ellipsis'>{props.scoped === true ? <span className='mono muted'>{short(entry.txid, 6)}</span> : place}</span>
            <span><Money value={signedAmount(entry)} pad sign={entry.direction === 'incoming' || props.scoped === true} className={entry.direction} />{entry.uncertainty != null && <span title={entry.uncertainty}> ≈</span>}</span>
          </button>
        ]
      })}
    </div>
  )
}

const isFinal = (entry: LedgerEntry): boolean => entry.chainLocked || entry.confirmations >= 6

export function Confirmations (props: { entry: LedgerEntry }) {
  const { confirmations, chainLocked, instantLocked } = props.entry

  if (chainLocked || confirmations >= 6) {
    return <Badge tone='good' title={`${confirmations} confirmations`}>Final</Badge>
  }

  if (instantLocked) {
    return <Badge tone='good' title='InstantSend: the network will not accept another spend of these coins'>Instantly locked</Badge>
  }

  return <Badge tone='warn'>{confirmations > 0 ? `${confirmations} of 6 confirmations` : 'Unconfirmed'}</Badge>
}

export function OpenLink (props: { kind: 'transaction' | 'website', value: string, children: ReactNode }) {
  const action = useAction()

  return <button type='button' className='link' title={action.error ?? undefined} onClick={() => { void action.run(async () => { await call('app.openLink', { kind: props.kind, value: props.value }) }) }}>{props.children}<Icon name='external' size={14} /></button>
}
