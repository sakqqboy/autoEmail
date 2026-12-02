import type { ButtonHTMLAttributes, ReactNode } from 'react'
import './Button.css'

export type ButtonVariant =
  /** The ordinary next action on a screen. Navy fill. */
  | 'primary'
  /**
   * Gold fill. Reserved for the actions that put email on the wire and cannot
   * be undone — "Start Sending", "Send" on a failed row, "Save Report". Using
   * it anywhere else costs it its meaning.
   */
  | 'gold'
  | 'secondary'
  | 'danger'
  /** Sits on the navy action bar, where a white border reads better. */
  | 'on-navy'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: 'md' | 'sm'
  icon?: ReactNode
  /** Puts the icon after the label — for "continue" style actions. */
  iconTrailing?: boolean
  /** Slow border pulse for the single action that advances the current step. */
  attention?: boolean
  /** Guidance shown with the animated pointer above the next action. */
  attentionMessage?: 'Click here' | 'Check the information, then click here'
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconTrailing = false,
  attention = false,
  attentionMessage = 'Click here',
  children,
  className,
  type = 'button',
  ...rest
}: ButtonProps): React.JSX.Element {
  const classes = ['btn', `btn--${variant}`, `btn--${size}`, attention ? 'btn--next-action' : '', className]
    .filter(Boolean)
    .join(' ')

  return (
    <button type={type} className={classes} data-attention-label={attention ? attentionMessage : undefined} {...rest}>
      {icon && !iconTrailing ? <span className="btn__icon">{icon}</span> : null}
      {children}
      {icon && iconTrailing ? <span className="btn__icon">{icon}</span> : null}
    </button>
  )
}
