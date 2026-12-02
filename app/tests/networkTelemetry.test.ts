import { createServer } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { parsePrinterTelemetry, printerPercent, privateIPv4, readNetworkResource } from '../src/main/network-monitor/telemetry'
import { scanAddresses } from '../src/main/network-monitor/discovery'

describe('native network readings',()=>{
  it('preserves unknown consumables and distinguishes low toner, empty paper and faults',()=>{
    for(const value of ['',null,undefined,'UNKNOWN','-1','101',false])expect(printerPercent(value)).toBeNull()
    expect(printerPercent('0')).toBe(0)
    const reading=parsePrinterTelemetry('192.168.1.50',{ExposingProductName:'Apeos C4570'},
      {Supplies:[{Name:'TONER_K',Remaining:'6',State:'OTHER',LifeState:'READY'},{Name:'TONER_Y',Remaining:'UNKNOWN'},{Name:'DRUM_K',Remaining:'0'}]},
      {PaperTrays:[{NameId:'1_TRAY',MediumSize:'A4',Remaining:0,Status:'EMPTY'},{NameId:'BYPASS',Remaining:-1,Status:'READY'}]}, {Status:'SCAN'})
    expect(reading.toner).toHaveLength(2)
    expect(reading.toner[0]).toEqual({colour:'K',percent:6,state:'READY'})
    expect(reading.trays[1]!.percent).toBeNull()
    expect(reading.alerts).toEqual(['K toner low (6%)','Tray 1: empty'])
    expect(reading.status).toBe('SCAN')
  })
  it('bounds discovery to private hosts in at most the local /24, excluding self and broadcast',()=>{
    expect(privateIPv4(undefined)).toBe(false)
    expect(privateIPv4('192.168.1.1/path')).toBe(false)
    expect(privateIPv4('8.8.8.8')).toBe(false)
    const hosts=scanAddresses('10.20.3.4',16)
    expect(hosts).toHaveLength(253)
    expect(hosts[0]).toBe('10.20.3.1');expect(hosts.at(-1)).toBe('10.20.3.254')
    expect(hosts).not.toContain('10.20.3.4')
    expect(scanAddresses('192.168.1.6',30)).toEqual(['192.168.1.5'])
    expect(scanAddresses('8.8.8.8',24)).toEqual([])
  })
  const servers:ReturnType<typeof createServer>[]=[]
  afterEach(async()=>{await Promise.all(servers.map(server=>new Promise<void>(resolve=>server.close(()=>resolve()))));servers.length=0})
  it('rejects redirects and oversized/truncated device readings and enforces a deadline',async()=>{
    const server=createServer((req,res)=>{
      if(req.url==='/redirect'){res.writeHead(302,{Location:'/ok'});res.end()}
      else if(req.url==='/large')res.end('123456789')
      else if(req.url==='/hang')return
      else res.end('{}')
    });servers.push(server)
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
    const address=server.address();if(!address||typeof address==='string')throw new Error('Test server unavailable')
    const url=`http://127.0.0.1:${address.port}`
    expect((await readNetworkResource(url+'/ok')).body.toString()).toBe('{}')
    await expect(readNetworkResource(url+'/redirect')).rejects.toThrow('not accepted')
    await expect(readNetworkResource(url+'/large',4)).rejects.toThrow('limit')
    await expect(readNetworkResource(url+'/hang',4,50)).rejects.toThrow('timed out')
  })
})
