import { randomUUID } from 'node:crypto'
import type { NetworkAgentState, NetworkProbeJob, NetworkProbeResult } from '../../shared/networkMonitor'

interface AgentDependencies {
  owner(): string | null
  claim(agentId: string): Promise<NetworkProbeJob[]>
  probe(job: NetworkProbeJob): Promise<NetworkProbeResult>
  report(job: NetworkProbeJob, agentId: string, result: NetworkProbeResult): Promise<unknown>
}
/** Single in-flight tick, bounded probes and account checks after every await. */
export class NetworkMonitorAgent {
  private readonly id = randomUUID()
  private generation = 0
  private owner: string | null = null
  private state: NetworkAgentState = { enabled: false,busy: false,lastRunAt: null,error: null }
  constructor(private readonly deps: AgentDependencies) {}
  activate(owner: string | null): void {
    this.generation++
    this.owner=owner
    this.state={ ...this.state,enabled:owner!==null,error:null }
  }
  stateFor(owner: string): NetworkAgentState {
    return this.owner===owner ? { ...this.state } : { enabled:false,busy:false,lastRunAt:null,error:null }
  }
  async tick(): Promise<void> {
    const owner=this.owner, generation=this.generation
    const active=():boolean=>!!owner && this.owner===owner && this.deps.owner()===owner && this.generation===generation
    if(this.state.busy || !active()) return
    this.state.busy=true
    try {
      const jobs=await this.deps.claim(this.id)
      for(let offset=0;offset<jobs.length && active();offset+=4) {
        const results=await Promise.allSettled(jobs.slice(offset,offset+4).map(async job=>{
          if(!active()) return
          const result=await this.deps.probe(job)
          if(result.error==='PROBE_ERROR') throw new Error('The monitoring computer could not run this probe.')
          if(active()) await this.deps.report(job,this.id,result)
        }))
        if(results.some(result=>result.status==='rejected')) throw new Error('A probe result was not accepted.')
      }
      if(active()) this.state={ ...this.state,lastRunAt:new Date().toISOString(),error:jobs.length?null:this.state.error }
    } catch {
      if(active()) this.state.error='Monitoring could not complete a check. Check this computer’s network, Ping availability and IT access. It will retry automatically.'
    } finally { this.state.busy=false }
  }
}
