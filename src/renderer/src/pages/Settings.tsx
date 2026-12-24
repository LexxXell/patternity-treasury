import { useState } from 'react'
import { ExportButtons } from '../ExportButtons'
import { Card, Copy, Field, Notice, PasswordField, PasswordModal, Result } from '../components'
import { call, useAction, useTreasury } from '../lib'

export function Settings (props: { onChange: () => Promise<void> }) {
  return (
    <>
      <General />
      <Security onChange={props.onChange} />
      <Backups />
      <Card title='Reports of the organization'><p className='muted'>CSV without keys and xpub. A report of one project is on the page of the project.</p><ExportButtons scope={{}} /></Card>
      <About />
    </>
  )
}

function General () {
  const view = useTreasury()
  const action = useAction()
  const [name, setName] = useState(view.treasury.name)
  const [description, setDescription] = useState(view.treasury.description)
  const [website, setWebsite] = useState(view.treasury.website)

  return (
    <Card title='Organization'>
      <form className='stack' onSubmit={event => { event.preventDefault(); void action.run(async () => { await call('treasury.update', { name, description, website }); return 'Saved. Synchronize to publish it' }) }}>
        <div className='grid-2'>
          <Field label='Name'><input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></Field>
          <Field label='Website'><input value={website} placeholder='https://' onChange={event => setWebsite(event.target.value)} /></Field>
        </div>
        <Field label='Description'><textarea rows={2} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
        <Result action={action} />
        <div className='row end'><button className='primary' disabled={action.busy || !view.recovery.complete}>Save</button></div>
      </form>
    </Card>
  )
}

function Security (props: { onChange: () => Promise<void> }) {
  const view = useTreasury()
  const action = useAction()
  const password = useAction()
  const { settings } = view
  const [minutes, setMinutes] = useState(String(settings.autoLockMinutes))
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeated, setRepeated] = useState('')
  const save = async (work: () => Promise<void>): Promise<void> => {
    await action.run(work)
    await props.onChange()
  }

  return (
    <Card title='Security'>
      <div className='stack'>
        <Field label='Lock after minutes without activity'>
          <span className='row'><input className='short' type='number' min={1} max={240} value={minutes} onChange={event => setMinutes(event.target.value)} /><button onClick={() => { void save(async () => { await call('treasury.updateSettings', { ...settings, autoLockMinutes: Number(minutes) }) }) }}>Save</button></span>
        </Field>
        <label className='check'><input type='checkbox' checked={settings.hideOnLock} onChange={event => { void save(async () => { await call('treasury.updateSettings', { ...settings, hideOnLock: event.target.checked }) }) }} />Close the whole treasury on lock, balances and names included</label>
        <label className='check'><input type='checkbox' checked={view.keyringEnabled} disabled={!view.keyringAvailable} onChange={event => { void save(async () => { await call('treasury.setKeyring', { enabled: event.target.checked }) }) }} />Open the watch-only view without a password, using the system keyring</label>
        <span className='muted'>{view.keyringAvailable ? 'The keyring holds only the key of the local cache. The recovery phrase always needs the master password.' : 'This system has no secure keyring.'}</span>
        <Result action={action} />
        <details>
          <summary>Change the master password</summary>
          <form className='stack' onSubmit={event => {
            event.preventDefault()
            void password.run(async () => {
              if (next !== repeated) {
                throw new Error('The new passwords are different')
              }

              await call('treasury.changePassword', { current, next })
              setCurrent('')
              setNext('')
              setRepeated('')

              return 'The password was changed. Older backup files still open with the old one'
            })
          }}>
            <PasswordField label='Current password' value={current} onChange={setCurrent} />
            <div className='grid-2'><PasswordField label='New password' value={next} onChange={setNext} hint='At least 10 characters' /><PasswordField label='Repeat the new password' value={repeated} onChange={setRepeated} /></div>
            <Result action={password} />
            <div className='row end'><button className='primary' disabled={password.busy}>Change password</button></div>
          </form>
        </details>
      </div>
    </Card>
  )
}

function Backups () {
  const view = useTreasury()
  const action = useAction()
  const [dialog, setDialog] = useState<'export' | 'import' | null>(null)
  const saved = (result: { path: string } | null): string | undefined => result != null ? `Saved to ${result.path}` : undefined

  return (
    <Card title='Backups'>
      <div className='stack'>
        {view.platform.pending.length > 0 && <Notice tone='warn'>{view.platform.pending.length} change(s) exist only on this computer. Synchronize or save a backup.</Notice>}
        <BackupRow title='Wallet backup' text='Encrypted recovery phrase and all local data. Opens with the current master password.'><button disabled={action.busy} onClick={() => { void action.run(async () => saved(await call('backup.saveWallet', null))) }}>Save…</button></BackupRow>
        <BackupRow title='Metadata backup' text='Projects, labels, proposals and notes, encrypted with a key of the recovery phrase.'><button onClick={() => setDialog('export')}>Save…</button><button disabled={!view.recovery.complete} onClick={() => setDialog('import')}>Import…</button></BackupRow>
        <BackupRow title='Recovery descriptor' text='Public identifiers that speed up the recovery: identity, contract, versions. No keys, but it links the treasury to its identity.'><button disabled={action.busy} onClick={() => { void action.run(async () => saved(await call('backup.saveDescriptor', null))) }}>Save…</button></BackupRow>
        <Result action={action} />
      </div>
      {dialog === 'export' && <PasswordModal title='Save a metadata backup' submit='Choose file…' text='The master password is needed to derive the backup key.' onClose={() => setDialog(null)} onSubmit={async password => { const result = await call('backup.saveMetadata', { password }); void action.run(async () => saved(result)) }} />}
      {dialog === 'import' && (
        <PasswordModal title='Import a metadata backup' submit='Choose file…' text='Adds records that are absent here. Existing records are not changed.' onClose={() => setDialog(null)}
          onSubmit={async password => { const result = await call('backup.importMetadata', { password }); void action.run(async () => result != null ? `${result.added} record(s) added, ${result.skipped} already here` : undefined) }} />
      )}
    </Card>
  )
}

function BackupRow (props: { title: string, text: string, children: React.ReactNode }) {
  return <div className='row spread nowrap'><div><strong>{props.title}</strong><div className='muted'>{props.text}</div></div><div className='row nowrap'>{props.children}</div></div>
}

function About () {
  const view = useTreasury()

  return (
    <Card title='Technical details'>
      <dl>
        <dt>Network</dt><dd>{view.network}</dd>
        <dt>Wallet fingerprint</dt><dd className='mono'>{view.fingerprint}</dd>
        <dt>Treasury id</dt><dd className='mono wrap'>{view.treasuryId} <Copy value={view.treasuryId} /></dd>
        <dt>Derivation</dt><dd>BIP39, BIP44 for payments, DIP-13 for the identity, NDK-1 for encryption</dd>
        <dt>Balance source</dt><dd>Dashscan. It sees the addresses of the wallet and your IP address, never an xpub</dd>
      </dl>
    </Card>
  )
}
