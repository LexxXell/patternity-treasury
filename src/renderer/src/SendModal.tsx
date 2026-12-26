import { useState } from 'react'
import { parseDash } from '../../shared/money'
import type { SendPreview } from '../../shared/types'
import { PaymentReview } from './PaymentReview'
import { RecipientField } from './RecipientField'
import { Badge, CategoryInput, Field, Modal, Money, ProjectGlyph, Result } from './components'
import { call, inUsd, isAddress, projectName, readAmount, RESERVE_NAME, short, shortDash, useAction, useTreasury } from './lib'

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

  const addresses = view.addresses.filter(address => projectIds.includes(address.projectId) && address.balance > 0n)
  const toggle = <T, >(list: T[], item: T): T[] => list.includes(item) ? list.filter(other => other !== item) : [...list, item]
  const available = addressIds.length > 0
    ? addresses.filter(({ id }) => addressIds.includes(id)).reduce((sum, { balance }) => sum + balance, 0n)
    : sources.filter(({ id }) => projectIds.includes(id)).reduce((sum, { balance }) => sum + balance, 0n)
  const value = readAmount(amount)
  const validRecipient = isAddress(view, recipient.trim())
  const tooMuch = value != null && value > available

  const prepare = async (): Promise<void> => {
    await action.run(async () => {
      setPreview(await call('send.prepare', { source: { projectIds, addressIds }, recipient: recipient.trim(), amount: parseDash(amount.replace(',', '.')), allowMixing: combine, note, category }))
    })
  }

  if (preview != null) {
    return <PaymentReview preview={preview} note={note} changeTo={projectName(view, projectIds[0])} onBack={() => { setPreview(null); action.clear() }} onClose={props.onClose} />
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
