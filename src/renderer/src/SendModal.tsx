import { useState } from 'react'
import { CATEGORIES } from '../../shared/constants'
import { formatDash, parseDash } from '../../shared/money'
import type { SendPreview } from '../../shared/types'
import { Badge, Copy, Field, Modal, Money, Notice, PasswordField, Result } from './components'
import { call, projectName, RESERVE_NAME, useAction, useTreasury } from './lib'

export function SendModal (props: { projectId: string | null, onClose: () => void }) {
  const view = useTreasury()
  const action = useAction()
  const [projectIds, setProjectIds] = useState<Array<string | null>>([props.projectId])
  const [addressIds, setAddressIds] = useState<string[]>([])
  const [recipient, setRecipient] = useState('')
  const [amount, setAmount] = useState('')
  const [allowMixing, setAllowMixing] = useState(false)
  const [note, setNote] = useState('')
  const [category, setCategory] = useState('')
  const [preview, setPreview] = useState<SendPreview | null>(null)
  const [password, setPassword] = useState('')
  const [result, setResult] = useState<string | null>(null)

  const sources = [{ id: null as string | null, name: RESERVE_NAME, balance: view.reserve.balance }, ...view.projects.map(({ id, name, totals }) => ({ id: id as string | null, name, balance: totals.balance }))]
  const addresses = view.addresses.filter(address => projectIds.includes(address.projectId) && address.balance > 0n)
  const toggle = <T, >(list: T[], item: T): T[] => list.includes(item) ? list.filter(other => other !== item) : [...list, item]

  const prepare = async (): Promise<void> => {
    await action.run(async () => {
      setPreview(await call('send.prepare', { source: { projectIds, addressIds }, recipient, amount: parseDash(amount), allowMixing, note, category }))
    })
  }

  const confirm = async (): Promise<void> => {
    await action.run(async () => {
      setResult(await call('send.confirm', { id: preview?.id ?? '', password }))
      setPassword('')
      void call('core.refresh', null).catch(() => {})
    })
  }

  if (result != null) {
    return (
      <Modal title='Payment' onClose={props.onClose}>
        {result === 'sent'
          ? <Notice tone='good'>The network accepted the payment.</Notice>
          : <Notice tone='warn'>The result is not known yet. The coins stay reserved. Do not pay again: use “Check and resend” on the Overview page, it repeats this very transaction.</Notice>}
        <div className='row end'><button className='primary' onClick={props.onClose}>Close</button></div>
      </Modal>
    )
  }

  if (preview != null) {
    return (
      <Modal title='Check the payment' onClose={props.onClose} wide>
        <form className='stack' onSubmit={event => { event.preventDefault(); void confirm() }}>
          {view.network === 'mainnet' ? <Notice tone='warn'>Mainnet: this payment moves real DASH and can not be reversed.</Notice> : <Notice tone='info'>Testnet payment.</Notice>}
          <dl>
            <dt>Recipient</dt><dd className='mono wrap'>{preview.recipient}</dd>
            <dt>Amount</dt><dd><Money value={preview.amount} /> DASH</dd>
            <dt>Network fee</dt><dd>{formatDash(preview.fee)} DASH</dd>
            <dt>Total</dt><dd><strong>{formatDash(preview.amount + preview.fee)} DASH</strong></dd>
            <dt>Change</dt><dd>{formatDash(preview.change)} DASH{preview.changeAddress != null && <div className='mono muted'>{preview.changeAddress}</div>}</dd>
          </dl>
          <table>
            <thead><tr><th>Coins to spend</th><th>From</th><th className='right'>DASH</th></tr></thead>
            <tbody>{preview.inputs.map(input => <tr key={`${input.txid}:${input.vout}`}><td className='mono'>{input.address}</td><td>{input.project}</td><td className='right'>{formatDash(input.amount)}</td></tr>)}</tbody>
          </table>
          {preview.mixesProjects && <Notice tone='warn'>This payment combines coins of several projects. The change goes to {projectName(view, projectIds[0])}, and the projects become linked on the public chain.</Notice>}
          <details><summary>Unsigned transaction</summary><p className='mono wrap'>{preview.unsignedHex}</p><Copy value={preview.unsignedHex} /></details>
          <PasswordField value={password} onChange={setPassword} autoFocus hint='The transaction is signed on this computer' />
          <Result action={action} />
          <div className='row end'>
            <button type='button' className='ghost' disabled={action.busy} onClick={() => { setPreview(null); action.clear() }}>Back</button>
            <button className='primary' disabled={action.busy || password === ''}>{action.busy ? 'Sending…' : 'Sign and send'}</button>
          </div>
        </form>
      </Modal>
    )
  }

  return (
    <Modal title='Send DASH' onClose={props.onClose} wide>
      <form className='stack' onSubmit={event => { event.preventDefault(); void prepare() }}>
        <fieldset>
          <legend className='label'>Pay from</legend>
          {sources.filter(source => source.balance > 0n || projectIds.includes(source.id)).map(source => (
            <label key={source.id ?? ''} className='check'>
              <input type='checkbox' checked={projectIds.includes(source.id)} onChange={() => { setProjectIds(toggle(projectIds, source.id)); setAddressIds([]) }} />
              {source.name} <span className='muted'>{formatDash(source.balance)} DASH</span>
            </label>
          ))}
        </fieldset>
        {addresses.length > 1 && (
          <details>
            <summary>Only from selected addresses {addressIds.length > 0 && <Badge>{addressIds.length}</Badge>}</summary>
            {addresses.map(address => (
              <label key={address.id} className='check'>
                <input type='checkbox' checked={addressIds.includes(address.id)} onChange={() => setAddressIds(toggle(addressIds, address.id))} />
                {address.label} <span className='mono muted'>{address.address}</span> {formatDash(address.balance)}
              </label>
            ))}
          </details>
        )}
        {projectIds.length > 1 && (
          <label className='check'>
            <input type='checkbox' checked={allowMixing} onChange={event => setAllowMixing(event.target.checked)} />
            Allow combining coins of several projects in one transaction
          </label>
        )}
        <Field label='Recipient address'><input className='mono' value={recipient} autoFocus onChange={event => setRecipient(event.target.value)} /></Field>
        <Field label='Amount, DASH'><input inputMode='decimal' value={amount} placeholder='0.00' onChange={event => setAmount(event.target.value)} /></Field>
        <div className='grid-2'>
          <Field label='Category'><input list='send-categories' value={category} maxLength={100} onChange={event => setCategory(event.target.value)} /><datalist id='send-categories'>{CATEGORIES.map(item => <option key={item} value={item} />)}</datalist></Field>
          <Field label='Note'><input value={note} maxLength={2000} onChange={event => setNote(event.target.value)} /></Field>
        </div>
        <Result action={action} />
        <div className='row end'><button type='button' className='ghost' onClick={props.onClose}>Cancel</button><button className='primary' disabled={action.busy}>Review</button></div>
      </form>
    </Modal>
  )
}
