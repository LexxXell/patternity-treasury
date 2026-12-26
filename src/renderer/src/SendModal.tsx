import { useState } from 'react'
import { formatDash, parseDash } from '../../shared/money'
import type { SendPreview } from '../../shared/types'
import { RecipientField } from './RecipientField'
import { AddressChunks, AddressOwner, Badge, CategoryInput, Copy, Field, LookalikeNotice, Modal, Money, Notice, ProjectGlyph, Result, SecretField, Worth } from './components'
import { call, inUsd, isAddress, knownAddress, projectName, readAmount, RESERVE_NAME, short, shortDash, useAction, useTreasury } from './lib'

export function SendModal (props: { projectId: string | null, recipient?: string, onClose: () => void }) {
  const view = useTreasury()
  const { symbol } = view.asset
  const action = useAction()
  const sources = [...view.projects.map(({ id, name, totals }) => ({ id: id as string | null, name, balance: totals.balance })), { id: null, name: RESERVE_NAME, balance: view.reserve.balance }].filter(source => source.balance > 0n)
  const [projectIds, setProjectIds] = useState<Array<string | null>>([sources.find(({ id }) => id === props.projectId)?.id ?? sources[0]?.id ?? null])
  const [addressIds, setAddressIds] = useState<string[]>([])
  const [recipient, setRecipient] = useState(props.recipient ?? '')
  const [amount, setAmount] = useState('')
  const [combine, setCombine] = useState(false)
  const [note, setNote] = useState('')
  const [category, setCategory] = useState('')
  const [preview, setPreview] = useState<SendPreview | null>(null)
  const [password, setPassword] = useState('')
  const [contactName, setContactName] = useState('')
  const [result, setResult] = useState<string | null>(null)

  const addresses = view.addresses.filter(address => projectIds.includes(address.projectId) && address.balance > 0n)
  const toggle = <T, >(list: T[], item: T): T[] => list.includes(item) ? list.filter(other => other !== item) : [...list, item]
  const available = addressIds.length > 0
    ? addresses.filter(({ id }) => addressIds.includes(id)).reduce((sum, { balance }) => sum + balance, 0n)
    : sources.filter(({ id }) => projectIds.includes(id)).reduce((sum, { balance }) => sum + balance, 0n)
  const value = readAmount(amount)
  const known = knownAddress(view, recipient.trim())
  const inside = known?.kind === 'own' && preview != null && preview.inputs.some(({ project }) => project !== known.name)
  const validRecipient = isAddress(view, recipient.trim())
  const tooMuch = value != null && value > available

  const prepare = async (): Promise<void> => {
    await action.run(async () => {
      setPreview(await call('send.prepare', { source: { projectIds, addressIds }, recipient: recipient.trim(), amount: parseDash(amount.replace(',', '.')), allowMixing: combine, note, category }))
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
    const save = async (): Promise<void> => {
      await action.run(async () => { await call('contact.save', { id: null, name: contactName, address: recipient.trim(), note: '' }) })
    }

    return (
      <Modal title={result === 'sent' ? 'Payment sent' : 'Result not known yet'} onClose={props.onClose} onSubmit={() => { void save() }} footer={<button type='button' className='primary' onClick={props.onClose}>Done</button>}>
        {result === 'sent'
          ? <Notice tone='good'>The network accepted {preview != null && shortDash(preview.amount)} {symbol}. The payment is in the list of transactions.</Notice>
          : <Notice tone='warn'>Do not pay again. The coins stay reserved, and “Check and resend” on the Overview page repeats this very transaction, so the recipient can not be paid twice.</Notice>}
        {result === 'sent' && known == null && (
          <Field label='Save the recipient to your contacts' hint='Links to your treasury never show the name'>
            <span className='with-action'><input value={contactName} maxLength={100} placeholder='Name' onChange={event => setContactName(event.target.value)} /><button disabled={action.busy || contactName.trim() === ''}>Save</button></span>
          </Field>
        )}
        {known?.kind === 'contact' && <AddressOwner known={known} />}
        <Result action={action} />
      </Modal>
    )
  }

  if (preview != null) {
    return (
      <Modal title='Check the payment' kind='wide' onClose={props.onClose} onSubmit={() => { void confirm() }} footer={
        <>
          <button type='button' className='ghost' disabled={action.busy} onClick={() => { setPreview(null); setPassword(''); action.clear() }}>Back</button>
          <button className='primary' disabled={action.busy || password === ''}>{action.busy ? 'Sending…' : `Send ${shortDash(preview.amount)} ${symbol}`}</button>
        </>
      }>
        <div className='pay'>
          <span className='amount'><Money value={preview.amount} /><small>{symbol}</small></span>
          {view.network === 'mainnet' && <Worth value={preview.amount} />}
          {known != null ? <span className='row tight'><span className='muted'>to</span><AddressOwner known={known} /></span> : <span className='muted'>to an address that is not in your contacts</span>}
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
        {preview.mixesProjects && <Notice tone='warn'>This payment combines coins of several projects. The change goes to {projectName(view, projectIds[0])}, and the projects become linked on the public chain.</Notice>}
        {inside && <Notice tone='info'>A transfer inside the treasury. The total stays the same apart from the fee, but the public chain shows that these addresses are connected.</Notice>}
        {preview.changeToSource && <Notice tone='info'>The change of {shortDash(preview.change)} {symbol} goes back to the address that pays, as set in the project. Everyone can see which part of this payment is yours.</Notice>}
        <details>
          <summary>Coins and change</summary>
          <table>
            <thead><tr><th>Address</th><th>Project</th><th className='right'>{symbol}</th></tr></thead>
            <tbody>
              {preview.inputs.map(input => <tr key={`${input.txid}:${input.vout}`}><td className='mono' title={input.address}>{short(input.address)}</td><td>{input.project}</td><td className='right money'>{formatDash(input.amount)}</td></tr>)}
              {preview.changeAddress != null && <tr><td className='mono' title={preview.changeAddress}>{short(preview.changeAddress)}</td><td>{preview.changeToSource ? 'Change, back to the same address' : 'Change, to a new address of yours'}</td><td className='right money'>{formatDash(preview.change)}</td></tr>}
            </tbody>
          </table>
          <p className='row' style={{ marginTop: 12 }}><span className='muted fine'>Unsigned transaction, {preview.unsignedHex.length / 2} bytes</span><Copy value={preview.unsignedHex} label='Copy' /></p>
        </details>
        <SecretField value={password} onChange={setPassword} spend={preview.amount + preview.fee} autoFocus hint='The transaction is signed on this computer' />
        <Result action={action} />
      </Modal>
    )
  }

  return (
    <Modal title={`Send ${symbol}`} kind='wide' onClose={props.onClose} onSubmit={() => { void prepare() }} footer={
      <><button type='button' className='ghost' onClick={props.onClose}>Cancel</button><button className='primary' disabled={action.busy || !validRecipient || value == null || value === 0n || tooMuch || projectIds.length === 0}>{action.busy ? 'Preparing…' : 'Review'}</button></>
    }>
      <RecipientField value={recipient} onChange={setRecipient} valid={validRecipient} payingIds={projectIds} />
      <Field label='Amount' tone={tooMuch ? 'bad' : undefined} hint={tooMuch ? `Only ${shortDash(available)} ${symbol} available` : `${shortDash(available)} ${symbol} available, the network fee is added${view.price != null && value != null && value > 0n ? ` · ≈ ${inUsd(value, view.price)}` : ''}`}>
        <span className='with-unit'><input inputMode='decimal' value={amount} placeholder='0.00' aria-invalid={tooMuch} onChange={event => setAmount(event.target.value)} /><span>{symbol}</span></span>
      </Field>
      <fieldset>
        <legend>Pay from</legend>
        <div className='sources'>
          {sources.map(source => (
            <label key={source.id ?? ''}>
              <input type={combine ? 'checkbox' : 'radio'} name='source' checked={projectIds.includes(source.id)} onChange={() => { setProjectIds(combine ? toggle(projectIds, source.id) : [source.id]); setAddressIds([]) }} />
              <ProjectGlyph id={source.id} size={20} /><span className='grow ellipsis'>{source.name}</span><Money value={source.balance} />
            </label>
          ))}
        </div>
      </fieldset>
      {(sources.length > 1 || addresses.length > 1) && (
        <details>
          <summary>Choose coins {addressIds.length > 0 && <Badge>{addressIds.length}</Badge>}</summary>
          <div className='stack close'>
            {sources.length > 1 && (
              <label className='check'>
                <input type='checkbox' checked={combine} onChange={event => { setCombine(event.target.checked); setProjectIds(projectIds.slice(0, 1)); setAddressIds([]) }} />
                <span>Combine coins of several projects in one transaction<span className='muted fine' style={{ display: 'block' }}>Links these projects on the public chain forever</span></span>
              </label>
            )}
            {addresses.length > 1 && (
              <div className='sources'>
                {addresses.map(address => <label key={address.id}><input type='checkbox' checked={addressIds.includes(address.id)} onChange={() => setAddressIds(toggle(addressIds, address.id))} /><span className='grow ellipsis'>{address.label} <span className='mono muted'>{short(address.address, 6)}</span></span><Money value={address.balance} /></label>)}
              </div>
            )}
          </div>
        </details>
      )}
      <div className='grid-2'>
        <CategoryInput value={category} onChange={setCategory} />
        <Field label='Note'><input value={note} maxLength={2000} placeholder='Only for you, encrypted' onChange={event => setNote(event.target.value)} /></Field>
      </div>
      <Result action={action} />
    </Modal>
  )
}
