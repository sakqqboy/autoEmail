import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Eye, EyeOff, IdCard, LoaderCircle, LockKeyhole } from 'lucide-react'
import { ErrorBanner } from '@renderer/components/primitives'
import { useAuth } from '@renderer/state/auth'
import loginPhoto from '@renderer/assets/login-photo-sharp.png'
import './LoginScreen.css'


/**
 * The sign-in screen uses the current lobby photograph, with a glass card
 * lit blue at its top-left corner and gold at its bottom-right. The shared
 * circuit backdrop belongs only to the screens after sign-in.
 *
 * Three controls in that mock-up are deliberately not here. Each would have to
 * either lie to the operator or contradict something the customer decided:
 *
 *   Remember me       Sign-in does not store the password.
 *   Forgot password?  There is no reset flow to send anyone to. The password
 *                     is TCG Workspace's, and only TCG Workspace can reset it.
 *   EN ⌄              The application has no second language to switch to.
 *
 * The mock-up's field is an email address; sign-in is by employee ID, which is
 * what `/api/auth/login` takes. Changing the label to match the picture would
 * have every operator typing something the endpoint rejects.
 */
export function LoginScreen({ onTransitionStart, onTransitionComplete, revealFromLogo, onLogoutRevealComplete }: {
  onTransitionStart: () => void
  onTransitionComplete: (succeeded: boolean) => void
  revealFromLogo: boolean
  onLogoutRevealComplete: () => void
}): React.JSX.Element {
  const login = useAuth((state) => state.login)
  const authBusy = useAuth((state) => state.busy)
  const error = useAuth((state) => state.error)
  const clearError = useAuth((state) => state.clearError)
  const [employeeId, setEmployeeId] = useState(() => {
    try { return window.localStorage.getItem('tcf-connect.last-employee-id') ?? '' } catch { return '' }
  })
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [showPassword, setShowPassword] = useState(false)
  const [phase, setPhase] = useState(revealFromLogo ? 'logout-hold' : 'idle')
  const initialLogoutReveal = useRef(revealFromLogo).current
  const page = useRef<HTMLElement>(null)
  const photo = useRef<HTMLImageElement>(null)
  const card = useRef<HTMLFormElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const employeeInput = useRef<HTMLInputElement>(null)
  const active = useRef(revealFromLogo)
  const mounted = useRef(true)
  const camera = useRef('translate(0px, 0px) scale(1)')
  const restCamera = useRef('translate(0px, 0px) scale(1)')
  const busy = authBusy || phase !== 'idle'

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      photo.current?.getAnimations().forEach((animation) => animation.cancel())
      card.current?.getAnimations().forEach((animation) => animation.cancel())
    }
  }, [])

  useLayoutEffect(() => {
    const container = page.current!
    const picture = photo.current!
    if (initialLogoutReveal) {
      picture.dataset.zoomed = 'true'
      Object.assign(card.current!.style, { transform: `translateX(${container.clientWidth}px)`, opacity: '0' })
    }
    const measure = (): void => {
      const { width, height } = container.getBoundingClientRect()
      const fit = Math.max(width / 1672, height / 941)
      const left = (width - 1672 * fit) * (width <= 820 ? 0.36 : 0.5)
      const top = (height - 941 * fit) / 2
      // Source-image bounds include TCF, Connect, the tagline and breathing room.
      const zoom = Math.min(width * 0.78 / (460 * fit), height * 0.66 / (300 * fit))
      // Rasterize at the largest camera size, then scale down at rest. This
      // avoids magnifying a viewport-sized compositor texture during the zoom.
      const rasterScale = Math.max(1, zoom)
      Object.assign(picture.style, { width: `${1672 * fit * rasterScale}px`, height: `${941 * fit * rasterScale}px`, left: `${left}px`, top: `${top}px` })
      restCamera.current = `translate(0px, 0px) scale(${1 / rasterScale})`
      camera.current = `translate(${width / 2 - left - 620 * fit * zoom}px, ${height * 0.46 - top - 250 * fit * zoom}px) scale(${zoom / rasterScale})`
      picture.dataset.restTransform = restCamera.current
      picture.style.transform = picture.dataset.zoomed === 'true' ? camera.current : restCamera.current
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [initialLogoutReveal])

  useEffect(() => {
    if (!initialLogoutReveal) return
    let cancelled = false
    const picture = photo.current!
    const form = card.current!
    void (async () => {
      await picture.decode().catch(() => undefined)
      if (cancelled) return
      // Let the already-zoomed wall appear before the camera pulls back.
      await move(picture, [{ transform: camera.current }, { transform: camera.current }], 200)
      if (cancelled) return
      setPhase('logout-returning')
      picture.dataset.zoomed = 'false'
      await move(picture, [{ transform: picture.style.transform }, { transform: restCamera.current }], 950)
      if (cancelled) return
      picture.style.transform = restCamera.current
      setPhase('logout-reveal')
      await move(form, [{ transform: `translateX(${page.current!.clientWidth}px)`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], 500)
      if (cancelled) return
      active.current = false
      setPhase('idle')
      onLogoutRevealComplete()
      window.requestAnimationFrame(() => employeeInput.current?.focus())
    })()
    return () => { cancelled = true }
  }, [initialLogoutReveal, onLogoutRevealComplete])

  const move = async (element: HTMLElement, frames: Keyframe[], duration: number): Promise<void> => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const animation = element.animate(frames, { duration: reduced ? 0 : duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' })
    try {
      await animation.finished
      if (mounted.current) {
        const last = frames[frames.length - 1]
        if (typeof last.transform === 'string') element.style.transform = last.transform
        if (typeof last.opacity !== 'undefined') element.style.opacity = String(last.opacity)
      }
    } catch { /* Unmount cancels the camera and stops the sequence below. */ }
    finally { animation.cancel() }
  }

  const beginLogin = async (): Promise<void> => {
    const loginId = employeeId
    let credential = password
    if (!loginId.trim() || !credential || busy || active.current) return
    active.current = true
    onTransitionStart()
    setPhase('sliding')
    const request = login(loginId.trim(), credential, remember)
    setPassword('')
    setShowPassword(false)
    const form = card.current!
    const picture = photo.current!
    const rest = restCamera.current
    const offscreen = `translateX(${page.current!.clientWidth}px)`
    await move(form, [{ transform: 'translateX(0)', opacity: 1 }, { transform: offscreen, opacity: 0 }], 420)
    if (!mounted.current) return
    await picture.decode().catch(() => undefined)
    if (!mounted.current) return
    setPhase('zooming')
    await move(picture, [{ transform: rest }, { transform: camera.current }], 950)
    if (!mounted.current) return
    picture.dataset.zoomed = 'true'
    picture.style.transform = camera.current
    setPhase('verifying')
    const succeeded = await request
    if (!mounted.current) return
    const accepted = succeeded && useAuth.getState().status === 'signed-in'
    if (accepted) {
      try { window.localStorage.setItem('tcf-connect.last-employee-id', loginId.trim()) } catch { /* Optional convenience only. */ }
    }
    credential = ''
    setPhase(accepted ? 'leaving' : 'returning')
    picture.dataset.zoomed = 'false'
    await move(picture, [
      { transform: picture.style.transform, opacity: 1 },
      { transform: restCamera.current, opacity: accepted ? 0 : 1 }
    ], 750)
    if (!mounted.current) return
    picture.style.transform = restCamera.current
    if (accepted && useAuth.getState().status === 'signed-in') {
      onTransitionComplete(true)
      return
    }
    picture.style.opacity = '1'
    await move(form, [{ transform: offscreen, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], 420)
    if (!mounted.current) return
    active.current = false
    setPhase('idle')
    onTransitionComplete(false)
    window.requestAnimationFrame(() => passwordInput.current?.focus())
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!employeeId.trim() || !password || busy || active.current) return
    await beginLogin()
  }

  return (
    <main ref={page} className="login-page" data-phase={phase}>
      <img ref={photo} className="login-page__photo" src={loginPhoto} alt="" aria-hidden />
      <div className="login-page__scrim" aria-hidden />

      <div className="login-transition-status" role="status" aria-live="polite">
        {phase === 'zooming' || phase === 'verifying' ? <><LoaderCircle className="login-spin" size={18} aria-hidden /> Signing in…</> : null}
      </div>

      <form ref={card} className="signin-card" onSubmit={submit} aria-labelledby="signin-title" aria-busy={busy} inert={phase !== 'idle'}>
        <p className="signin-eyebrow">Welcome to TCF Connect</p>
        <h1 id="signin-title" className="signin-title">Welcome back</h1>
        <p className="signin-lede">Sign in to your workspace</p>

        {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={clearError} /> : null}

        <label className="signin-field">
          <span>Employee ID</span>
          <div className="signin-input">
            <IdCard size={17} strokeWidth={1.7} aria-hidden />
            <input
              ref={employeeInput}
              autoFocus={!initialLogoutReveal}
              autoComplete="username"
              spellCheck={false}
              value={employeeId}
              onChange={(event) => setEmployeeId(event.target.value)}
              placeholder="e.g. TH5002"
              disabled={busy}
            />
          </div>
        </label>

        <label className="signin-field">
          <span>Password</span>
          <div className="signin-input">
            <LockKeyhole size={17} strokeWidth={1.7} aria-hidden />
            <input
              ref={passwordInput}
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="TCG Workspace password"
              disabled={busy}
            />
            <button
              type="button"
              className="signin-input__reveal"
              onClick={() => setShowPassword((shown) => !shown)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              disabled={busy}
            >
              {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
        </label>

        <label><input type="checkbox" checked={remember} disabled={busy} onChange={(event) => setRemember(event.target.checked)} /> Sign in automatically on this Windows account</label>

        <button type="submit" className="signin-submit" disabled={busy || !employeeId.trim() || !password}>
          {busy ? (
            <>
              <LoaderCircle className="login-spin" size={18} aria-hidden />
              Signing in…
            </>
          ) : (
            <>
              Sign in
              <ArrowRight size={18} strokeWidth={2.2} aria-hidden />
            </>
          )}
        </button>

        <p className="signin-note">Use your TCG Workspace employee ID and password to sign in.</p>

        {/*
          Static text, not a link. There is no IT support address anywhere in
          the application yet; give this one an `href` the day there is one,
          rather than an anchor that goes nowhere today.
        */}
        <p className="signin-foot">
          Need help? <span className="signin-foot__accent">Contact IT Support</span>
        </p>
      </form>
    </main>
  )
}

export function SessionLoading(): React.JSX.Element {
  return (
    <main className="login-page" aria-label="Checking sign-in status">
      <div className="login-page__loading-photo" aria-hidden />
      <div className="login-page__scrim" aria-hidden />
      <div className="signin-waiting">
        <LoaderCircle className="login-spin" size={22} aria-hidden />
        <span>Checking your session…</span>
      </div>
    </main>
  )
}
