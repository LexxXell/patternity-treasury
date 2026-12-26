import { useCallback, useEffect, useState } from 'react'
import { donationOptions, type DonationRecipient } from '../../shared/donation'
import { parseDash } from '../../shared/money'
import type { SendPreview } from '../../shared/types'
import { AddressChunks, Field, Modal, Money, Notice, ProjectGlyph, Result } from './components'
import { call, projectName, readAmount, shortDash, useAction, useTreasury } from './lib'
import { PaymentReview } from './PaymentReview'

export function DonationModal (props: { onClose: () => void }) {
  const view = useTreasury()
  const loading = useAction()
  const action = useAction()
  const { run } = loading
  const [recipients, setRecipients] = useState<DonationRecipient[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  // Kept as it was reviewed: the balances behind the list change once the payment is sent
  const [review, setReview] = useState<{ preview: SendPreview, organization: string } | null>(null)
  const load = useCallback(async () => { await run(async () => { setRecipients(await call('donation.recipients', null)) }) }, [run])

  useEffect(() => { void load() }, [load])

  const sources = donationOptions(recipients ?? [], view.wallets).flatMap(({ recipient, wallet }) => wallet.accounts
    .filter(({ available }) => available > 0n)
    .map(({ projectId, available }) => ({ key: `${wallet.asset.chain}/${wallet.asset.token ?? ''}/${projectId ?? ''}`, recipient, wallet, projectId, available })))
  const first = sources[0]?.key
  // When the chosen wallet has nothing left, the user chooses again
  const source = sources.find(({ key }) => key === selected)
  const value = readAmount(amount)

  useEffect(() => { setSelected(selected => selected ?? first ?? null) }, [first])

  const tooMuch = value != null && source != null && value > source.available

  if (review != null) {
    return <PaymentReview preview={review.preview} note='Support Patternity' recipientName={review.organization} onBack={() => { setReview(null); action.clear() }} onClose={props.onClose} />
  }

  const prepare = async (): Promise<void> => {
    if (source == null) {
      return
    }

    await action.run(async () => {
      const { projectId, recipient: { address, organization } } = source
      setReview({ preview: await call('donation.prepare', { projectId, address, amount: parseDash(amount.replace(',', '.')) }), organization })
    })
  }

  return (
    <Modal title='Support Patternity' kind='wide' onClose={props.onClose} onSubmit={() => { void prepare() }} footer={
      <>
        <button type='button' className='ghost' onClick={props.onClose}>{sources.length > 0 ? 'Cancel' : 'Close'}</button>
        {sources.length > 0 && <button className='primary' disabled={action.busy || source == null || value == null || value === 0n || tooMuch}>{action.busy ? 'Preparing…' : 'Review'}</button>}
      </>
    }>
      {recipients == null && loading.error == null && <p className='muted' role='status'>Reading the donation address from Dash Platform…</p>}
      {loading.error != null && <Notice tone='warn'>{loading.error}. Nothing can be sent.</Notice>}
      {recipients != null && sources.length === 0 && <Notice tone='info'>None of your wallets has coins that Patternity accepts.</Notice>}
      {sources.length > 0 && (
        <>
          <p className='muted'>A donation is voluntary and changes nothing in the application. It is paid once and can not be reversed.</p>
          <fieldset>
            <legend>Pay from</legend>
            <div className='sources'>
              {sources.map(({ key, wallet, projectId, available }) => (
                <label key={key}>
                  <input type='radio' name='source' checked={key === source?.key} onChange={() => setSelected(key)} />
                  <ProjectGlyph id={projectId} size={20} /><span className='grow ellipsis'>{projectName(view, projectId)} <span className='muted'>{wallet.asset.name} wallet</span></span><Money value={available} />
                </label>
              ))}
            </div>
          </fieldset>
          <Field label='Amount' tone={tooMuch ? 'bad' : undefined} hint={tooMuch ? `Only ${shortDash(source.available)} ${source.wallet.asset.symbol} available` : 'The network fee is added and shown in the next step'}>
            <span className='with-unit'><input inputMode='decimal' autoFocus value={amount} placeholder='0.00' aria-invalid={tooMuch} onChange={event => setAmount(event.target.value)} /><span>{sources[0].wallet.asset.symbol}</span></span>
          </Field>
          <dl className='facts'>
            <dt>Recipient</dt><dd>{sources[0].recipient.organization}</dd>
            <dt>Network</dt><dd>{sources[0].recipient.asset.name}, {sources[0].recipient.network}</dd>
            <dt>Address</dt><dd><AddressChunks value={(source ?? sources[0]).recipient.address} /></dd>
          </dl>
        </>
      )}
      <Result action={action} />
    </Modal>
  )
}
