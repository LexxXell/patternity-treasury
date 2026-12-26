import { useState } from 'react'
import { formatDash } from '../../shared/money'
import type { SendPreview, SendResult } from '../../shared/types'
import { AddressChunks, AddressOwner, Copy, Field, LookalikeNotice, Modal, Money, Notice, Result, SecretField, Worth } from './components'
import { call, knownAddress, short, shortDash, useAction, useTreasury } from './lib'

/** The last step of every payment: what will be signed, the password or the PIN, and the result */
export function PaymentReview (props: { preview: SendPreview, note: string, recipientName?: string, onBack: () => void, onClose: () => void }) {
  const { preview, note } = props
  const view = useTreasury()
  const { symbol } = view.asset
  const action = useAction()
  const [password, setPassword] = useState('')
  const [contactName, setContactName] = useState('')
  const [result, setResult] = useState<SendResult | null>(null)
  const known = knownAddress(view, preview.recipient)
  const inside = known?.kind === 'own' && preview.inputs.some(({ project }) => project !== known.name)

  const confirm = async (): Promise<void> => {
    await action.run(async () => {
      setResult(await call('send.confirm', { id: preview.id, password }))
      setPassword('')
      void call('core.refresh', null).catch(() => {})
    })
  }

  if (result === 'unsaved') {
    const txid = view.sends.find(({ id }) => id === preview.id)?.txid

    return (
      <Modal title='The payment may have been sent' onClose={props.onClose} footer={<button type='button' className='primary' onClick={props.onClose}>Done</button>}>
        <Notice tone='bad'>Do not pay again. The payment was given to the network, but the result could not be written to the disk. Free some space or check the disk, then refresh: the list of transactions shows whether it arrived.</Notice>
        <dl className='facts'>
          <dt>Amount</dt><dd className='money strong'>{formatDash(preview.amount)} {symbol}</dd>
          <dt>Recipient</dt><dd className='mono wrap'>{preview.recipient}</dd>
          {txid != null && <><dt>Transaction</dt><dd className='row tight'><span className='mono' title={txid}>{short(txid)}</span><Copy value={txid} /></dd></>}
        </dl>
      </Modal>
    )
  }

  if (result != null) {
    const save = async (): Promise<void> => {
      await action.run(async () => { await call('contact.save', { id: null, name: contactName, address: preview.recipient, note: '' }) })
    }

    return (
      <Modal title={result === 'sent' ? 'Payment sent' : 'Result not known yet'} onClose={props.onClose} onSubmit={() => { void save() }} footer={<button type='button' className='primary' onClick={props.onClose}>Done</button>}>
        {result === 'sent'
          ? <Notice tone='good'>The network accepted {shortDash(preview.amount)} {symbol}. The payment is in the list of transactions.</Notice>
          : <Notice tone='warn'>Do not pay again. The coins stay reserved, and “Check and resend” on the Overview page repeats this very transaction, so the recipient can not be paid twice.</Notice>}
        {result === 'sent' && known == null && props.recipientName == null && (
          <Field label='Save the recipient to your contacts' hint='Links to your treasury never show the name'>
            <span className='with-action'><input value={contactName} maxLength={100} placeholder='Name' onChange={event => setContactName(event.target.value)} /><button disabled={action.busy || contactName.trim() === ''}>Save</button></span>
          </Field>
        )}
        {known?.kind === 'contact' && <AddressOwner known={known} />}
        <Result action={action} />
      </Modal>
    )
  }

  return (
    <Modal title='Check the payment' kind='wide' onClose={props.onClose} onSubmit={() => { void confirm() }} footer={
      <>
        <button type='button' className='ghost' disabled={action.busy} onClick={props.onBack}>Back</button>
        <button className='primary' disabled={action.busy || password === ''}>{action.busy ? 'Sending…' : `Send ${shortDash(preview.amount)} ${symbol}`}</button>
      </>
    }>
      <div className='pay'>
        <span className='amount'><Money value={preview.amount} /><small>{symbol}</small></span>
        {view.network === 'mainnet' && <Worth value={preview.amount} />}
        {props.recipientName != null ? <span>to <strong>{props.recipientName}</strong></span> : known != null ? <span className='row tight'><span className='muted'>to</span><AddressOwner known={known} /></span> : <span className='muted'>to an address that is not in your contacts</span>}
        <AddressChunks value={preview.recipient} />
      </div>
      <LookalikeNotice address={preview.recipient} />
      {view.network === 'mainnet' && <Notice tone='warn'>This payment moves real {symbol} and can not be reversed. Compare the whole address with the source you got it from.</Notice>}
      <dl className='facts'>
        <dt>From</dt><dd>{[...new Set(preview.inputs.map(({ project }) => project))].join(', ')}</dd>
        <dt>Network fee</dt><dd className='money'>{formatDash(preview.fee)} {symbol}</dd>
        <dt>Total</dt><dd className='money strong'>{formatDash(preview.amount + preview.fee)} {symbol}</dd>
        {note !== '' && <><dt>Note</dt><dd className='wrap'>{note}</dd></>}
      </dl>
      {preview.mixesProjects && <Notice tone='warn'>This payment combines coins of several projects. {preview.changeProject != null ? `The change goes to ${preview.changeProject}, and` : 'There is no change, and'} the projects become linked on the public chain.</Notice>}
      {inside && <Notice tone='info'>A transfer inside the treasury. The total stays the same apart from the fee, but the public chain shows that these addresses are connected.</Notice>}
      {preview.changeToSource && <Notice tone='info'>The change of {shortDash(preview.change)} {symbol} goes back to the address that pays, as set in the project. Everyone can see which part of this payment is yours.</Notice>}
      <details>
        <summary>Coins and change</summary>
        <table>
          <thead><tr><th>Address</th><th>Project</th><th className='right'>{symbol}</th></tr></thead>
          <tbody>
            {preview.inputs.map(input => <tr key={`${input.txid}:${input.vout}`}><td className='mono' title={input.address}>{short(input.address)}</td><td>{input.project}</td><td className='right money'>{formatDash(input.amount)}</td></tr>)}
            {preview.changeAddress != null && <tr><td className='mono' title={preview.changeAddress}>{short(preview.changeAddress)}</td><td>{preview.changeProject}, {preview.changeToSource ? 'change to the same address' : 'change to a new address'}</td><td className='right money'>{formatDash(preview.change)}</td></tr>}
          </tbody>
        </table>
        <p className='row' style={{ marginTop: 12 }}><span className='muted fine'>Unsigned transaction, {preview.unsignedHex.length / 2} bytes</span><Copy value={preview.unsignedHex} label='Copy' /></p>
      </details>
      <SecretField value={password} onChange={setPassword} spend={preview.amount + preview.fee} autoFocus hint='The transaction is signed on this computer' />
      <Result action={action} />
    </Modal>
  )
}
