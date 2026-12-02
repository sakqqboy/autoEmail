import { describe,expect,it } from 'vitest'
import { collectorEnrollmentInput,collectorSampleInput } from '../../src/modules/network-monitor/network-monitor.collectors.ts'
import { officeIPv4 } from '../../src/modules/network-monitor/network-monitor.types.ts'
import { localProbeFailure,mapLimited,officeRouteCommand,officeRouteMatches,pingCommand,pingReplied } from '../../src/modules/network-monitor/native.ts'
import { parsePrinterTelemetry,printerPercent } from '../../src/modules/network-monitor/telemetry.ts'
import { hpeDevice } from '../../src/modules/network-monitor/hpe-inventory.ts'
describe('central office monitoring boundaries',()=>{
 it('preserves HPE wireless uplink classifications without inferring signal from traffic or missing data',()=>{
  const site={id:'site'},raw={id:'ap',deviceType:'accessPoint',health:'poor',radios:[{utilizationPercent:99}]}
  expect(hpeDevice(site,raw)!.wirelessUplink).toEqual({quality:null,snrDb:null})
  expect(hpeDevice(site,{...raw,uplinkSummary:{signalQuality:'fair',snrInDb:20}})!.wirelessUplink).toEqual({quality:'fair',snrDb:20})
  expect(hpeDevice(site,{...raw,uplinkSummary:{signalQuality:'poor',snrInDb:-1}})!.wirelessUplink).toEqual({quality:'poor',snrDb:-1})
  expect(hpeDevice(site,{...raw,uplinkSummary:{signalQuality:'bad-value',snrInDb:Infinity}})!.wirelessUplink).toEqual({quality:null,snrDb:null})
 })
 const valid={sequence:1,deviceIp:'192.168.1.253',sample:{reachable:true,latencyMs:12,downloadMbps:85.25}}
 it('accepts only bounded single readings and rejects collector-assigned timestamps',()=>{
  expect(collectorSampleInput.safeParse(valid).success).toBe(true)
  for(const patch of [{sequence:0},{sequence:Number.MAX_SAFE_INTEGER+1},{at:'2099-01-01T00:00:00Z'},{samples:[valid.sample]},
   {sample:{...valid.sample,at:'2099-01-01T00:00:00Z'}},{sample:{...valid.sample,latencyMs:null}},
   {sample:{...valid.sample,latencyMs:10001}},{sample:{...valid.sample,downloadMbps:Infinity}}])expect(collectorSampleInput.safeParse({...valid,...patch}).success).toBe(false)
 })
 it('keeps failed latency and speed unknown',()=>{
  expect(collectorSampleInput.safeParse({...valid,sample:{reachable:false,latencyMs:null,downloadMbps:null}}).success).toBe(true)
  expect(collectorSampleInput.safeParse({...valid,sample:{reachable:false,latencyMs:0,downloadMbps:null}}).success).toBe(false)
 })
 it('bounds enrollment identity and rejects extra credentials',()=>{
  const e={enrollmentToken:'a'.repeat(43),deviceIp:'192.168.1.253',hostname:'Office NAS'}
  expect(collectorEnrollmentInput.safeParse(e).success).toBe(true)
  expect(collectorEnrollmentInput.safeParse({...e,password:'unwanted'}).success).toBe(false)
  expect(collectorEnrollmentInput.safeParse({...e,hostname:'bad\nhost'}).success).toBe(false)
 })
 it('accepts only actual hosts in the office subnet',()=>{
  for(const ip of ['192.168.1.1','192.168.1.50','192.168.1.253','192.168.1.254'])expect(officeIPv4(ip)).toBe(true)
  for(const ip of ['192.168.1.0','192.168.1.255','192.168.10.10','127.0.0.1','192.168.1.50;id','192.168.1.999'])expect(officeIPv4(ip)).toBe(false)
 })
 it('distinguishes unknown supplies from empty supplies',()=>{
  for(const value of ['',null,undefined,'UNKNOWN',-1,101])expect(printerPercent(value)).toBeNull()
  expect(printerPercent('0')).toBe(0)
  const r=parsePrinterTelemetry('192.168.1.50',{}, {Supplies:[{Name:'TONER_K',Remaining:''}]},{PaperTrays:[{NameId:'1_TRAY',Remaining:'0'}]}, {})
  expect(r.toner[0]?.percent).toBeNull();expect(r.trays[0]?.percent).toBe(0)
 })
 it('does not interpret local tool permissions or resource exhaustion as a device outage',()=>{
  for(const error of [{code:'ENOENT'},{code:'EACCES'},{code:'EMFILE'},{code:2,stderr:'ping: socket: Operation not permitted'}])expect(localProbeFailure(error)).toBe(true)
  for(const error of [{code:'ECONNREFUSED'},{code:'ETIMEDOUT'},{code:1,stderr:'Destination Host Unreachable'}])expect(localProbeFailure(error)).toBe(false)
 })
 it('uses bounded literal Windows/Linux Ping arguments and only accepts echo TTL replies',()=>{
  expect(pingCommand('win32','192.168.1.50',2500)).toEqual({file:'ping',args:['-4','-n','1','-w','2500','192.168.1.50']})
  expect(pingCommand('linux','192.168.1.50',2500)).toEqual({file:'ping',args:['-n','-c','1','-W','3','192.168.1.50']})
  expect(()=>pingCommand('win32','192.168.1.50;whoami',2500)).toThrow()
  expect(pingReplied('win32','Reply from 192.168.1.50: bytes=32 time<1ms TTL=64')).toBe(true)
  expect(pingReplied('win32','Reply from 192.168.1.1: Destination host unreachable.')).toBe(false)
  expect(pingReplied('linux','64 bytes from 192.168.1.50: icmp_seq=1 ttl=64 time=1 ms')).toBe(true)
 })
 it('requires an exact connected Windows office route on the configured interface',()=>{
  const row={DestinationPrefix:'192.168.1.0/24',InterfaceAlias:'Wi-Fi',ConnectionState:'Connected',State:'Alive'}
  expect(officeRouteMatches('win32',JSON.stringify(row),'Wi-Fi')).toBe(true)
  for(const patch of [{DestinationPrefix:'0.0.0.0/0'},{DestinationPrefix:'10.0.0.0/24'},{InterfaceAlias:'Ethernet'},{ConnectionState:'Disconnected'},{State:'Dead'}])
   expect(officeRouteMatches('win32',JSON.stringify([{...row,...patch}]),'Wi-Fi')).toBe(false)
  const command=officeRouteCommand('win32')!
  expect(command.file).toBe('powershell.exe');expect(command.args.at(-1)).toContain("-DestinationPrefix '192.168.1.0/24'")
  expect(command.args.at(-1)).not.toContain('Wi-Fi')
 })
 it('keeps Linux production route selection on the configured VPN interface',()=>{
  expect(officeRouteCommand('linux')).toEqual({file:'ip',args:['-j','route','get','192.168.1.1']})
  expect(officeRouteMatches('linux','[{"dev":"tcfvpn0"}]','tcfvpn0')).toBe(true)
  expect(officeRouteMatches('linux','[{"dev":"eth0"}]','tcfvpn0')).toBe(false)
  expect(officeRouteMatches('linux','invalid','tcfvpn0')).toBe(false)
 })
 it('bounds native concurrency and preserves result order',async()=>{
  let active=0,peak=0
  const result=await mapLimited([1,2,3,4,5],2,async n=>{active++;peak=Math.max(peak,active);await Promise.resolve();active--;return n*2})
  expect(peak).toBe(2);expect(result).toEqual([2,4,6,8,10])
 })
})
