import { useCallback, useEffect, useState } from 'react'
import type { AppState } from '../../shared/types'
import { Badge, Notice, PasswordModal } from './components'
import { ago, call, TreasuryState, useAction } from './lib'
import { Onboarding } from './Onboarding'
import { RecoveryPanel } from './RecoveryPanel'
import { SendModal } from './SendModal'
import { Addresses } from './pages/Addresses'
import { Overview } from './pages/Overview'
import { Platform } from './pages/Platform'
import { ProjectPage } from './pages/ProjectPage'
import { Projects } from './pages/Projects'
import { Settings } from './pages/Settings'
import { Transactions } from './pages/Transactions'

const REFRESH_MS = 120_000
const PAGES = ['Overview', 'Projects', 'Addresses', 'Transactions', 'Platform', 'Settings'] as const
type Page = typeof PAGES[number]

export function App () {
  const [state, setState] = useState<AppState | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [page, setPage] = useState<Page>('Overview')
  const [projectId, setProjectId] = useState<string | null>(null)
  const [sendFrom, setSendFrom] = useState<string | null | undefined>(undefined)
  const [unlocking, setUnlocking] = useState(false)
  const refresh = useAction()
  const { run } = refresh

  const reload = useCallback(async () => {
    try {
      setState(await call('state.get', null))
      setFailure(null)
    } catch (error) {
      setFailure((error as Error).message)
    }
  }, [])

  useEffect(() => {
    void reload()

    return window.treasury.onChange(() => { void reload() })
  }, [reload])

  const openId = state?.open != null ? `${state.open.network}-${state.open.fingerprint}` : null
  const sync = useCallback(async () => {
    await run(async () => { await call('core.refresh', null) })
    await reload()
  }, [run, reload])

  useEffect(() => {
    setPage('Overview')
    setProjectId(null)
    setSendFrom(undefined)

    if (openId == null) {
      return
    }

    void sync()
    const timer = setInterval(() => { void sync() }, REFRESH_MS)

    return () => clearInterval(timer)
  }, [openId, sync])

  // Opening, locking and settings change the state without a stored change
  useEffect(() => {
    const { invoke } = window.treasury
    const timer = setInterval(() => { void invoke('state.get', null).then(reply => { if (reply.ok) { setState(reply.value) } }) }, 3_000)

    return () => clearInterval(timer)
  }, [])

  if (failure != null) {
    return <main className='onboarding'><Notice tone='bad'>{failure}</Notice></main>
  }

  if (state == null) {
    return null
  }

  if (state.open == null) {
    return <Onboarding state={state} />
  }

  const view = state.open
  const conflicts = view.platform.pending.filter(item => item.conflict != null).length
  const go = (next: Page): void => {
    setPage(next)
    setProjectId(null)
  }

  return (
    <TreasuryState.Provider value={view}>
      <div className='shell'>
        <nav>
          <div className='brand small-brand'><span className='mark' /><strong>{view.treasury.name}</strong></div>
          <Badge tone={view.network === 'mainnet' ? 'info' : 'warn'}>{view.network}</Badge>
          <div className='menu'>
            {PAGES.map(item => (
              <button key={item} className={item === page ? 'active' : ''} aria-current={item === page ? 'page' : undefined} onClick={() => go(item)}>
                {item}{item === 'Platform' && view.platform.pending.length > 0 && <Badge tone={conflicts > 0 ? 'bad' : 'warn'}>{view.platform.pending.length}</Badge>}
              </button>
            ))}
          </div>
          <div className='nav-foot'>
            <span className={view.platformUnlocked ? 'lock open' : 'lock'}>{view.platformUnlocked ? 'Platform signing unlocked' : 'Watch-only'}</span>
            {view.platformUnlocked
              ? <button onClick={() => { void call('treasury.lock', null).then(reload) }}>Lock</button>
              : <button onClick={() => setUnlocking(true)}>Unlock</button>}
            <button className='ghost' onClick={() => { void call('treasury.close', null).then(reload) }}>Close treasury</button>
          </div>
        </nav>
        <main>
          <header className='topbar'>
            <h1>{page}</h1>
            <div className='row'>
              <span className='muted'>{refresh.busy ? 'Loading balances…' : `Balances: ${ago(view.core.lastSync)}`}</span>
              <button disabled={refresh.busy} onClick={() => { void sync() }}>Refresh</button>
              <button className='primary' disabled={!view.recovery.complete || view.core.lastSync == null} onClick={() => setSendFrom(projectId)}>Send</button>
            </div>
          </header>
          {(refresh.error ?? view.core.lastError) != null && <Notice tone='bad'>Balances could not be updated: {refresh.error ?? view.core.lastError}. Showing the state of {ago(view.core.lastSync)}.</Notice>}
          {view.core.warning != null && <Notice tone='warn'>{view.core.warning}</Notice>}
          {!view.recovery.complete && <RecoveryPanel />}
          {page === 'Overview' && <Overview onProject={id => { setPage('Projects'); setProjectId(id) }} />}
          {page === 'Projects' && (projectId == null ? <Projects onOpen={setProjectId} /> : <ProjectPage key={projectId} id={projectId} onBack={() => setProjectId(null)} onSend={() => setSendFrom(projectId)} />)}
          {page === 'Addresses' && <Addresses />}
          {page === 'Transactions' && <Transactions />}
          {page === 'Platform' && <Platform onUnlock={() => setUnlocking(true)} />}
          {page === 'Settings' && <Settings onChange={reload} />}
        </main>
      </div>
      {sendFrom !== undefined && <SendModal projectId={sendFrom} onClose={() => setSendFrom(undefined)} />}
      {unlocking && (
        <PasswordModal title='Unlock Platform signing' submit='Unlock' text='Loads the key that signs metadata. Payments always ask for the password again.'
          onClose={() => setUnlocking(false)} onSubmit={async password => { await call('platform.unlock', { password }) }} />
      )}
    </TreasuryState.Provider>
  )
}
