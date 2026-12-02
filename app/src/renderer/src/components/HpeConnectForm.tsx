import { useState } from 'react'

/** Account repair in Automatic sign-in settings; not a Network Monitor page action. */
export function HpeConnectForm({email:initialEmail,onSaved}:{email:string;onSaved(value:import('@shared/networkMonitor').HpeState):void}):React.JSX.Element {
  const [email,setEmail]=useState(initialEmail),[password,setPassword]=useState(''),[otp,setOtp]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  return <form className="network-form" onSubmit={event=>{event.preventDefault();setBusy(true);setError('');void window.api.networkMonitor.hpeConnect({email,password,otp}).then(result=>{
    if(result.ok){setPassword('');setOtp('');onSaved(result.value)}else setError(result.error.message)
  }).catch(()=>setError('HPE is unavailable. Try again when the connection returns.')).finally(()=>setBusy(false))}}><p className="network-form__wide">The saved HPE account connects automatically. Update its credentials here only when sign-in needs attention. The password is encrypted; MFA codes are used only for this sign-in.</p>
    <label>HPE email<input type="email" autoComplete="username" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label>HPE password<input type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={e=>setPassword(e.target.value)}/></label>
    <label>MFA code (if enabled)<input inputMode="numeric" autoComplete="one-time-code" maxLength={10} pattern="[0-9]*" value={otp} onChange={e=>setOtp(e.target.value)}/></label>
    {error?<p role="alert" className="network-monitor__error network-form__wide">{error}</p>:null}<footer><button disabled={busy}>{busy?'Connecting…':'Save HPE account'}</button></footer></form>
}
