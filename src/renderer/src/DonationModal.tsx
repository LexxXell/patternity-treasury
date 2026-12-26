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
  const [review, setReview] = useState<{ preview: SendPreview, organization: string, projectId: string | null } | null>(null)
  const load = useCallback(async () => { await run(async () => { setRecipients(await call('donation.recipients', null)) }) }, [run])

  useEffect(() => { void load() }, [load])

  const sources = donationOptions(recipients ?? [], view.wallets).flatMap(({ recipient, wallet }) => wallet.accounts
    .filter(({ balance }) => balance > 0n)
    .map(({ projectId, balance }) => ({ key: `${wallet.asset.chain}/${wallet.asset.token ?? ''}/${projectId ?? ''}`, recipient, wallet, projectId, balance })))
  const source = sources.find(({ key }) => key === selected) ?? sources[0]
  const value = readAmount(amount)
  const tooMuch = value != null && source != null && value > source.balance

  if (review != null) {
    return <PaymentReview preview={review.preview} note='Support Patternity' changeTo={projectName(view, review.projectId)} recipientName={review.organization} onBack={() => { setReview(null); action.clear() }} onClose={props.onClose} />
  }

  const prepare = async (): Promise<void> => {
    await action.run(async () => {
      const { projectId, recipient: { address, organization } } = source
      setReview({ preview: await call('donation.prepare', { projectId, address, amount: parseDash(amount.replace(',', '.')) }), organization, projectId })
    })
  }

  return (
    <Modal title='Support Patternity' kind='wide' onClose={props.onClose} onSubmit={() => { void prepare() }} footer={
      <>
        <button type='button' className='ghost' onClick={props.onClose}>{source != null ? 'Cancel' : 'Close'}</button>
        {source != null && <button className='primary' disabled={action.busy || value == null || value === 0n || tooMuch}>{action.busy ? 'Preparing…' : 'Review'}</button>}
      </>
    }>
      {recipients == null && loading.error == null && <p className='muted' role='status'>Reading the donation address from Dash Platform…</p>}
      {loading.error != null && <Notice tone='warn'>{loading.error}. Nothing can be sent.</Notice>}
      {recipients != null && source == null && <Notice tone='info'>None of your wallets has coins that Patternity accepts.</Notice>}
      {source != null && (
        <>
          <p className='muted'>A donation is voluntary and changes nothing in the application. It is paid once and can not be reversed.</p>
          <fieldset>
            <legend>Pay from</legend>
            <div className='sources'>
              {sources.map(({ key, wallet, projectId, balance }) => (
                <label key={key}>
                  <input type='radio' name='source' checked={key === source.key} onChange={() => setSelected(key)} />
                  <ProjectGlyph id={projectId} size={20} /><span className='grow ellipsis'>{projectName(view, projectId)} <span className='muted'>{wallet.asset.name} wallet</span></span><Money value={balance} />
                </label>
              ))}
            </div>
          </fieldset>
          <Field label='Amount' tone={tooMuch ? 'bad' : undefined} hint={tooMuch ? `Only ${shortDash(source.balance)} ${source.wallet.asset.symbol} available` : 'The network fee is added and shown in the next step'}>
            <span className='with-unit'><input inputMode='decimal' autoFocus value={amount} placeholder='0.00' aria-invalid={tooMuch} onChange={event => setAmount(event.target.value)} /><span>{source.wallet.asset.symbol}</span></span>
          </Field>
          <dl className='facts'>
            <dt>Recipient</dt><dd>{source.recipient.organization}</dd>
            <dt>Network</dt><dd>{source.recipient.asset.name}, {source.recipient.network}</dd>
            <dt>Address</dt><dd><AddressChunks value={source.recipient.address} /></dd>
          </dl>
        </>
      )}
      <Result action={action} />
    </Modal>
  )
}
