import { useState } from 'react'
import type { AssetLockView, SendView } from '../../shared/types'
import { Modal, Notice, Result } from './components'
import { type Action, call, formatTime, shortDash, useTreasury } from './lib'

/** Recheck the exact transaction before giving up the local recovery action. */
export function DiscardButton (props: { item: SendView | AssetLockView, action: Action }) {
  const { item, action } = props
  const { asset } = useTreasury()
  const [open, setOpen] = useState(false)
  const payment = 'recipient' in item
  const show = (): void => {
    action.clear()
    setOpen(true)
  }
  const close = (): void => {
    if (!action.busy) {
      setOpen(false)
    }
  }
  const discard = async (): Promise<void> => {
    const done = await action.run(async () => {
      if (payment) {
        await call('send.discard', { id: item.id })

        return 'The local reservation was released. The original payment may still confirm. Do not pay again.'
      }

      await call('platform.discardLock', { id: item.id })

      return 'The local conversion record was discarded. Check the transaction before starting another conversion.'
    })

    if (done) {
      setOpen(false)
    }
  }

  return (
    <>
      <button className={payment ? 'small danger' : 'danger'} disabled={action.busy} onClick={show}>Discard</button>
      {open && (
        <Modal title={payment ? 'Discard this payment?' : 'Discard this conversion?'} onClose={close} footer={
          <>
            <button type='button' className='ghost' disabled={action.busy} onClick={close}>Cancel</button>
            <button type='button' className='danger' disabled={action.busy} onClick={() => { void discard() }}>{action.busy ? 'Checking…' : payment ? 'Discard payment' : 'Discard conversion'}</button>
          </>
        }>
          <Notice tone='warn'>
            {payment
              ? 'Discarding releases the coins on this computer. It cannot cancel a payment on the network. The original payment may still confirm. Paying again could pay the recipient twice.'
              : 'Discarding removes the record you need to continue this conversion. It cannot reverse a transaction on the network. If the conversion later confirms, you may be unable to claim the credits.'}
          </Notice>
          <dl className='facts'>
            <dt>Amount</dt><dd className='money strong'>{shortDash(item.amount)} {asset.symbol}</dd>
            {payment && <><dt>Recipient</dt><dd className='mono wrap'>{item.recipient}</dd></>}
            <dt>Created</dt><dd>{formatTime(item.createdAt)}</dd>
            <dt>Transaction</dt><dd className='mono wrap'>{item.txid}</dd>
          </dl>
          <p className='soft'>{payment
            ? 'To complete the original payment, choose Cancel, then Check and resend. It repeats the same signed transaction.'
            : 'If you are unsure, choose Cancel and check the transaction history before discarding.'}</p>
          <Result action={action} />
        </Modal>
      )}
    </>
  )
}
