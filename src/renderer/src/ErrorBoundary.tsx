import { Component, type ReactNode } from 'react'

/** Without it one failed component leaves an empty window */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError (error: Error): { error: Error } {
    return { error }
  }

  render (): ReactNode {
    const { error } = this.state

    if (error == null) {
      return this.props.children
    }

    return (
      <div className='scroll'>
        <main className='welcome'>
          <section className='card' role='alert'>
            <h2>This page could not be shown</h2>
            <p className='soft'>Nothing was sent or changed by this. Your data is on the disk as it was.</p>
            <p className='mono fine wrap select'>{error.message}</p>
            <div className='row end'><button className='primary' onClick={() => location.reload()}>Reload the window</button></div>
          </section>
        </main>
      </div>
    )
  }
}
