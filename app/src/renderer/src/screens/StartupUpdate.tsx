import { useEffect, useState } from 'react'
import type { UpdateBridge, UpdateStatus } from '@shared/update'
import './LoginScreen.css'
import './StartupUpdate.css'

declare global { interface Window { startupUpdate: UpdateBridge } }

export function StartupUpdate(): React.JSX.Element {
  const [status, setStatus] = useState<UpdateStatus>({ phase: 'checking', message: 'Checking for updates…', progress: null })
  useEffect(() => {
    let active = true
    const refresh = (): void => { void window.startupUpdate.status().then((value) => { if (active) setStatus(value) }) }
    refresh()
    const timer = window.setInterval(refresh, 400)
    return () => { active = false; window.clearInterval(timer) }
  }, [])
  return <main className="login-page">
    <div className="login-page__loading-photo" aria-hidden="true" />
    <div className="login-page__scrim" aria-hidden="true" />
    <section className="signin-card startup-update" aria-labelledby="update-title">
      <p>TCF Connect{status.version ? ` · ${status.version}` : ''}</p>
      <h1 id="update-title">{status.phase === 'error' ? 'Update required' : 'Getting ready'}</h1>
      <p role="status" aria-live="polite">{status.message}</p>
      {status.phase !== 'error' ? <progress max="100" value={status.progress ?? undefined} aria-label="Update progress" /> : null}
      {status.progress !== null ? <p>{status.progress}%</p> : null}
      <p className="startup-update__hint">Updates install automatically before you sign in. Your settings and work are kept.</p>
      {status.phase === 'error' ? <button type="button" className="signin-submit" onClick={() => void window.startupUpdate.retry()}>Try again</button> : null}
      <button type="button" className="startup-update__close" onClick={() => void window.startupUpdate.quit()}>Close</button>
    </section>
  </main>
}
