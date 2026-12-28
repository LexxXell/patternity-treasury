import { useCallback, useEffect, useState } from 'react'
import type { AppState } from '../../shared/types'
import { Money, Notice, ProjectGlyph } from './components'
import { Icon, type IconName } from './icons'
import { ago, call, plural, projectName, RESERVE_NAME, TreasuryState, useAction, useTreasury } from './lib'
import { Onboarding } from './Onboarding'
import { ReceiveModal } from './ReceiveModal'
import { RecoveryPanel } from './RecoveryPanel'
import { SendModal } from './SendModal'
import { Funding } from './pages/Funding'
import { Overview } from './pages/Overview'
import { ProjectPage } from './pages/ProjectPage'
import { ProjectModal, Projects } from './pages/Projects'
import { Reports } from './pages/Reports'
import { Settings, type SettingsTab } from './pages/Settings'
import { Transactions } from './pages/Transactions'
import { Wallets } from './pages/Wallets'

const REFRESH_MS = 120_000
/** Until the data source shows a payment that was just sent */
const SETTLING_MS = 10_000
const PAGES: Array<[Page, IconName]> = [['Overview', 'overview'], ['Projects', 'projects'], ['Wallets', 'wallets'], ['Transactions', 'transactions'], ['Funding Sources', 'funding'], ['Reports', 'reports'], ['Settings', 'settings']]
export type Page = 'Overview' | 'Projects' | 'Wallets' | 'Transactions' | 'Funding Sources' | 'Reports' | 'Settings'
/** A project, null for the reserve, undefined when no project is open */
type ProjectId = string | null | undefined

export function App () {
  const [state, setState] = useState<AppState | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [page, setPage] = useState<Page>('Overview')
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('organization')
  const [projectId, setProjectId] = useState<ProjectId>(undefined)
  /** When the user asked to see what needs attention, 0 when they came on their own */
  const [pointedAt, setPointedAt] = useState(0)
  const [dialog, setDialog] = useState<'send' | 'receive' | 'project' | null>(null)
  const [recipient, setRecipient] = useState('')
  const [searching, setSearching] = useState(false)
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

  // The password was just typed for the recovery, asking for it again would only repeat the step
  const search = useCallback(async (password: string) => {
    setSearching(true)

    try {
      await call('platform.discover', { password })
      await call('core.refresh', null)
    } catch {
      // The reason is a part of the recovery state and stays on the screen
    } finally {
      await reload()
      setSearching(false)
    }
  }, [reload])

  useEffect(() => {
    setPage('Overview')
    setProjectId(undefined)
    setDialog(null)

    if (openId == null) {
      return
    }

    void sync()
    const timer = setInterval(() => { void sync() }, REFRESH_MS)

    return () => clearInterval(timer)
  }, [openId, sync])

  const settling = state?.open?.core.settling === true

  useEffect(() => {
    if (!settling) {
      return
    }

    const timer = setInterval(() => { void sync() }, SETTLING_MS)

    return () => clearInterval(timer)
  }, [settling, sync])

  // Opening, locking and settings change the state without a stored change
  useEffect(() => {
    const { invoke } = window.treasury
    const timer = setInterval(() => { void invoke('state.get', null).then(reply => { if (reply.ok) { setState(reply.value) } }) }, 3_000)

    return () => clearInterval(timer)
  }, [])

  // A new page starts from its top
  useEffect(() => { document.querySelector('.main')?.scrollTo(0, 0) }, [page, projectId])

  if (failure != null) {
    return <main className='welcome'><div><Notice tone='bad'>{failure}</Notice></div></main>
  }

  if (state == null) {
    return null
  }

  if (state.open == null) {
    return <Onboarding state={state} onChange={reload} onRestored={search} />
  }

  const view = state.open
  const ready = view.recovery.complete && view.core.lastSync != null
  const canSend = ready && view.totals.balance > 0n
  const go = (next: Page, project?: ProjectId): void => {
    setPage(next)
    setProjectId(project)
    setPointedAt(0)
  }
  const openPlatform = (): void => {
    setSettingsTab('platform')
    go('Settings')
    setPointedAt(Date.now())
  }
  const failed = refresh.error ?? view.core.lastError

  return (
    <TreasuryState.Provider value={view}>
      <div className='shell'>
        <nav className='side' aria-label='Main'>
          <div className='brand'><span className='mark' /><span className='grow'><strong className='ellipsis' title={view.treasury.name}>{view.treasury.name}</strong><span className={`net ${view.network}`}>{view.network === 'mainnet' ? 'Mainnet' : 'Testnet, no real money'}</span></span></div>
          <div className='menu'>
            {PAGES.filter(([item]) => !view.readOnly || item !== 'Settings').map(([item, icon]) => (
              <button key={item} aria-label={item} className={item === page && projectId === undefined ? 'active' : ''} aria-current={item === page && projectId === undefined ? 'page' : undefined} onClick={() => go(item)}><Icon name={icon} />{item === 'Funding Sources' ? <span>Funding<span className='wide'> Sources</span></span> : item}</button>
            ))}
          </div>
          <div className='side-scroll'>
            <div className='menu' aria-label='Projects'>
              <div className='menu-head'>Projects{!view.readOnly && <button className='square tiny' aria-label='Add project' title='New project' disabled={!view.recovery.complete} onClick={() => setDialog('project')}><Icon name='plus' size={15} /></button>}</div>
              {[...view.projects.filter(project => !project.archived).map(({ id, name, totals }) => ({ id: id as string | null, name, balance: totals.balance })), { id: null, name: RESERVE_NAME, balance: view.reserve.balance }].map(({ id, name, balance }) => (
                <button key={id ?? ''} className={`project-link ${projectId === id ? 'active' : ''}`} aria-current={projectId === id ? 'page' : undefined} onClick={() => go('Projects', id)}>
                  <ProjectGlyph id={id} /><span><span className='name ellipsis'>{name}</span>{view.core.lastSync != null && <Money value={balance} />}</span>
                </button>
              ))}
            </div>
          </div>
          <div className='side-foot'>
            {view.readOnly ? <div className='sync'><span className='state good' /><span><span>View only</span><small>Published records</small></span></div> : <SyncStatus onOpen={openPlatform} />}
            {(view.platformUnlocked || view.pin.ready) && <div className='menu'><button onClick={() => { void call('treasury.lock', null).then(reload) }}><Icon name='lock' />Lock</button></div>}
            <div className='menu'><button onClick={() => { void call('treasury.close', null).then(reload) }}><Icon name='exit' />Close treasury</button></div>
          </div>
        </nav>
        <main className='main'>
          <div>
            <header className='topbar'>
              <h1>{projectId === undefined ? page : <><button onClick={() => go('Projects')}>Projects</button><Icon name='chevron' size={15} /><span className='ellipsis'>{projectName(view, projectId)}</span></>}</h1>
              <div className='row'>
                {view.readOnly && <span className={`net phone-only ${view.network}`}>{view.network === 'mainnet' ? 'Mainnet' : 'Testnet'}</span>}
                <span className='muted fine'>{refresh.busy ? 'Updating…' : view.core.lastSync == null ? 'No balances yet' : `Updated ${ago(view.core.lastSync)}`}</span>
                <button className='square' aria-label='Refresh' title='Refresh balances' disabled={refresh.busy} onClick={() => { void sync() }}><Icon name='refresh' className={refresh.busy ? 'spin' : ''} /></button>
                {view.readOnly && <button className='square' aria-label='Close treasury' title='Close and forget the link' onClick={() => { void call('treasury.close', null) }}><Icon name='exit' /></button>}
                {!view.readOnly && <><button onClick={() => setDialog('receive')} disabled={!view.recovery.complete}><Icon name='receive' size={16} />Receive</button>
                <button className='primary' disabled={!canSend} onClick={() => { setRecipient(''); setDialog('send') }}><Icon name='send' size={16} />Send</button></>}
              </div>
            </header>
            {failed != null && <Notice tone='bad'>Balances could not be updated: {failed}. You see the state of {ago(view.core.lastSync)}.</Notice>}
            {view.core.warning != null && <Notice tone='warn'>{view.core.warning}</Notice>}
            {!view.readOnly && view.platform.unread > 0 && <Notice tone='warn'>{plural(view.platform.unread, 'record')} on Platform could not be read, so projects or names may be missing here. Load the changes again in Settings, Dash Platform, or install the newest version. Money without a project is shown as an account of its own.</Notice>}
            {view.unassigned.length > 0 && <Notice tone='warn'>{view.unassigned.map(({ id }) => projectName(view, id)).join(', ')}: money was found where no project is described. It is not a part of the reserve.</Notice>}
            {view.readOnly && view.platform.lastError != null && <Notice tone='warn'>Some records could not be read, so names may be missing: {view.platform.lastError}</Notice>}
            {!view.recovery.complete && <RecoveryPanel searching={searching} />}
            {page === 'Overview' && <Overview onPage={go} onPlatform={openPlatform} onProject={id => go('Projects', id)} onReceive={() => setDialog('receive')} onNewProject={() => setDialog('project')} />}
            {page === 'Projects' && (projectId === undefined ? <Projects onOpen={id => go('Projects', id)} onCreate={() => setDialog('project')} /> : <ProjectPage key={projectId} id={projectId} />)}
            {page === 'Transactions' && <Transactions />}
            {page === 'Wallets' && <Wallets canSend={canSend} onSend={address => { setRecipient(address); setDialog('send') }} onProject={id => go('Projects', id)} />}
            {page === 'Funding Sources' && <Funding />}
            {page === 'Reports' && <Reports />}
            {page === 'Settings' && <Settings state={state} tab={settingsTab} pointedAt={pointedAt} onTab={tab => { setSettingsTab(tab); setPointedAt(0) }} onChange={reload} />}
          </div>
        </main>
      </div>
      {dialog === 'send' && <SendModal recipient={recipient} projectId={projectId} onClose={() => setDialog(null)} />}
      {dialog === 'receive' && <ReceiveModal projectId={projectId ?? null} onClose={() => setDialog(null)} />}
      {dialog === 'project' && <ProjectModal onClose={() => setDialog(null)} onCreated={id => go('Projects', id)} />}
    </TreasuryState.Provider>
  )
}

/** Answers the question "what do I lose if this computer dies" on every page */
function SyncStatus (props: { onOpen: () => void }) {
  const view = useTreasury()
  const { pending, initialized, identityId, lastSync, lastPull } = view.platform
  const conflicts = pending.filter(item => item.conflict != null).length
  const [tone, title, text] = !view.recovery.complete
    ? ['warn', 'Recovery not finished', 'Projects are not loaded']
    : conflicts > 0
      ? ['bad', plural(conflicts, 'conflict'), 'Choose what to keep']
      : pending.length > 0
        ? ['warn', plural(pending.length, 'unpublished change'), identityId == null ? 'Only on this computer' : 'Publish to back them up']
        : view.platform.unread > 0
          ? ['warn', 'Records incomplete', 'Load changes again']
          : initialized ? ['good', 'Metadata published', ago(Math.max(lastSync ?? 0, lastPull ?? 0))] : ['', 'Nothing to publish', 'No projects yet']

  return <button className='sync' onClick={props.onOpen}><span className={`state ${tone}`} /><span><span>{title}</span><small className='ellipsis'>{text}</small></span></button>
}
