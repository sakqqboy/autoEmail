import { useCanOperate } from '@renderer/state/programAccess'
import { useEffect, useRef, useState } from 'react'
import { Plus, RefreshCw, Send, X } from 'lucide-react'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import { useAppControl } from '@renderer/state/appControl'
import * as api from '@renderer/state/assetApi'
import { IT_ISSUE_CATEGORIES as categories, IT_ISSUE_PRIORITIES as priorities, IT_ISSUE_STATUSES as statuses,
  type ItIssueBoard, type ItIssueDetail, type ItIssueInput, type ItIssuePriority, type ItIssueStatus } from '@shared/itIssues'
import './ItIssueScreen.css'

const stamp=(at:string):string=>new Date(at).toLocaleString('en-GB')
const fresh=():ItIssueInput=>({requestId:crypto.randomUUID(),subject:'',details:'',category:'COMPUTER',priority:'NORMAL'})

export function ItIssueScreen():React.JSX.Element {
  const canOperate = useCanOperate('it-issue-report')
  const back=useModuleBackLabel(),close=useNavigation(s=>s.closeModule),controls=useAppControl()
  const [board,setBoard]=useState<ItIssueBoard|null>(null),[detail,setDetail]=useState<ItIssueDetail|null>(null)
  const [selected,setSelected]=useState<number|null>(null),[page,setPage]=useState(1),[query,setQuery]=useState(''),[filter,setFilter]=useState('')
  const [revision,setRevision]=useState(0),[loading,setLoading]=useState(true),[detailLoading,setDetailLoading]=useState(false)
  const [newCase,setNewCase]=useState<ItIssueInput|null>(null),[busy,setBusy]=useState<string|null>(null)
  const [error,setError]=useState(''),[boardError,setBoardError]=useState(''),[message,setMessage]=useState('')
  const [comment,setComment]=useState(''),[commentId,setCommentId]=useState(()=>crypto.randomUUID())
  const [nextStatus,setNextStatus]=useState<ItIssueStatus>('OPEN'),[nextPriority,setNextPriority]=useState<ItIssuePriority>('NORMAL'),[note,setNote]=useState('')
  const boardSequence=useRef(0),detailSequence=useRef(0),inFlight=useRef(false)
  const enabled=controls.loaded&&!controls.disabled.includes('it-issue-report')
  useEffect(()=>{
    if(!enabled)return
    const sequence=++boardSequence.current
    const timer=window.setTimeout(()=>{
      setLoading(true);setBoardError('')
      void api.itIssues({page,pageSize:25,q:query,...(filter?{status:filter}:{})}).then(result=>{
        if(sequence!==boardSequence.current)return
        if(result.ok)setBoard(result.value)
        else setBoardError(result.error.message)
      }).catch(()=>{if(sequence===boardSequence.current)setBoardError('The case list could not be loaded.')})
        .finally(()=>{if(sequence===boardSequence.current)setLoading(false)})
    },query?250:0)
    return()=>{window.clearTimeout(timer);boardSequence.current++}
  },[enabled,page,query,filter,revision])
  const readDetail=async(id:number):Promise<void>=>{
    const sequence=++detailSequence.current;setDetailLoading(true)
    try{
      const result=await api.itIssue(id)
      if(sequence!==detailSequence.current)return
      if(result.ok){setDetail(result.value);setNextStatus(result.value.issue.status);setNextPriority(result.value.issue.priority)}
      else{setError(result.error.message);setDetail(null)}
    }catch{if(sequence===detailSequence.current)setError('This case could not be loaded.')}
    finally{if(sequence===detailSequence.current)setDetailLoading(false)}
  }
  useEffect(()=>{
    setDetail(null);setComment('');setNote('');setCommentId(crypto.randomUUID());setError('')
    if(selected!==null&&enabled)void readDetail(selected)
    return()=>{detailSequence.current++}
  },[selected,enabled])
  const perform=async(kind:string,work:()=>Promise<void>):Promise<void>=>{
    if(!canOperate||inFlight.current)return
    inFlight.current=true;setBusy(kind);setError('');setMessage('')
    try{await work()}
    catch(e){setError(e instanceof Error?e.message:'The action could not be confirmed. Refresh the case before submitting again.')}
    finally{inFlight.current=false;setBusy(null)}
  }
  const clearSelection=():void=>{setSelected(null);setDetail(null)}
  const create=():Promise<void>=>perform('create',async()=>{
    if(!newCase)return
    const result=await api.createItIssue(newCase)
    if(!result.ok)throw Error(result.error.message)
    setNewCase(null);setPage(1);setQuery('');setFilter('');setRevision(n=>n+1);setSelected(result.value.id);setMessage(`Case IT-${result.value.id} submitted to IT.`)
  })
  const addComment=():Promise<void>=>perform('comment',async()=>{
    if(!detail||!comment.trim())return
    const id=detail.issue.id,result=await api.commentItIssue(id,{requestId:commentId,body:comment.trim()})
    if(!result.ok)throw Error(result.error.message)
    setComment('');setCommentId(crypto.randomUUID());await readDetail(id);setRevision(n=>n+1);setMessage('Comment saved.')
  })
  const update=():Promise<void>=>perform('update',async()=>{
    if(!detail)return
    const id=detail.issue.id,result=await api.updateItIssue(id,{rowVersion:detail.issue.rowVersion,status:nextStatus,priority:nextPriority,note:note.trim()})
    if(!result.ok)throw Error(result.error.message)
    setNote('');await readDetail(id);setRevision(n=>n+1);setMessage('Case updated.')
  })
  const older=():Promise<void>=>perform('older',async()=>{
    if(!detail?.events[0])return
    const result=await api.itIssue(detail.issue.id,detail.events[0].id)
    if(!result.ok)throw Error(result.error.message)
    setDetail(current=>current?{...current,events:[...result.value.events,...current.events],hasMoreEvents:result.value.hasMoreEvents}:current)
  })
  const issue=detail?.issue,needResolution=issue&&nextStatus!==issue.status&&['RESOLVED','CLOSED'].includes(nextStatus)
  return <PageFrame back={{label:back,onClick:close}} title="IT Issue Case Report" lede="Report a fault, follow the conversation and track the resolution.">
    {!controls.loaded?<p>Checking program access…</p>:!enabled?<p role="alert">IT Issue Case Report is disabled by IT.</p>:<div className="it-issues">
      <header className="it-issues__toolbar">
        <label>Search cases<input type="search" placeholder="Case number, subject or details" value={query} disabled={!!busy} onChange={e=>{setQuery(e.target.value);setPage(1);clearSelection()}}/></label>
        <label>Status<select value={filter} disabled={!!busy} onChange={e=>{setFilter(e.target.value);setPage(1);clearSelection()}}><option value="">All statuses</option>{Object.entries(statuses).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <button disabled={!!busy||loading} onClick={()=>{setRevision(n=>n+1);if(selected!==null)void readDetail(selected)}}><RefreshCw size={15}/>Refresh</button>
        <button className="it-issues__primary" disabled={!canOperate||!!busy} onClick={()=>{setNewCase(fresh());setError('');setMessage('')}}><Plus size={16}/>Report an issue</button>
      </header>
      {boardError||error?<p className="it-issues__error" role="alert">{error||boardError}</p>:null}
      {message?<p role="status" className="it-issues__message">{message}</p>:null}
      {newCase?<section className="it-issues__panel" aria-label="New IT case"><header><h2>Report an issue</h2><button aria-label="Cancel new case" disabled={!!busy} onClick={()=>setNewCase(null)}><X size={17}/></button></header>
        <form className="it-issues__new" onSubmit={e=>{e.preventDefault();void create()}}>
          <label className="it-issues__wide">Subject<input required maxLength={160} value={newCase.subject} disabled={!!busy} onChange={e=>setNewCase({...newCase,subject:e.target.value})}/></label>
          <label>Category<select value={newCase.category} disabled={!!busy} onChange={e=>setNewCase({...newCase,category:e.target.value as ItIssueInput['category']})}>{Object.entries(categories).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label>Priority<select value={newCase.priority} disabled={!!busy} onChange={e=>setNewCase({...newCase,priority:e.target.value as ItIssuePriority})}>{Object.entries(priorities).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label className="it-issues__wide">What happened?<textarea required maxLength={8000} value={newCase.details} disabled={!!busy} placeholder="Describe the problem, affected equipment and how IT can reproduce it." onChange={e=>setNewCase({...newCase,details:e.target.value})}/></label>
          <footer className="it-issues__wide"><small>Your case and its conversation are visible to you and IT.</small><button className="it-issues__primary" disabled={!canOperate||!!busy||!newCase.subject.trim()||!newCase.details.trim()}>{busy==='create'?'Submitting…':'Submit case'}</button></footer>
        </form>
      </section>:null}
      <p className="it-issues__scope">{board?.canManage?'IT queue · All reported cases':'My cases · Only your reports are shown'}{board?` · ${board.total} case${board.total===1?'':'s'}`:''}</p>
      <div className="it-issues__layout">
        <section className="it-issues__list" aria-label="IT cases" aria-busy={loading}>
          {loading?<p role="status">Loading cases…</p>:null}
          {!loading&&!boardError&&!board?.issues.length?<p className="it-issues__empty">No cases match. Use Report an issue to contact IT.</p>:null}
          {board?.issues.map(row=><button key={row.id} className={`it-issues__row${selected===row.id?' is-selected':''}`} disabled={!!busy} aria-pressed={selected===row.id} onClick={()=>setSelected(row.id)}>
            <span><small>{row.number} · {categories[row.category]}</small><span className={`it-issues__status it-issues__status--${row.status.toLowerCase()}`}>{statuses[row.status]}</span></span>
            <strong>{row.subject}</strong><span><small>{board.canManage?row.reporterName:'Updated'} · {stamp(row.updatedAt)}</small><small className={row.priority==='URGENT'?'it-issues__urgent':''}>{priorities[row.priority]}</small></span>
          </button>)}
          {board&&board.total>board.pageSize?<footer className="it-issues__pages"><button disabled={!!busy||loading||page<=1} onClick={()=>{setPage(n=>n-1);clearSelection()}}>Previous</button><small>Page {page} of {Math.max(1,Math.ceil(board.total/board.pageSize))}</small><button disabled={!!busy||loading||page*board.pageSize>=board.total} onClick={()=>{setPage(n=>n+1);clearSelection()}}>Next</button></footer>:null}
        </section>
        <section className="it-issues__panel it-issues__detail" aria-label="Selected IT case" aria-busy={detailLoading}>
          {detailLoading?<p role="status">Loading case…</p>:!detail||!issue?<p className="it-issues__empty">Select a case to read its details and conversation.</p>:<>
            <header><div><small>{issue.number} · {categories[issue.category]}</small><h2>{issue.subject}</h2></div><span className={`it-issues__status it-issues__status--${issue.status.toLowerCase()}`}>{statuses[issue.status]}</span></header>
            <p className="it-issues__scope">Reported by {issue.reporterName}{issue.reporterCode?` (${issue.reporterCode})`:''} · {stamp(issue.createdAt)} · {priorities[issue.priority]} priority</p>
            <p className="it-issues__body">{issue.details}</p>
            {detail.canManage?<form className="it-issues__manage" onSubmit={e=>{e.preventDefault();void update()}}>
              <h3>IT follow-up</h3><label>Status<select value={nextStatus} disabled={!!busy} onChange={e=>setNextStatus(e.target.value as ItIssueStatus)}>{Object.entries(statuses).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
              <label>Priority<select value={nextPriority} disabled={!!busy} onChange={e=>setNextPriority(e.target.value as ItIssuePriority)}>{Object.entries(priorities).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
              <label className="it-issues__wide">Work note / resolution<textarea maxLength={4000} required={!!needResolution} value={note} disabled={!!busy} placeholder="Visible to the reporter. Describe the resolution when resolving or closing." onChange={e=>setNote(e.target.value)}/></label>
              <footer className="it-issues__wide"><button disabled={!!busy||((needResolution&&!note.trim())||(nextStatus===issue.status&&nextPriority===issue.priority&&!note.trim()))}>{busy==='update'?'Saving…':'Save follow-up'}</button></footer>
            </form>:null}
            <h3>Conversation & history</h3>
            {detail.hasMoreEvents?<button disabled={!!busy} onClick={()=>void older()}>{busy==='older'?'Loading…':'Load earlier activity'}</button>:null}
            <ol className="it-issues__history">{detail.events.map(event=><li key={event.id}><header><strong>{event.actorName}</strong><small>{stamp(event.createdAt)}</small></header>
              <small>{event.kind==='CREATED'?'Reported the issue':event.kind==='COMMENT'?'Comment':`${statuses[event.fromStatus??'OPEN']} → ${statuses[event.toStatus??'OPEN']} · ${priorities[event.fromPriority??'NORMAL']} → ${priorities[event.toPriority??'NORMAL']}`}</small>
              {event.body?<p className="it-issues__body">{event.body}</p>:null}</li>)}</ol>
            <form className="it-issues__comment" onSubmit={e=>{e.preventDefault();void addComment()}}><label>Add a comment<textarea required maxLength={4000} value={comment} disabled={!!busy} onChange={e=>setComment(e.target.value)}/></label>
              <footer><small>Visible to the reporter and IT.</small><button disabled={!canOperate||!!busy||!comment.trim()}><Send size={15}/>{busy==='comment'?'Sending…':'Send comment'}</button></footer></form>
          </>}
        </section>
      </div>
    </div>}
  </PageFrame>
}
