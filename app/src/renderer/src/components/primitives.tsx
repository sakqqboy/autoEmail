import type { ReactNode } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileMinus,
  Lock,
  UserX,
  XCircle,
  type LucideIcon
} from 'lucide-react'
import type { RowStatus } from '@shared/types'
import './primitives.css'

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

export function Card({
  children,
  className,
  accent
}: {
  children: ReactNode
  className?: string
  /** Draws a 3px inset rule down the left edge, in the given colour. */
  accent?: string
}): React.JSX.Element {
  return (
    <div
      className={['card', className].filter(Boolean).join(' ')}
      style={accent ? { boxShadow: `inset 3px 0 0 ${accent}` } : undefined}
    >
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------------
// StatCard
// ---------------------------------------------------------------------------

export function StatCard({
  label,
  value,
  caption,
  tone = 'neutral',
  icon
}: {
  label: string
  value: string | number
  caption?: string
  tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'
  icon?: ReactNode
}): React.JSX.Element {
  return (
    <div className={`stat stat--${tone}`}>
      <span className="label stat__label">{label}</span>
      <span className="stat__row">
        <span className="mono stat__value">{value}</span>
        {icon ? <span className="stat__icon">{icon}</span> : null}
      </span>
      {caption ? <span className="hint">{caption}</span> : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// StatusBadge
// ---------------------------------------------------------------------------

interface StatusPresentation {
  text: string
  tone: 'ok' | 'warn' | 'danger' | 'info'
  Icon: LucideIcon
}

/**
 * The single place a status enum becomes something a person reads. The enum
 * name itself never reaches the screen, and every badge carries an icon so
 * colour is not the only signal.
 */
const STATUS_PRESENTATION: Record<RowStatus, StatusPresentation> = {
  READY: { text: 'READY', tone: 'ok', Icon: CheckCircle2 },
  MISSING_PDF: { text: 'MISSING PDF', tone: 'warn', Icon: FileMinus },
  DUPLICATE_PDF: { text: 'DUPLICATE', tone: 'warn', Icon: Copy },
  NAME_MISMATCH: { text: 'NAME', tone: 'warn', Icon: UserX },
  INVALID_PDF_FILENAME: { text: 'FILE NAME', tone: 'warn', Icon: AlertTriangle },
  SENT: { text: 'SENT', tone: 'info', Icon: Lock },
  FAILED: { text: 'FAILED', tone: 'danger', Icon: XCircle }
}

export function StatusBadge({ status }: { status: RowStatus }): React.JSX.Element {
  const { text, tone, Icon } = STATUS_PRESENTATION[status]
  return (
    <span className={`badge badge--${tone}`}>
      <Icon size={12} strokeWidth={2.2} aria-hidden />
      {text}
    </span>
  )
}

// ---------------------------------------------------------------------------
// ProgressBar
// ---------------------------------------------------------------------------

export function ProgressBar({
  value,
  max,
  tone = 'gold'
}: {
  value: number
  max: number
  tone?: 'gold' | 'navy'
}): React.JSX.Element {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0
  return (
    <div
      className={`progress progress--${tone}`}
      role="progressbar"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
    >
      <div className="progress__fill" style={{ width: `${pct}%` }} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// ErrorBanner
// ---------------------------------------------------------------------------

export function ErrorBanner({
  message,
  detail,
  onDismiss
}: {
  message: string
  detail?: string
  onDismiss: () => void
}): React.JSX.Element {
  return (
    <div className="banner" role="alert">
      <XCircle size={17} strokeWidth={1.9} className="banner__icon" aria-hidden />
      <div className="banner__body">
        <span className="banner__title">{message}</span>
        {detail ? (
          <details className="banner__details">
            <summary>Technical details</summary>
            <code className="mono selectable">{detail}</code>
          </details>
        ) : null}
      </div>
      <button type="button" className="banner__dismiss" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// NotYetBuilt — the honest placeholder for screens later phases fill in
// ---------------------------------------------------------------------------

export function NotYetBuilt({
  title,
  phase,
  children
}: {
  title: string
  phase: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="notyet">
      <span className="label notyet__phase">{phase}</span>
      <h2 className="notyet__title">{title}</h2>
      <p className="notyet__body">{children}</p>
    </div>
  )
}
