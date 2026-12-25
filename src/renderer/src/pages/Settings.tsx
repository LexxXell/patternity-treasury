import { useState, type ReactNode } from 'react'
import { DEFAULT_PIN_LIMIT, PIN_ATTEMPTS } from '../../../shared/constants'
import { parseDash } from '../../../shared/money'
import type { AppState } from '../../../shared/types'
import { ExportButtons } from '../ExportButtons'
import { Card, Copy, Field, FormModal, isNewPassword, Modal, NewPassword, Notice, PasswordField, PasswordModal, Qr, Result, Tabs } from '../components'
import { call, plural, readAmount, shortDash, useAction, useTreasury } from '../lib'
import { LabelModal } from '../Onboarding'

type Tab = 'organization' | 'security' | 'backups' | 'reports' | 'details'

export function Settings (props: { state: AppState, onChange: () => Promise<void> }) {
  const [tab, setTab] = useState<Tab>('organization')

  return (
    <>
      <Tabs<Tab> value={tab} onChange={setTab} items={[{ id: 'organization', label: 'Organization' }, { id: 'security', label: 'Security' }, { id: 'backups', label: 'Backups' }, { id: 'reports', label: 'Reports' }, { id: 'details', label: 'Details' }]} />
      {tab === 'organization' && <><General /><SignInName state={props.state} onChange={props.onChange} /></>}
      {tab === 'security' && <Security onChange={props.onChange} />}
      {tab === 'backups' && <Backups />}
      {tab === 'reports' && <Card title='Reports of the organization'><p className='muted'>CSV files without keys and xpub. Reports of one project are on its page.</p><ExportButtons scope={{}} /></Card>}
      {tab === 'details' && <About />}
    </>
  )
}

function SignInName (props: { state: AppState, onChange: () => Promise<void> }) {
  const view = useTreasury()
  const [editing, setEditing] = useState(false)
  const treasury = props.state.treasuries.find(({ id }) => id === `${view.network}-${view.fingerprint}`)

  if (treasury == null) {
    return null
  }

  return (
    <Card>
      <Setting title='Name on the sign-in screen' text={treasury.label !== '' ? `Shown as “${treasury.label}”, stored unencrypted` : `Only the code ${view.fingerprint} is shown, because the name of the organization is encrypted`}><button onClick={() => setEditing(true)}>{treasury.label !== '' ? 'Change…' : 'Set a name…'}</button></Setting>
      {editing && <LabelModal treasury={treasury} onChange={props.onChange} onClose={() => setEditing(false)} />}
    </Card>
  )
}

function Setting (props: { title: string, text: ReactNode, children: ReactNode }) {
  return <div className='setting'><div><strong>{props.title}</strong><p>{props.text}</p></div><div className='row'>{props.children}</div></div>
}

function General () {
  const view = useTreasury()
  const action = useAction()
  const [name, setName] = useState(view.treasury.name)
  const [description, setDescription] = useState(view.treasury.description)
  const [website, setWebsite] = useState(view.treasury.website)

  return (
    <Card title='Organization'>
      <form className='stack' onSubmit={event => { event.preventDefault(); void action.run(async () => { await call('treasury.update', { name, description, website }); return 'Saved on this computer. Publish it on the Platform page' }) }}>
        <div className='grid-2'>
          <Field label='Name'><input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></Field>
          <Field label='Website'><input value={website} placeholder='https://' onChange={event => setWebsite(event.target.value)} /></Field>
        </div>
        <Field label='Description'><textarea rows={2} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
        <Result action={action} />
        <div className='row end'><button className='primary' disabled={action.busy || !view.recovery.complete || (name === view.treasury.name && description === view.treasury.description && website === view.treasury.website)}>Save</button></div>
      </form>
    </Card>
  )
}

function Security (props: { onChange: () => Promise<void> }) {
  const view = useTreasury()
  const action = useAction()
  const password = useAction()
  const { settings } = view
  const [dust, setDust] = useState(shortDash(view.settings.dustLimit))
  const [pin, setPin] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [minutes, setMinutes] = useState(String(settings.autoLockMinutes))
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeated, setRepeated] = useState('')
  const save = async (work: () => Promise<void>): Promise<void> => {
    await action.run(work)
    await props.onChange()
  }

  return (
    <>
      <Card>
        <div>
          <Setting title='Lock without activity' text='Forgets the keys and the PIN access after this many minutes. Sleep and screen lock do it at once.'>
            <input type='number' aria-label='Minutes' min={1} max={240} value={minutes} onChange={event => setMinutes(event.target.value)} />
            <button disabled={minutes === String(settings.autoLockMinutes)} onClick={() => { void save(async () => { await call('treasury.updateSettings', { ...settings, autoLockMinutes: Number(minutes) }) }) }}>Save</button>
          </Setting>
          <Setting title='PIN for payments' text={view.pin.enabled ? `Replaces the master password until the lock, ${view.pin.limit != null ? `up to ${shortDash(view.pin.limit)} DASH in total` : 'without a limit'}. ${view.pin.ready ? 'It works now.' : 'It works after the next entry of the master password.'}` : 'Four digits instead of the master password, until the lock. The keys stay in the memory of this computer for that time.'}>
            {view.pin.enabled && <button onClick={() => { void save(async () => { await call('treasury.removePin', null) }) }}>Turn off</button>}
            <button onClick={() => setPin(true)}>{view.pin.enabled ? 'Change…' : 'Set PIN…'}</button>
          </Setting>
          {view.network === 'testnet' && <Setting title='View link' text='Opens this treasury in a browser, also on a phone, without the possibility to pay. Shows published records, balances and history. A trial on testnet.'>
            <button disabled={!view.platform.initialized} onClick={() => setSharing(true)}>Create…</button>
          </Setting>}
          <Setting title='Close everything on lock' text='Balances and names are hidden too, and the master password is needed to see them again.'>
            <input type='checkbox' className='switch' role='switch' aria-label='Close everything on lock' checked={settings.hideOnLock} onChange={event => { void save(async () => { await call('treasury.updateSettings', { ...settings, hideOnLock: event.target.checked }) }) }} />
          </Setting>
          <Setting title='Set dust aside' text='Coins from strangers below this amount are never spent, so nobody can link your addresses with them. 0 turns the filter off.'>
            <span className='with-unit'><input inputMode='decimal' aria-label='Dust limit' value={dust} onChange={event => setDust(event.target.value)} /><span>DASH</span></span>
            <button disabled={dust === shortDash(settings.dustLimit)} onClick={() => { void save(async () => { await call('treasury.updateSettings', { ...settings, dustLimit: Number(dust) === 0 ? 0n : parseDash(dust.replace(',', '.')) }) }) }}>Save</button>
          </Setting>
          <Setting title='View without a password' text={view.keyringAvailable ? 'Opens balances and history with the system keyring. The first payment or publishing still needs the master password.' : 'This system has no secure keyring.'}>
            <input type='checkbox' className='switch' role='switch' aria-label='View without a password' checked={view.keyringEnabled} disabled={!view.keyringAvailable} onChange={event => { void save(async () => { await call('treasury.setKeyring', { enabled: event.target.checked }) }) }} />
          </Setting>
        </div>
        <Result action={action} />
      </Card>
      {sharing && <ViewLinkModal onClose={() => setSharing(false)} />}
      {pin && <PinModal onClose={() => { setPin(false); void props.onChange() }} />}
      <Card title='Change the master password'>
        <form className='stack' onSubmit={event => {
          event.preventDefault()
          void password.run(async () => {
            await call('treasury.changePassword', { current, next })
            setCurrent('')
            setNext('')
            setRepeated('')

            return 'The password was changed. Older backup files still open with the old one'
          })
        }}>
          <PasswordField label='Current password' value={current} onChange={setCurrent} />
          <NewPassword label='New password' password={next} repeated={repeated} onPassword={setNext} onRepeated={setRepeated} />
          <Result action={password} />
          <div className='row end'><button className='primary' disabled={password.busy || current === '' || !isNewPassword(next, repeated)}>{password.busy ? 'Changing…' : 'Change password'}</button></div>
        </form>
      </Card>
    </>
  )
}

function ViewLinkModal (props: { onClose: () => void }) {
  const action = useAction()
  const [password, setPassword] = useState('')
  const [link, setLink] = useState<string | null>(null)

  if (link != null) {
    return (
      <Modal title='View link' onClose={props.onClose}>
        <Notice tone='warn'>Whoever has this link sees all projects, balances and notes, also new ones. It can not be revoked. It can not send payments. After several new projects make a new link.</Notice>
        <div className='receive'><Qr large value={link} /><div className='row'><Copy value={link} label='Copy link' className='primary' /></div></div>
      </Modal>
    )
  }

  return (
    <Modal title='Create a view link' onClose={props.onClose} onSubmit={() => { void action.run(async () => { setLink(await call('share.viewLink', { password })) }) }} footer={
      <><button type='button' className='ghost' onClick={props.onClose}>Cancel</button><button className='primary' disabled={action.busy || password === ''}>Create link</button></>
    }>
      <p className='soft'>The link holds the key that reads the records and the public keys of the addresses. Give it only to people who may see everything.</p>
      <PasswordField value={password} onChange={setPassword} autoFocus />
      <Result action={action} />
    </Modal>
  )
}

function PinModal (props: { onClose: () => void }) {
  const view = useTreasury()
  const [password, setPassword] = useState('')
  const [pin, setPin] = useState('')
  const [repeated, setRepeated] = useState('')
  const [limited, setLimited] = useState(view.pin.enabled ? view.pin.limit != null : view.network === 'mainnet')
  const [limit, setLimit] = useState(shortDash(view.pin.limit ?? DEFAULT_PIN_LIMIT))
  const value = readAmount(limit)
  const digits = (text: string): string => text.replace(/\D/g, '')

  return (
    <FormModal title={view.pin.enabled ? 'Change PIN' : 'Set PIN'} submit='Save PIN' disabled={password === '' || pin.length !== 4 || pin !== repeated || (limited && (value == null || value === 0n))} onClose={props.onClose}
      onSubmit={async () => { await call('treasury.setPin', { password, pin, limit: limited ? value : null }) }}>
      <PasswordField value={password} onChange={setPassword} autoFocus />
      <div className='grid-2'>
        <Field label='New PIN' hint='4 digits'><input className='pin' type='password' inputMode='numeric' autoComplete='off' maxLength={4} value={pin} onChange={event => setPin(digits(event.target.value))} /></Field>
        <Field label='Repeat the PIN' tone={repeated.length === 4 ? repeated === pin ? 'good' : 'bad' : undefined} hint={repeated.length < 4 ? ' ' : repeated === pin ? 'The PINs match' : 'The PINs are different'}><input className='pin' type='password' inputMode='numeric' autoComplete='off' maxLength={4} value={repeated} onChange={event => setRepeated(digits(event.target.value))} /></Field>
      </div>
      <label className='check'><input type='checkbox' checked={limited} onChange={event => setLimited(event.target.checked)} />Limit what the PIN can spend</label>
      {limited && <Field label='Limit' tone={value == null || value === 0n ? 'bad' : undefined} hint='For all payments together. The master password is asked above it, and starts the limit again'><span className='with-unit'><input inputMode='decimal' value={limit} onChange={event => setLimit(event.target.value)} /><span>DASH</span></span></Field>}
      <Notice tone='info'>After {PIN_ATTEMPTS} wrong attempts only the master password works. A PIN stops a person at your computer, not malware on it.</Notice>
    </FormModal>
  )
}

function Backups () {
  const view = useTreasury()
  const action = useAction()
  const [dialog, setDialog] = useState<'export' | 'import' | null>(null)
  const saved = (result: { path: string } | null): string | undefined => result != null ? `Saved to ${result.path}` : undefined

  return (
    <Card>
      {view.platform.pending.length > 0 && <Notice tone='warn'>{plural(view.platform.pending.length, 'change')} exist only on this computer. Publish them or save a backup.</Notice>}
      <div>
        <Setting title='Wallet backup' text='Encrypted recovery phrase and all local data. Opens with the current master password.'><button disabled={action.busy} onClick={() => { void action.run(async () => saved(await call('backup.saveWallet', null))) }}>Save…</button></Setting>
        <Setting title='Metadata backup' text='Projects, labels, proposals and notes, encrypted with a key of the recovery phrase.'><button onClick={() => setDialog('export')}>Save…</button><button disabled={!view.recovery.complete} onClick={() => setDialog('import')}>Import…</button></Setting>
        <Setting title='Recovery descriptor' text='Public identifiers that speed up the recovery: identity, contract, versions. No keys, but it links the treasury to its identity.'><button disabled={action.busy} onClick={() => { void action.run(async () => saved(await call('backup.saveDescriptor', null))) }}>Save…</button></Setting>
      </div>
      <Result action={action} />
      {dialog === 'export' && <PasswordModal master title='Save a metadata backup' submit='Choose file…' text='The master password is needed to derive the backup key.' onClose={() => setDialog(null)} onSubmit={async password => { const result = await call('backup.saveMetadata', { password }); void action.run(async () => saved(result)) }} />}
      {dialog === 'import' && (
        <PasswordModal master title='Import a metadata backup' submit='Choose file…' text='Adds records that are absent here. Existing records are not changed.' onClose={() => setDialog(null)}
          onSubmit={async password => { const result = await call('backup.importMetadata', { password }); void action.run(async () => result != null ? `${result.added} record(s) added, ${result.skipped} already here` : undefined) }} />
      )}
    </Card>
  )
}

function About () {
  const view = useTreasury()

  return (
    <Card title='Technical details'>
      <dl className='facts'>
        <dt>Network</dt><dd>{view.network}</dd>
        <dt>Wallet fingerprint</dt><dd className='mono'>{view.fingerprint}</dd>
        <dt>Treasury id</dt><dd className='mono wrap'>{view.treasuryId} <Copy value={view.treasuryId} /></dd>
        <dt>Derivation</dt><dd>BIP39, BIP44 for payments, DIP-13 for the identity, NDK-1 for encryption</dd>
        <dt>Balance source</dt><dd>Dashscan. It sees the addresses of the wallet and your IP address, never an xpub</dd>
      </dl>
    </Card>
  )
}
