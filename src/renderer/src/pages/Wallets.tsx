import { useState } from 'react'
import type { WalletView } from '../../../shared/types'
import { Availability, Card, Money, OpenRow, ProjectGlyph, Tabs, Worth } from '../components'
import { plural, projectName, useTreasury } from '../lib'
import { Addresses } from './Addresses'
import { Contacts } from './Contacts'

type Tab = 'accounts' | 'addresses' | 'contacts'

export function Wallets (props: { canSend: boolean, onSend: (address: string) => void, onProject: (id: string | null) => void }) {
  const view = useTreasury()
  const [tab, setTab] = useState<Tab>('accounts')

  return (
    <>
      {/* Contacts have a key of their own that no link holds */}
      <Tabs<Tab> value={tab} onChange={setTab} items={[
        { id: 'accounts', label: 'Accounts' },
        { id: 'addresses', label: 'Addresses', count: view.addresses.filter(address => address.branch === 0 && !address.archived).length },
        ...(view.readOnly ? [] : [{ id: 'contacts' as const, label: 'Contacts', count: view.contacts.length }])
      ]} />
      {tab === 'accounts' && view.wallets.map(wallet => <Wallet key={wallet.asset.chain} wallet={wallet} onProject={props.onProject} />)}
      {tab === 'addresses' && <Addresses />}
      {tab === 'contacts' && <Contacts canSend={props.canSend} onSend={props.onSend} />}
    </>
  )
}

function Wallet (props: { wallet: WalletView, onProject: (id: string | null) => void }) {
  const view = useTreasury()
  const { asset, balance, accounts } = props.wallet

  return (
    <Card className='flush' title={`${asset.name} wallet`} actions={<span className='muted'>{view.network === 'mainnet' ? 'Mainnet' : 'Testnet'} · {plural(accounts.length, 'account')}</span>}>
      <div><div className='amount'><Money value={balance} /><small>{asset.symbol}</small></div><Worth value={balance} /></div>
      <Availability />
      <table className='addresses accounts'>
        <thead><tr><th>Account</th><th className='place'>Derivation path</th><th className='right'>Balance, {asset.symbol}</th></tr></thead>
        <tbody>
          {accounts.map(account => (
            <OpenRow key={account.projectId ?? ''} onOpen={() => props.onProject(account.projectId)}>
              <td><span className='row nowrap'><ProjectGlyph id={account.projectId} /><span><strong>{projectName(view, account.projectId)}</strong><small>{plural(account.addressCount, 'address', 'addresses')}</small></span></span></td>
              <td className='mono soft place'>{account.path}</td>
              <td className='right'><Money value={account.balance} pad /></td>
            </OpenRow>
          ))}
        </tbody>
      </table>
      <p className='muted fine'>One recovery phrase holds every account. Each project has its own, so its coins never mix with the others by themselves.</p>
    </Card>
  )
}
