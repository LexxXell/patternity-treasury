import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Backdrop } from './Backdrop'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import type { AppState, Network, TreasuryListItem } from '../../shared/types'
import { Badge, Field, FormModal, isNewPassword, Menu, NewPassword, Notice, PasswordField, Result } from './components'
import { Glyph, Icon, type IconName } from './icons'
import { ago, call, useAction } from './lib'

type Mode = 'start' | 'create' | 'restore' | 'backup'
type Restored = (password: string) => Promise<void>

const code = (treasury: TreasuryListItem): string => treasury.id.split('-')[1]
const title = (treasury: TreasuryListItem): string => treasury.label !== '' ? treasury.label : `Treasury ${code(treasury)}`

export function Onboarding (props: { state: AppState, onChange: () => Promise<void>, onRestored: Restored }) {
  const [mode, setMode] = useState<Mode>('start')
  const back = (): void => {
    void call('treasury.cancelCreate', null)
    setMode('start')
  }

  return (
    <div className='scroll'>
      <main className='welcome'>
        <Backdrop strength={.36} />
        <div>
          <div className='brand'><span className='mark' /><div><h1>Patternity Treasury</h1><p className='muted'>Funds and records of an organization, recoverable from one phrase</p></div></div>
          {mode === 'start' && <Start state={props.state} onMode={setMode} onChange={props.onChange} />}
          {mode === 'create' && <Create onBack={back} onChange={props.onChange} />}
          {mode === 'restore' && <Restore onBack={back} onRestored={props.onRestored} />}
          {mode === 'backup' && <RestoreBackup onBack={back} />}
        </div>
      </main>
    </div>
  )
}

/** Covers the panels while the keys are derived. Nothing under it can be clicked or typed in */
function Covered (props: { busy: string | null, children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null)
  const { busy } = props
  const covered = useRef(false)

  useEffect(() => {
    // Still here after the wait, so it failed: the password is typed again
    if (busy == null && covered.current) {
      content.current?.querySelector<HTMLInputElement>('input[type=password]')?.select()
    }

    covered.current = busy != null
  }, [busy])

  return (
    <div className='covered'>
      <div ref={content} className='panels' inert={busy != null}>{props.children}</div>
      {busy != null && <div className='cover' role='status'><Icon name='refresh' size={28} className='spin' /><strong className='ellipsis'>{busy}</strong></div>}
    </div>
  )
}

function Step (props: { title: string, text?: ReactNode, step?: [number, number], children: ReactNode, onSubmit: () => void, footer: ReactNode }) {
  return (
    <div className='framed'>
      <form className='card' onSubmit={event => { event.preventDefault(); props.onSubmit() }}>
        {props.step != null && <div className='progress' role='img' aria-label={`Step ${props.step[0]} of ${props.step[1]}`}>{Array.from({ length: props.step[1] }, (_, index) => <i key={index} className={index < (props.step?.[0] ?? 0) ? 'on' : ''} />)}</div>}
        <div className='stack close'><h2 style={{ fontSize: 18 }}>{props.title}</h2>{props.text != null && <p className='soft'>{props.text}</p>}</div>
        {props.children}
        <div className='row end'>{props.footer}</div>
      </form>
    </div>
  )
}

function Start (props: { state: AppState, onMode: (mode: Mode) => void, onChange: () => Promise<void> }) {
  // The last opened treasury is the first one
  const { treasuries } = props.state
  const [id, setId] = useState(treasuries[0]?.id)
  const [password, setPassword] = useState('')
  const [dialog, setDialog] = useState<{ kind: 'label' | 'remove', treasury: TreasuryListItem } | null>(null)
  const action = useAction()
  const selected = treasuries.find(treasury => treasury.id === id) ?? treasuries[0]
  const choices: Array<[Mode, IconName, string, string]> = [
    ['create', 'plus', 'Create a treasury', 'A new recovery phrase is generated on this computer'],
    ['restore', 'key', 'Restore from a phrase', 'Brings back funds, projects and records'],
    ['backup', 'file', 'Open a wallet backup', 'An encrypted file saved by this application']
  ]

  return (
    <Covered busy={action.busy ? `Opening ${title(selected)}…` : null}>
      {selected != null && (
        <Step title='Open a treasury' onSubmit={() => { void action.run(async () => { await call('treasury.open', { id: selected.id, password }); await props.onChange() }) }} footer={
          <>
            {selected.keyring && <button type='button' disabled={action.busy} onClick={() => { void action.run(async () => { await call('treasury.openWithKeyring', { id: selected.id }); await props.onChange() }) }}>View without password</button>}
            <button className='primary' disabled={action.busy || password === ''}>Open</button>
          </>
        }>
          <div className='wallets' role='radiogroup' aria-label='Treasury'>
            {treasuries.map(treasury => (
              <div key={treasury.id} className={`wallet ${treasury.id === selected.id ? 'active' : ''}`}>
                <button type='button' role='radio' aria-checked={treasury.id === selected.id} onClick={() => { setId(treasury.id); action.clear() }}>
                  <Glyph seed={treasury.id} size={34} />
                  <span className='grow'><span className='strong ellipsis' style={{ display: 'block' }}>{title(treasury)}</span><small className='ellipsis'>{treasury.label !== '' && `${code(treasury)} · `}{treasury.openedAt != null ? `opened ${ago(treasury.openedAt)}` : `added ${ago(treasury.createdAt)}`}</small></span>
                  <Badge tone={treasury.network === 'testnet' ? 'warn' : 'info'}>{treasury.network}</Badge>
                </button>
                <Menu label={`Actions for ${title(treasury)}`}>
                  <button type='button' onClick={() => setDialog({ kind: 'label', treasury })}>Rename…</button>
                  <button type='button' className='danger' onClick={() => setDialog({ kind: 'remove', treasury })}>Remove from this computer…</button>
                </Menu>
              </div>
            ))}
          </div>
          <PasswordField key={selected.id} value={password} onChange={setPassword} autoFocus />
          <Result action={action} />
        </Step>
      )}
      <div className='choices'>
        {choices.map(([mode, icon, name, text]) => <button key={mode} className='choice' onClick={() => props.onMode(mode)}><Icon name={icon} size={20} /><span className='grow'><strong>{name}</strong><span className='muted fine'>{text}</span></span><Icon name='chevron' /></button>)}
      </div>
      {dialog?.kind === 'label' && <LabelModal treasury={dialog.treasury} onChange={props.onChange} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remove' && <RemoveModal treasury={dialog.treasury} onChange={props.onChange} onClose={() => setDialog(null)} />}
    </Covered>
  )
}

export function LabelModal (props: { treasury: TreasuryListItem, onChange: () => Promise<void>, onClose: () => void }) {
  const [label, setLabel] = useState(props.treasury.label)

  return (
    <FormModal title='Name on the sign-in screen' submit='Save' onClose={props.onClose} onSubmit={async () => { await call('treasury.setLabel', { id: props.treasury.id, label }); await props.onChange() }}>
      <Field label='Name' hint={`Leave it empty to show the code ${code(props.treasury)}`}><input value={label} maxLength={60} autoFocus onChange={event => setLabel(event.target.value)} /></Field>
      <Notice tone='info'>This name is stored unencrypted, because it is shown before the password. Anyone with access to this computer can read it.</Notice>
    </FormModal>
  )
}

function RemoveModal (props: { treasury: TreasuryListItem, onChange: () => Promise<void>, onClose: () => void }) {
  const [confirmation, setConfirmation] = useState('')
  const expected = code(props.treasury)

  return (
    <FormModal title={`Remove ${title(props.treasury)}`} submit='Remove from this computer' danger disabled={confirmation.trim().toLowerCase() !== expected} onClose={props.onClose}
      onSubmit={async () => { await call('treasury.remove', { id: props.treasury.id, confirmation }); await props.onChange() }}>
      <Notice tone='warn'>The encrypted phrase and all local records are deleted. The funds stay on the chain, but without the recovery phrase or a wallet backup nobody can reach them again.</Notice>
      <p className='soft'>Changes that were not published to Platform are lost, unless a backup has them.</p>
      <Field label={`Type ${expected} to confirm`}><input className='mono' value={confirmation} autoFocus autoComplete='off' onChange={event => setConfirmation(event.target.value)} /></Field>
    </FormModal>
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

const PASSWORD_TEXT = 'It protects the files on this computer and is asked before every payment. It can not be recovered, but the phrase restores everything.'
const PASSPHRASE_HINT = 'A part of the wallet itself, not a password. Without it the phrase opens a different, empty wallet'

function Create (props: { onBack: () => void, onChange: () => Promise<void> }) {
  const action = useAction()
  const [step, setStep] = useState(1)
  const [size, setSize] = useState<12 | 24>(24)
  const [phrase, setPhrase] = useState<{ words: string[], check: number[] }>({ words: [], check: [] })
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const [network, setNetwork] = useState<Network>('mainnet')
  const [name, setName] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [repeatedPassphrase, setRepeatedPassphrase] = useState('')
  const [password, setPassword] = useState('')
  const [repeated, setRepeated] = useState('')

  const generate = async (): Promise<void> => {
    await action.run(async () => {
      const { mnemonic, check } = await call('treasury.beginCreate', { words: size })
      setPhrase({ words: mnemonic.split(' '), check })
      setStep(2)
    })
  }

  const finish = async (): Promise<void> => {
    await action.run(async () => {
      await call('treasury.finishCreate', { network, name, passphrase, password, answers: phrase.check.map(position => ({ position, word: answers[position] ?? '' })) })
      await props.onChange()
    })
  }

  if (step === 1) {
    return (
      <Step title='Prepare a sheet of paper' step={[1, 4]} text='The next screen shows the recovery phrase. It is the only key to the funds and records, so write it down by hand.' onSubmit={() => { void generate() }}
        footer={<><button type='button' className='ghost' onClick={props.onBack}>Back</button><button className='primary' disabled={action.busy}>Show the phrase</button></>}>
        <Notice tone='warn'>Whoever knows the phrase owns the treasury. Do not photograph it, send it or type it on a website, and make sure nobody sees the screen now.</Notice>
        <Field label='Length'><select value={size} onChange={event => setSize(Number(event.target.value) as 12 | 24)}><option value={24}>24 words, recommended</option><option value={12}>12 words</option></select></Field>
        <Result action={action} />
      </Step>
    )
  }

  if (step === 2) {
    return (
      <Step title='Write down the phrase' step={[2, 4]} text='In this order. It is shown only now, and three of the words are asked next.' onSubmit={() => { setPhrase({ words: [], check: phrase.check }); setStep(3) }}
        footer={<><button type='button' className='ghost' onClick={props.onBack}>Cancel</button><button className='primary'>I wrote it down</button></>}>
        <ol className='phrase'>{phrase.words.map((word, index) => <li key={index} data-position={index + 1}>{word}</li>)}</ol>
      </Step>
    )
  }

  if (step === 3) {
    return (
      <Step title='Check your copy' step={[3, 4]} text='Type these words from the paper.' onSubmit={() => setStep(4)}
        footer={<><button type='button' className='ghost' onClick={props.onBack}>Cancel</button><button className='primary' disabled={phrase.check.some(position => !wordlist.includes((answers[position] ?? '').trim().toLowerCase()))}>Continue</button></>}>
        <div className='grid-3'>{phrase.check.map((position, index) => <Field key={position} label={`Word ${position + 1}`}><input autoComplete='off' spellCheck={false} autoFocus={index === 0} value={answers[position] ?? ''} onChange={event => setAnswers({ ...answers, [position]: event.target.value })} /></Field>)}</div>
      </Step>
    )
  }

  return (
    <Covered busy={action.busy ? 'Creating the treasury…' : null}><Step title='Name it and set a password' step={[4, 4]} text={PASSWORD_TEXT} onSubmit={() => { void finish() }}
      footer={<><button type='button' className='ghost' onClick={() => { action.clear(); setStep(3) }}>Back</button><button className='primary' disabled={action.busy || name.trim() === '' || !isNewPassword(password, repeated) || passphrase !== repeatedPassphrase}>Create treasury</button></>}>
      <div className='grid-2'><Field label='Treasury name'><input value={name} maxLength={100} autoFocus onChange={event => setName(event.target.value)} /></Field><NetworkField value={network} onChange={setNetwork} /></div>
      <NewPassword password={password} repeated={repeated} onPassword={setPassword} onRepeated={setRepeated} />
      <details><summary>Add a BIP39 passphrase</summary><div className='grid-2'><PasswordField label='Passphrase' value={passphrase} onChange={setPassphrase} hint={PASSPHRASE_HINT} /><PasswordField label='Repeat the passphrase' value={repeatedPassphrase} onChange={setRepeatedPassphrase} tone='bad' hint={passphrase !== repeatedPassphrase ? 'The passphrases are different' : undefined} /></div></details>
      <Result action={action} />
    </Step></Covered>
  )
}

const PHRASE_SIZES = [12, 15, 18, 21, 24]

/** Names the position of a wrong word, never the word itself */
function inspectPhrase (text: string): { ready: boolean, hint: string, tone?: 'good' | 'bad' } {
  const words = text.trim().replace(/^-\s*/, '').toLowerCase().split(/\s+/).filter(Boolean)
  // The last word may still be typed
  const finished = /\s$/.test(text) || PHRASE_SIZES.includes(words.length)
  const unknown = words.flatMap((word, index) => wordlist.includes(word) || (!finished && index === words.length - 1) ? [] : [index + 1])

  if (words.length === 0) {
    return { ready: false, hint: '12 or 24 words separated by spaces. The phrase is encrypted at once and never leaves this computer' }
  }

  if (unknown.length > 0) {
    return { ready: false, tone: 'bad', hint: `Not in the BIP39 word list: ${unknown.length === 1 ? 'word' : 'words'} ${unknown.join(', ')}` }
  }

  return PHRASE_SIZES.includes(words.length) ? { ready: true, tone: 'good', hint: `${words.length} words` } : { ready: false, hint: `${words.length} of ${words.length < 12 ? '12 or 24' : '24'} words` }
}

function Restore (props: { onBack: () => void, onRestored: Restored }) {
  const action = useAction()
  const [network, setNetwork] = useState<Network>('mainnet')
  const [mnemonic, setMnemonic] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [password, setPassword] = useState('')
  const [repeated, setRepeated] = useState('')
  // Stays on after a success, until the treasury replaces this screen
  const [restoring, setRestoring] = useState(false)
  const [descriptor, setDescriptor] = useState<string | null>(null)
  const phrase = inspectPhrase(mnemonic)

  const submit = async (): Promise<void> => {
    setRestoring(true)
    const restored = await action.run(async () => {
      await call('treasury.restore', { network, mnemonic, passphrase, password, useDescriptor: descriptor != null })
      setMnemonic('')
    })

    if (restored) {
      await props.onRestored(password)
    } else {
      setRestoring(false)
    }
  }

  return (
    <Covered busy={restoring ? 'Restoring the treasury…' : null}><Step title='Restore from a phrase' onSubmit={() => { void submit() }} footer={<><button type='button' className='ghost' onClick={props.onBack}>Back</button><button className='primary' disabled={action.busy || !phrase.ready || !isNewPassword(password, repeated)}>Restore</button></>}>
      <Field label='Recovery phrase' hint={phrase.hint} tone={phrase.tone}>
        <textarea className='concealed' rows={3} autoComplete='off' spellCheck={false} value={mnemonic} autoFocus onChange={event => setMnemonic(event.target.value)} />
      </Field>
      {mnemonic.trimStart().startsWith('-') && <Notice tone='warn'>The checksum is not verified. A wrong word or order opens a different, empty wallet without an error.</Notice>}
      <NetworkField value={network} onChange={setNetwork} />
      <NewPassword label='New master password' password={password} repeated={repeated} onPassword={setPassword} onRepeated={setRepeated} />
      <details>
        <summary>Passphrase, descriptor and checksum</summary>
        <div className='stack'>
          <PasswordField label='BIP39 passphrase, if you used one' value={passphrase} onChange={setPassphrase} hint={PASSPHRASE_HINT} />
          <div className='spread'>
            <span className='muted fine'>{descriptor ?? 'A recovery descriptor is needed only for a Data Contract this version does not know'}</span>
            <button type='button' onClick={() => { void action.run(async () => { setDescriptor((await call('backup.pickDescriptor', null))?.name ?? descriptor) }) }}>{descriptor != null ? 'Change…' : 'Add file…'}</button>
          </div>
          <p className='muted fine'>Put “-” before the first word to skip the checksum.</p>
        </div>
      </details>
      <Result action={action} />
    </Step></Covered>
  )
}

function RestoreBackup (props: { onBack: () => void }) {
  const action = useAction()
  const [password, setPassword] = useState('')

  return (
    <Step title='Open a wallet backup' text='The file has the encrypted phrase and local records. It opens with the master password that was valid when the backup was made.' onSubmit={() => { void action.run(async () => { await call('backup.restoreWallet', { password }) }) }}
      footer={<><button type='button' className='ghost' onClick={props.onBack}>Back</button><button className='primary' disabled={action.busy || password === ''}>Choose file…</button></>}>
      <PasswordField value={password} onChange={setPassword} autoFocus />
      <Result action={action} />
    </Step>
  )
}
