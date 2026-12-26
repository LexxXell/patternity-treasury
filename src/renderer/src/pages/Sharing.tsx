import { lazy, Suspense, useEffect, useState } from 'react'
import { MAX_LINK_LABEL } from '../../../shared/constants'
import type { LinkState, LinkView } from '../../../shared/types'
import { Badge, Card, Copy, Empty, Field, FormModal, Modal, Notice, PasswordField, PasswordModal, Qr, SecretField, type Tone } from '../components'
import { call, formatTime, useAction, useTreasury } from '../lib'

// Fonts and the reader of codes come only when a link is shown
const CardModal = lazy(async () => await import('../card/CardModal'))

type Dialog = { kind: 'create' | 'publish' | 'unpublish' | 'legacy' | 'retry' } | { kind: 'show' | 'close', link: LinkView } | { kind: 'legacy-address', title: string, url: string } | { kind: 'address', title: string, url: string, secret: boolean }

const STATES: Record<LinkState | 'off', [Tone | undefined, string]> = {
  publishing: ['warn', 'Not published yet'],
  active: ['good', 'Works'],
  closing: ['warn', 'Not closed yet'],
  off: [undefined, 'Off']
}

const State = (props: { value: LinkState | 'off' }) => <Badge tone={STATES[props.value][0]}>{STATES[props.value][1]}</Badge>

/** Links that open the treasury for reading */
export function Sharing () {
  const view = useTreasury()
  const { sharing } = view
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const loading = useAction()
  const close = (): void => setDialog(null)
  const unfinished = sharing.links.some(({ state }) => state !== 'active') || sharing.public?.state === 'publishing' || sharing.public?.state === 'closing'
  const { run } = loading

  // Another computer may have changed the links
  useEffect(() => { void run(async () => { await call('share.refresh', null) }) }, [run])

  if (!sharing.available) {
    return <Card><Empty title='Not available on this network yet'>View links are a trial and work only on testnet.</Empty></Card>
  }

  const ready = view.platform.initialized
  const shared = sharing.links.length > 0 || sharing.public?.state === 'active'
  const hidden = view.unassigned.some(({ totals }) => totals.balance > 0n)

  return (
    <>
      {!ready && <Notice tone='info'>Publish the records under Dash Platform first, the viewer reads them from there.</Notice>}
      {(sharing.lastError ?? loading.error) != null && <Notice tone='bad'>{sharing.lastError ?? loading.error}</Notice>}
      {unfinished && <Notice tone='warn'><div className='spread'><span>Not every change has reached Platform.</span><button className='small' onClick={() => setDialog({ kind: 'retry' })}>Try again</button></div></Notice>}
      {hidden && shared && <Notice tone='warn'>The viewers do not see all the money: an account without a project holds some. Open Wallets and send it to the reserve or to a project.</Notice>}
      {ready && view.platform.pending.length > 0 && shared && <Notice tone='info'>The viewers do not see your latest changes until you publish them under Settings, Dash Platform.</Notice>}

      <Card title='Private links' className='flush' actions={<button disabled={!ready} onClick={() => setDialog({ kind: 'create' })}>New link…</button>}>
        <p className='soft'>Opens the whole treasury in a browser for everyone who has the link: balances, projects, history and notes, without the possibility to pay. New projects appear by themselves.</p>
        {sharing.links.length === 0
          ? <Empty title='No private links'>Make one for each person, then you can close them one by one.</Empty>
          : (
            <table>
              <tbody>
                {sharing.links.map(link => (
                  <tr key={link.id}>
                    <td><strong>{link.label}</strong><small>{formatTime(link.createdAt)}</small></td>
                    <td><State value={link.state} /></td>
                    <td className='right'><span className='row end'>
                      <button className='small' disabled={link.state !== 'active'} onClick={() => setDialog({ kind: 'show', link })}>Show link</button>
                      <button className='small danger' onClick={() => setDialog({ kind: 'close', link })}>Close…</button>
                    </span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
      </Card>

      <Card title='Public treasury' actions={sharing.public != null && <State value={sharing.public.state} />}>
        <p className='soft'>For organizations that show their finances to everyone. One short address that never changes. The keys that read the treasury are published openly.</p>
        <div className='row'>
          {sharing.public?.state === 'active' && <button className='primary' onClick={() => setDialog({ kind: 'address', title: 'Public link', url: sharing.public?.url ?? '', secret: false })}>Show link</button>}
          {sharing.public?.state === 'active' || sharing.public?.state === 'publishing'
            ? <button className='danger' onClick={() => setDialog({ kind: 'unpublish' })}>Turn off…</button>
            : <button disabled={!ready} onClick={() => setDialog({ kind: 'publish' })}>Make public…</button>}
        </div>
      </Card>

      <Card title='Self-contained link'>
        <p className='soft'>A long link that carries the keys itself, so it needs no document on Platform. It can not be closed.</p>
        <div className='row'><button disabled={!ready} onClick={() => setDialog({ kind: 'legacy' })}>Create…</button></div>
      </Card>

      {dialog?.kind === 'create' && <CreateModal onClose={close} onCreated={(title, url) => setDialog({ kind: 'address', title, url, secret: true })} />}
      {dialog?.kind === 'show' && <SecretModal title={`Show the link “${dialog.link.label}”`} submit='Show' text='Whoever gets the link sees the whole treasury.' onClose={close}
        onSubmit={async password => { const url = await call('share.reveal', { id: dialog.link.id, password }); setDialog({ kind: 'address', title: dialog.link.label, url, secret: true }) }} />}
      {dialog?.kind === 'close' && <PasswordModal title={`Close the link “${dialog.link.label}”`} submit='Close the link' text='The link stops opening for everyone, other links keep working. Someone who opened it before may have kept the keys and can still read the treasury, also new records.' onClose={close}
        onSubmit={async password => { await call('share.close', { id: dialog.link.id, password }) }} />}
      {dialog?.kind === 'retry' && <PasswordModal title='Finish the changes' submit='Try again' text='Asks Platform what it already has, and publishes only the rest.' onClose={close} onSubmit={async password => { await call('share.retry', { password }) }} />}
      {dialog?.kind === 'publish' && <PublicModal onClose={close} />}
      {dialog?.kind === 'unpublish' && <PasswordModal title='Turn off the public mode' submit='Turn off' text='The public link stops opening. Everything that was public may already be copied, and those copies can still read the treasury. The address is kept for you and stays the same when you turn it on again.' onClose={close}
        onSubmit={async password => { await call('share.setPublic', { enabled: false, password, confirmation: '' }) }} />}
      {dialog?.kind === 'legacy' && <SecretModal master title='Create a self-contained link' submit='Create link' text='The link holds the key that reads the records and the public keys of the accounts. It can not be closed later.' onClose={close}
        onSubmit={async password => { const url = await call('share.viewLink', { password }); setDialog({ kind: 'legacy-address', title: 'Self-contained link', url }) }} />}
      {dialog?.kind === 'legacy-address' && <LongLinkModal {...dialog} onClose={close} />}
      {dialog?.kind === 'address' && <Suspense><CardModal title={dialog.title} url={dialog.url} isPublic={!dialog.secret} onClose={close} /></Suspense>}
    </>
  )
}

function CreateModal (props: { onClose: () => void, onCreated: (title: string, url: string) => void }) {
  const [label, setLabel] = useState('')
  const [password, setPassword] = useState('')
  const action = useAction()
  const submit = async (): Promise<void> => {
    const id = await call('share.create', { label, password })
    props.onCreated(label.trim(), await call('share.reveal', { id, password }))
  }

  return (
    <Modal title='New private link' onClose={props.onClose} onSubmit={() => { void action.run(submit) }} footer={
      <><button type='button' className='ghost' onClick={props.onClose}>Cancel</button><button className='primary' disabled={action.busy || label.trim() === '' || password === ''}>{action.busy ? 'Publishing…' : 'Create link'}</button></>
    }>
      <Field label='Name' hint='Only you see it, for example who gets the link'><input value={label} maxLength={MAX_LINK_LABEL} placeholder='Auditor' autoFocus onChange={event => setLabel(event.target.value)} /></Field>
      <PasswordField value={password} onChange={setPassword} />
      <Notice tone='info'>Also publishes your pending changes. Costs about 0.0005 DASH in Platform credits.</Notice>
      {action.error != null && <Notice tone='bad'>{action.error}</Notice>}
    </Modal>
  )
}

/** Like the ordinary password dialog, but what follows replaces it */
function SecretModal (props: { title: string, text: string, submit: string, master?: boolean, onClose: () => void, onSubmit: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState('')
  const action = useAction()

  return (
    <Modal title={props.title} onClose={props.onClose} onSubmit={() => { void action.run(async () => { await props.onSubmit(password) }) }} footer={
      <><button type='button' className='ghost' onClick={props.onClose}>Cancel</button><button className='primary' disabled={action.busy || password === ''}>{props.submit}</button></>
    }>
      <p className='soft'>{props.text}</p>
      {props.master === true ? <PasswordField value={password} onChange={setPassword} autoFocus /> : <SecretField value={password} onChange={setPassword} autoFocus />}
      {action.error != null && <Notice tone='bad'>{action.error}</Notice>}
    </Modal>
  )
}

function PublicModal (props: { onClose: () => void }) {
  const view = useTreasury()
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')

  return (
    <FormModal danger title='Make the treasury public' submit='Make public' busy='Publishing…' disabled={password === '' || confirmation.trim() !== view.treasury.name} onClose={props.onClose}
      onSubmit={async () => { await call('share.setPublic', { enabled: true, password, confirmation }) }}>
      <ul className='plain'>
        <li><strong>Everyone sees everything:</strong> all projects, addresses, balances, payments, funding sources, notes and categories, past and future. Only your contacts stay private.</li>
        <li><strong>It can not be taken back.</strong> Turning it off closes the link, but copies made before still read the treasury, also new records.</li>
        <li><strong>The public keys of the accounts are published,</strong> so anyone can follow all their addresses, also the next ones.</li>
        <li><strong>Nobody can pay with them.</strong> But if the private key of a single address ever leaks, it gives together with them all coins of that project. This application never shows such keys.</li>
      </ul>
      <Field label={`Type “${view.treasury.name}” to confirm`}><input value={confirmation} autoFocus onChange={event => setConfirmation(event.target.value)} /></Field>
      <PasswordField value={password} onChange={setPassword} />
    </FormModal>
  )
}

/** Too long for a readable card, so only the code and the button */
function LongLinkModal (props: { title: string, url: string, onClose: () => void }) {
  return (
    <Modal title={props.title} onClose={props.onClose}>
      <div className='receive'><Qr large value={props.url} /><div className='row'><Copy value={props.url} label='Copy link' className='primary' /></div></div>
      <Notice tone='warn'>Whoever has this link sees the whole treasury. Send it only to people who may see everything.</Notice>
    </Modal>
  )
}
