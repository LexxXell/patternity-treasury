import { useState, type ReactNode } from 'react'
import { parseDash } from '../../../shared/money'
import type { AppState } from '../../../shared/types'
import { ExportButtons } from '../ExportButtons'
import { Card, Copy, Field, isNewPassword, NewPassword, Notice, PasswordField, PasswordModal, Result, Tabs } from '../components'
import { call, plural, shortDash, useAction, useTreasury } from '../lib'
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
          <Setting title='Lock without activity' text='Forgets the publishing key after this many minutes. Sleep and screen lock do it at once.'>
            <input type='number' aria-label='Minutes' min={1} max={240} value={minutes} onChange={event => setMinutes(event.target.value)} />
            <button disabled={minutes === String(settings.autoLockMinutes)} onClick={() => { void save(async () => { await call('treasury.updateSettings', { ...settings, autoLockMinutes: Number(minutes) }) }) }}>Save</button>
          </Setting>
          <Setting title='Close everything on lock' text='Balances and names are hidden too, and the master password is needed to see them again.'>
            <input type='checkbox' className='switch' role='switch' aria-label='Close everything on lock' checked={settings.hideOnLock} onChange={event => { void save(async () => { await call('treasury.updateSettings', { ...settings, hideOnLock: event.target.checked }) }) }} />
          </Setting>
          <Setting title='Set dust aside' text='Coins from strangers below this amount are never spent, so nobody can link your addresses with them. 0 turns the filter off.'>
            <span className='with-unit'><input inputMode='decimal' aria-label='Dust limit' value={dust} onChange={event => setDust(event.target.value)} /><span>DASH</span></span>
            <button disabled={dust === shortDash(settings.dustLimit)} onClick={() => { void save(async () => { await call('treasury.updateSettings', { ...settings, dustLimit: Number(dust) === 0 ? 0n : parseDash(dust.replace(',', '.')) }) }) }}>Save</button>
          </Setting>
          <Setting title='View without a password' text={view.keyringAvailable ? 'Opens balances and history with the system keyring. Payments and publishing still need the master password.' : 'This system has no secure keyring.'}>
            <input type='checkbox' className='switch' role='switch' aria-label='View without a password' checked={view.keyringEnabled} disabled={!view.keyringAvailable} onChange={event => { void save(async () => { await call('treasury.setKeyring', { enabled: event.target.checked }) }) }} />
          </Setting>
        </div>
        <Result action={action} />
      </Card>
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
      {dialog === 'export' && <PasswordModal title='Save a metadata backup' submit='Choose file…' text='The master password is needed to derive the backup key.' onClose={() => setDialog(null)} onSubmit={async password => { const result = await call('backup.saveMetadata', { password }); void action.run(async () => saved(result)) }} />}
      {dialog === 'import' && (
        <PasswordModal title='Import a metadata backup' submit='Choose file…' text='Adds records that are absent here. Existing records are not changed.' onClose={() => setDialog(null)}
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
