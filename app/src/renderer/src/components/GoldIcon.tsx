import { useId } from 'react'

/** Small polished-metal ornaments. All pigment comes from the theme tokens. */
export function GoldIcon({ kind }: { kind: 'announcement' | 'announcement-line' | 'bookmark' | 'departments' | 'chat' | 'notification' | 'profile' | 'request' | 'request-line' }): React.JSX.Element {
  const id = useId().replace(/:/g, '')
  const gold = `url(#${id}-gold)`
  const navy = `url(#${id}-navy)`
  return <svg className="gold-icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={`${id}-gold`} x1="0" y1="0" x2=".85" y2="1" gradientUnits="objectBoundingBox">
        <stop offset="0" stopColor="var(--metal-gold-light)" />
        <stop offset=".27" stopColor="var(--metal-gold-mid)" />
        <stop offset=".46" stopColor="var(--metal-gold-deep)" />
        <stop offset=".53" stopColor="var(--metal-gold-light)" />
        <stop offset=".7" stopColor="var(--metal-gold-mid)" />
        <stop offset="1" stopColor="var(--metal-gold-deep)" />
      </linearGradient>
      <linearGradient id={`${id}-navy`} x2=".7" y2="1">
        <stop stopColor="var(--metal-blue-light)" /><stop offset="1" stopColor="var(--metal-blue-deep)" />
      </linearGradient>
    </defs>
    <g strokeLinejoin="round" strokeLinecap="round">
      {kind === 'announcement-line' ? <>
        <path d="M7 19h10L34 9v29L17 29H7a5 5 0 0 1 0-10Z" fill="none" stroke={gold} strokeWidth="2.5" />
        <path d="M17 29l4 12h7l-5-14" fill="none" stroke={gold} strokeWidth="2.5" />
        <path d="M17 20v8M34 13v21" fill="none" stroke="var(--metal-gold-light)" strokeWidth="1" />
        <path d="m40 15 3-2m-2 10h4m-5 8 3 2" fill="none" stroke={gold} strokeWidth="2.2" />
      </> : kind === 'request-line' ? <>
        <rect x="10" y="9" width="28" height="34" rx="5" fill="none" stroke={gold} strokeWidth="2.4" />
        <path d="M19 10V8a3 3 0 0 1 3-3h4a3 3 0 0 1 3 3v2" fill="none" stroke={gold} strokeWidth="2.4" />
        <path d="m15 20 2.2 2.3 4.2-5M15 30l2.2 2.3 4.2-5" fill="none" stroke="var(--metal-gold-light)" strokeWidth="2" />
        <path d="M25 20h9M25 30h9M15 38h19" fill="none" stroke={gold} strokeWidth="1.9" />
      </> : kind === 'announcement' ? <>
        <path d="m16 26 4 15h7l-5-16" fill={gold} stroke="var(--metal-gold-deep)" strokeWidth="1.4" />
        <path d="M9 18h9L34 9v27L18 28H9Z" fill={gold} stroke="var(--metal-gold-light)" strokeWidth="1" />
        <path d="M9 18h9v10H9a5 5 0 0 1 0-10" fill={navy} stroke="var(--metal-gold-mid)" strokeWidth="1.5" />
        <ellipse cx="34" cy="22.5" rx="4.5" ry="14" fill={gold} stroke="var(--metal-gold-light)" />
        <ellipse cx="34.5" cy="22.5" rx="2" ry="10.5" fill={navy} />
        <path d="m19 19 10-5M20 36h4" fill="none" stroke="var(--metal-gold-light)" />
        <path d="m41 15 3-2m-2 10h4m-5 8 3 2" stroke={gold} strokeWidth="2.2" />
      </> : kind === 'bookmark' ? <>
        <path d="M12 5h25v38L25 35 12 43Z" fill={navy} stroke="var(--metal-gold-deep)" strokeWidth=".8" />
        <path d="M10 4h25v37L22.5 33 10 41Z" fill={gold} stroke="var(--metal-gold-light)" strokeWidth=".6" />
        <path d="M12 6h21v31l-10.5-6.3L12 37Z" fill={navy} />
        <path d="m22.5 12 2.3 4.7 5.2.8-3.8 3.7.9 5.2-4.6-2.5-4.7 2.5.9-5.2-3.8-3.7 5.3-.8Z" fill={gold} />
        <path d="M12 7v27M15 6h16" stroke="var(--metal-gold-light)" fill="none" />
      </> : kind === 'chat' ? <>
        <path d="M11 7h22a8 8 0 0 1 8 8v11a8 8 0 0 1-8 8H20L9 41l2-8a8 8 0 0 1-7-8V15a8 8 0 0 1 7-8Z" fill="none" stroke="var(--metal-gold-light)" strokeWidth="1" />
        <path d="M13 10h19a6 6 0 0 1 6 6v9a6 6 0 0 1-6 6H19l-6 4 1.2-5.2A5 5 0 0 1 8 25v-9a6 6 0 0 1 5-6Z" fill="none" stroke={gold} strokeWidth=".55" opacity=".95" />
        <path d="M15 13h16a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4H18" fill="none" stroke={gold} strokeWidth=".55" opacity=".8" />
        {[16, 23, 30].map((cx) => <circle key={cx} cx={cx} cy="20.5" r="1.45" fill="none" stroke={gold} strokeWidth=".75" />)}
      </> : kind === 'notification' ? <>
        <path d="M20 8a4 4 0 0 1 8 0" fill="none" stroke="var(--metal-gold-light)" strokeWidth="1.25" />
        <path d="M8 37c5-5 5-10 5-17a11 11 0 0 1 22 0c0 7 0 12 5 17Z" fill="none" stroke="var(--metal-gold-light)" strokeWidth="1.35" />
        <path d="M12 35c3.8-4.6 4-9 4-15a8 8 0 0 1 16 0c0 6 .2 10.4 4 15" fill="none" stroke="var(--metal-gold-light)" strokeWidth=".65" />
        <path d="M16 33c2.1-3.7 2.4-7.4 2.4-12.5a5.6 5.6 0 0 1 2.6-4.8" fill="none" stroke={gold} strokeWidth=".55" opacity=".78" />
        <path d="M18 39a6 6 0 0 0 12 0M12 37h24" fill="none" stroke={gold} strokeWidth="1.2" />
      </> : kind === 'profile' ? <>
        <circle cx="24" cy="14" r="9" fill="none" stroke="var(--metal-gold-light)" strokeWidth="1.35" />
        <circle cx="24" cy="14" r="6.5" fill="none" stroke="var(--metal-gold-light)" strokeWidth=".6" />
        <path d="M7 42v-4c0-9 7-14 17-14s17 5 17 14v4" fill="none" stroke="var(--metal-gold-light)" strokeWidth="1.35" />
        <path d="M11 40v-2c0-6.7 5.4-10.5 13-10.5S37 31.3 37 38v2M18 27.5c1.8 2.7 3.8 4 6 4s4.2-1.3 6-4" fill="none" stroke="var(--metal-gold-light)" strokeWidth=".65" />
        <path d="M18 8.5c1.7-1.9 4-2.8 6.5-2.8" fill="none" stroke={gold} strokeWidth=".55" opacity=".8" />
      </> : kind === 'request' ? <>
        <rect x="9" y="9" width="30" height="34" rx="5" fill={navy} stroke={gold} strokeWidth="2.4" />
        <path d="M19 6h10l2 6H17Z" fill={gold} stroke="var(--metal-gold-light)" strokeWidth=".8" />
        <rect x="19" y="5" width="10" height="5" rx="2.5" fill={navy} stroke={gold} strokeWidth="1.5" />
        <path d="m14 20 2.3 2.4 4.2-5M14 30l2.3 2.4 4.2-5" fill="none" stroke="var(--metal-gold-light)" strokeWidth="2" />
        <path d="M24 20h10M24 30h10M14 38h20" fill="none" stroke={gold} strokeWidth="1.8" />
        <path d="M12 13v24" fill="none" stroke="var(--metal-gold-light)" strokeWidth=".8" opacity=".8" />
      </> : <>
        {[ [6, 6], [27, 6], [6, 27], [27, 27] ].map(([x, y]) => <g key={`${x}-${y}`}>
          <rect x={x + 1} y={y + 2} width="16" height="16" rx="3" fill="var(--metal-gold-deep)" />
          <rect x={x} y={y} width="16" height="16" rx="3" fill={gold} stroke="var(--metal-gold-light)" strokeWidth=".5" />
          <rect x={x + 1.7} y={y + 1.7} width="12.6" height="12.6" rx="1.8" fill={navy} />
          <path d={`M${x + 3} ${y + .9}h9`} stroke="var(--metal-gold-light)" strokeWidth=".5" />
        </g>)}
      </>}
    </g>
  </svg>
}
