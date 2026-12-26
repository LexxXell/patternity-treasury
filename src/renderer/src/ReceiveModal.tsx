import { useState } from 'react'
import { AddressChunks, Copy, Empty, Field, Modal, Notice, ProjectSelect, Qr } from './components'
import { short, useTreasury } from './lib'
import { AddressModal } from './pages/Addresses'

/** The money goes to a project first, the address follows from it */
export function ReceiveModal (props: { projectId: string | null, onClose: () => void }) {
  const view = useTreasury()
  const { symbol } = view.asset
  const [projectId, setProjectId] = useState(props.projectId)
  const [addressId, setAddressId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const addresses = view.addresses.filter(address => address.projectId === projectId && address.branch === 0 && !address.archived)
  const address = addresses.find(({ id }) => id === addressId) ?? addresses[0]

  if (creating) {
    return <AddressModal projectId={projectId} onClose={() => setCreating(false)} onCreated={setAddressId} />
  }

  return (
    <Modal title={`Receive ${symbol}`} onClose={props.onClose}>
      <ProjectSelect label='Receive to' value={projectId} onChange={value => { setProjectId(value); setAddressId(null) }} />
      {address == null
        ? <Empty title='No address yet' action={<button type='button' className='primary' onClick={() => setCreating(true)}>Create address</button>}>Coins sent to an address of this project stay apart from the others.</Empty>
        : (
          <>
            {addresses.length > 1 && <Field label='Address'><select value={address.id} onChange={event => setAddressId(event.target.value)}>{addresses.map(item => <option key={item.id} value={item.id}>{item.label} · {short(item.address, 6)}</option>)}</select></Field>}
            <div className='receive'>
              <Qr value={address.address} />
              <AddressChunks value={address.address} />
              <div className='row'><Copy value={address.address} label='Copy address' className='primary' /><button type='button' onClick={() => setCreating(true)}>New address</button></div>
            </div>
            {view.network === 'testnet' && <Notice tone='info'>A testnet address. Real {symbol} sent here would be lost.</Notice>}
          </>
          )}
    </Modal>
  )
}
