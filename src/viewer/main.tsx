import '@fontsource-variable/onest'
import '@fontsource-variable/jetbrains-mono'
import { Buffer } from 'buffer'
import { StrictMode, useCallback, useEffect, useState } from 'react'
import { Backdrop } from '../renderer/src/Backdrop'
import { createRoot } from 'react-dom/client'
import { parseViewLink } from '../shared/viewLink'
import { App } from '../renderer/src/App'
import { ErrorBoundary } from '../renderer/src/ErrorBoundary'
import { Field, Notice } from '../renderer/src/components'
import { Icon } from '../renderer/src/icons'
import '../renderer/src/styles.css'
import './viewer.css'

/** Leaves the address bar at once and is kept only in memory: it is a key, so a reload forgets it */
const initial = location.hash.length > 1 ? location.hash.slice(1) : null
history.replaceState(null, '', location.pathname)

const forget = (): void => location.reload()

function Viewer () {
  const [link, setLink] = useState(initial)
  const [typed, setTyped] = useState('')
  const [step, setStep] = useState('Loading the viewer…')
  const [failure, setFailure] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  const open = useCallback(async (value: string) => {
    setFailure(null)

    try {
      const { connect } = await import('./engine')
      window.treasury = await connect(value, forget, setStep)
      setReady(true)
    } catch (error) {
      setFailure((error as Error).message)
    }
  }, [])

  useEffect(() => {
    if (link != null) {
      void open(link)
    }
  }, [link, open])

  // A link opened in the same tab replaces the treasury
  useEffect(() => {
    const changed = (): void => {
      if (location.hash.length > 1) {
        location.reload()
      }
    }
    window.addEventListener('hashchange', changed)

    return () => window.removeEventListener('hashchange', changed)
  }, [])

  if (ready) {
    return <App />
  }

  const start = (): void => {
    try {
      parseViewLink(typed)
      setLink(typed)
    } catch (error) {
      setFailure((error as Error).message)
    }
  }

  return (
    <div className='scroll'>
      <main className='welcome'>
        <Backdrop strength={.36} />
        <div>
          <div className='brand'><span className='mark' /><div><h1>Patternity Treasury</h1><p className='muted'>Read-only view of a treasury</p></div></div>
          {link != null
            ? (
              <section className='card'>
                {failure != null ? <Notice tone='bad'>{failure}</Notice> : <div className='row' role='status'><Icon name='refresh' className='spin' /><span>{step}</span></div>}
                {failure != null && <div className='row end'><button className='ghost' onClick={forget}>Use another link</button><button className='primary' onClick={() => { void open(link) }}>Try again</button></div>}
              </section>
              )
            : (
              <form className='card' onSubmit={event => { event.preventDefault(); start() }}>
                <h2>Open a view link</h2>
                <p className='soft'>The owner of a treasury makes the link in the application: Settings, Sharing.</p>
                <Field label='Link'><textarea rows={3} autoComplete='off' spellCheck={false} value={typed} onChange={event => setTyped(event.target.value)} /></Field>
                {failure != null && <Notice tone='bad'>{failure}</Notice>}
                <Notice tone='info'>Never type a recovery phrase here. The viewer does not need it and can not send payments. The link is forgotten when the page closes.</Notice>
                <div className='row end'><button className='primary' disabled={typed.trim() === ''}>Open</button></div>
              </form>
              )}
        </div>
      </main>
    </div>
  )
}

Object.assign(globalThis, { Buffer })
createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode><ErrorBoundary><Viewer /></ErrorBoundary></StrictMode>)
