import { useState } from 'react'
import type { AppState, Network } from '../../shared/types'
import { Badge, Card, Field, Notice, PasswordField, Result } from './components'
import { call, formatTime, useAction } from './lib'

type Mode = 'start' | 'create' | 'restore' | 'backup'

export function Onboarding (props: { state: AppState }) {
  const [mode, setMode] = useState<Mode>('start')
  const back = (): void => {
    void call('treasury.cancelCreate', null)
    setMode('start')
  }

  return (
    <main className='onboarding'>
      <div className='brand'><span className='mark' /><div><h1>Patternity Treasury</h1><p className='muted'>Treasury of an organization, recoverable from one recovery phrase</p></div></div>
      {mode === 'start' && <Start state={props.state} onMode={setMode} />}
      {mode === 'create' && <Create onBack={back} />}
      {mode === 'restore' && <Restore onBack={back} />}
      {mode === 'backup' && <RestoreBackup onBack={back} />}
    </main>
  )
}

function Start (props: { state: AppState, onMode: (mode: Mode) => void }) {
  const { treasuries } = props.state
  const [id, setId] = useState(treasuries[0]?.id ?? '')
  const [password, setPassword] = useState('')
  const action = useAction()
  const selected = treasuries.find(treasury => treasury.id === id)

  return (
    <>
      {selected != null && (
        <Card title='Open treasury'>
          <form className='stack' onSubmit={event => { event.preventDefault(); void action.run(async () => { await call('treasury.open', { id, password }) }) }}>
            <Field label='Treasury'>
              <select value={id} onChange={event => setId(event.target.value)}>
                {treasuries.map(treasury => <option key={treasury.id} value={treasury.id}>{treasury.network} · {treasury.id.split('-')[1]} · {formatTime(treasury.createdAt)}</option>)}
              </select>
            </Field>
            <PasswordField value={password} onChange={setPassword} autoFocus />
            <Result action={action} />
            <div className='row end'>
              {selected.keyring && <button type='button' disabled={action.busy} onClick={() => { void action.run(async () => { await call('treasury.openWithKeyring', { id }) }) }}>Open watch-only</button>}
              <button className='primary' disabled={action.busy || password === ''}>{action.busy ? 'Opening…' : 'Open'}</button>
            </div>
          </form>
        </Card>
      )}
      <div className='choices'>
        <button onClick={() => props.onMode('create')}><strong>Create new treasury</strong><span className='muted'>Generate a recovery phrase on this computer</span></button>
        <button onClick={() => props.onMode('restore')}><strong>Restore treasury</strong><span className='muted'>From a recovery phrase and an optional passphrase</span></button>
        <button onClick={() => props.onMode('backup')}><strong>Restore wallet backup</strong><span className='muted'>From an encrypted backup file and its password</span></button>
      </div>
    </>
  )
}

function NetworkField (props: { value: Network, onChange: (network: Network) => void }) {
  return (
    <Field label='Network'>
      <select value={props.value} onChange={event => props.onChange(event.target.value as Network)}>
        <option value='mainnet'>Mainnet, real DASH</option>
        <option value='testnet'>Testnet, for trying out</option>
      </select>
    </Field>
  )
}

const PASSWORD_HINT = 'At least 10 characters. Protects the files on this computer. It can not be recovered, but the phrase restores everything'
const PASSPHRASE_HINT = 'BIP39 passphrase, a part of the wallet itself and not a password. Without it the phrase opens a different, empty wallet'

function Create (props: { onBack: () => void }) {
  const action = useAction()
  const [phrase, setPhrase] = useState<{ words: string[], check: number[] } | null>(null)
  const [written, setWritten] = useState(false)
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const [network, setNetwork] = useState<Network>('mainnet')
  const [name, setName] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [repeatedPassphrase, setRepeatedPassphrase] = useState('')
  const [password, setPassword] = useState('')
  const [repeated, setRepeated] = useState('')

  const generate = async (words: 12 | 24): Promise<void> => {
    await action.run(async () => {
      const { mnemonic, check } = await call('treasury.beginCreate', { words })
      setPhrase({ words: mnemonic.split(' '), check })
    })
  }

  if (phrase == null) {
    return (
      <Card title='Create new treasury'>
        <div className='stack'>
          <p>The recovery phrase is the only key to the funds and to the published metadata. Prepare paper and make sure nobody sees the screen.</p>
          <Notice tone='warn'>Never photograph the phrase, send it or type it on a website. Whoever knows it owns the treasury.</Notice>
          <Result action={action} />
          <div className='row end'><button className='ghost' onClick={props.onBack}>Back</button><button onClick={() => { void generate(12) }}>12 words</button><button className='primary' onClick={() => { void generate(24) }}>Generate 24 words</button></div>
        </div>
      </Card>
    )
  }

  if (!written) {
    return (
      <Card title='Write down the recovery phrase'>
        <div className='stack'>
          <ol className='phrase'>{phrase.words.map((word, index) => <li key={index}>{word}</li>)}</ol>
          <Notice tone='info'>The phrase is shown only now. Three words are asked on the next screen.</Notice>
          <div className='row end'><button className='ghost' onClick={props.onBack}>Cancel</button><button className='primary' onClick={() => { setPhrase({ words: [], check: phrase.check }); setWritten(true) }}>I wrote it down</button></div>
        </div>
      </Card>
    )
  }

  const submit = async (): Promise<void> => {
    await action.run(async () => {
      if (password !== repeated) {
        throw new Error('The master passwords are different')
      }

      if (passphrase !== repeatedPassphrase) {
        throw new Error('The passphrases are different')
      }

      await call('treasury.finishCreate', { network, name, passphrase, password, answers: phrase.check.map(position => ({ position, word: answers[position] ?? '' })) })
    })
  }

  return (
    <Card title='Check the phrase and protect the wallet'>
      <form className='stack' onSubmit={event => { event.preventDefault(); void submit() }}>
        <div className='grid-3'>{phrase.check.map(position => <Field key={position} label={`Word ${position + 1}`}><input autoComplete='off' value={answers[position] ?? ''} onChange={event => setAnswers({ ...answers, [position]: event.target.value })} /></Field>)}</div>
        <div className='grid-2'><Field label='Treasury name'><input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></Field><NetworkField value={network} onChange={setNetwork} /></div>
        <div className='grid-2'><PasswordField label='Master password' value={password} onChange={setPassword} hint={PASSWORD_HINT} /><PasswordField label='Repeat the master password' value={repeated} onChange={setRepeated} /></div>
        <details><summary>Additional BIP39 passphrase (optional)</summary><div className='grid-2'><PasswordField label='Passphrase' value={passphrase} onChange={setPassphrase} hint={PASSPHRASE_HINT} /><PasswordField label='Repeat the passphrase' value={repeatedPassphrase} onChange={setRepeatedPassphrase} /></div></details>
        <Result action={action} />
        <div className='row end'><button type='button' className='ghost' onClick={props.onBack}>Cancel</button><button className='primary' disabled={action.busy}>{action.busy ? 'Creating…' : 'Create treasury'}</button></div>
      </form>
    </Card>
  )
}

function Restore (props: { onBack: () => void }) {
  const action = useAction()
  const [network, setNetwork] = useState<Network>('mainnet')
  const [mnemonic, setMnemonic] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [password, setPassword] = useState('')
  const [repeated, setRepeated] = useState('')
  const [descriptor, setDescriptor] = useState<string | null>(null)

  const submit = async (): Promise<void> => {
    await action.run(async () => {
      if (password !== repeated) {
        throw new Error('The master passwords are different')
      }

      await call('treasury.restore', { network, mnemonic, passphrase, password, useDescriptor: descriptor != null })
      setMnemonic('')
    })
  }

  return (
    <Card title='Restore treasury'>
      <form className='stack' onSubmit={event => { event.preventDefault(); void submit() }}>
        <Field label='Recovery phrase' hint='12 or 24 words. It is encrypted at once and never leaves this computer. Put “-” before the first word to skip the checksum'>
          <textarea className='concealed' rows={3} autoComplete='off' spellCheck={false} value={mnemonic} autoFocus onChange={event => setMnemonic(event.target.value)} />
        </Field>
        {mnemonic.trimStart().startsWith('-') && <Notice tone='warn'>The checksum is not verified. A wrong word or order opens a different, empty wallet without an error.</Notice>}
        <PasswordField label='BIP39 passphrase (if you used one)' value={passphrase} onChange={setPassphrase} hint={PASSPHRASE_HINT} />
        <NetworkField value={network} onChange={setNetwork} />
        <div className='grid-2'><PasswordField label='New master password' value={password} onChange={setPassword} hint={PASSWORD_HINT} /><PasswordField label='Repeat the master password' value={repeated} onChange={setRepeated} /></div>
        <div className='row'>
          <button type='button' onClick={() => { void action.run(async () => { setDescriptor((await call('backup.pickDescriptor', null))?.name ?? descriptor) }) }}>Add recovery descriptor…</button>
          {descriptor != null ? <Badge tone='good'>{descriptor}</Badge> : <span className='muted'>Optional, needed only for a Data Contract this version does not know</span>}
        </div>
        <Result action={action} />
        <div className='row end'><button type='button' className='ghost' onClick={props.onBack}>Back</button><button className='primary' disabled={action.busy || mnemonic === ''}>{action.busy ? 'Restoring…' : 'Restore'}</button></div>
      </form>
    </Card>
  )
}

function RestoreBackup (props: { onBack: () => void }) {
  const action = useAction()
  const [password, setPassword] = useState('')

  return (
    <Card title='Restore wallet backup'>
      <form className='stack' onSubmit={event => { event.preventDefault(); void action.run(async () => { await call('backup.restoreWallet', { password }) }) }}>
        <p>The backup contains the encrypted recovery phrase and local data. It opens with the master password that was valid when it was made.</p>
        <PasswordField value={password} onChange={setPassword} autoFocus />
        <Result action={action} />
        <div className='row end'><button type='button' className='ghost' onClick={props.onBack}>Back</button><button className='primary' disabled={action.busy || password === ''}>Choose file…</button></div>
      </form>
    </Card>
  )
}
