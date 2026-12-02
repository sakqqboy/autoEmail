import { departmentShortName, type SignedInProfile } from '@shared/signedInProfile'
import './ProfileCard.css'

/**
 * The welcome lock-up on the home screen. It deliberately has no card fill:
 * the profile is part of the transparent hero band, not a second box inside it.
 */
export function ProfileCard({ profile, fallbackName }: {
  profile: SignedInProfile | null
  fallbackName: string
}): React.JSX.Element {
  const name = profile?.name || fallbackName || 'Signed in'
  const short = profile ? departmentShortName(profile) : null
  const role = [profile?.position, short].filter(Boolean).join('  ·  ')

  return (
    <section className="profile-card" aria-label={`Signed in as ${name}`}>
      <div className="profile-card__brandline">
        <h1 className="profile-card__welcome"><span>Welcome,</span> <strong>{name}</strong></h1>
        <p className="profile-card__promise"><i aria-hidden="true" /><span>People</span><span>Connect</span><span>Possibilities</span></p>
      </div>
      <p className="profile-card__role">{role || 'Your TCF workspace'}</p>
      <p className="profile-card__workspace">Your workspace, connected</p>
    </section>
  )
}
