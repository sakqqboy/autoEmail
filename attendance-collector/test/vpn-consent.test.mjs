import test from 'node:test';import assert from 'node:assert/strict';
import {createVpnConsent,createConsentPrompt,vpnConsentText} from '../src/vpn-consent.mjs';

function setup(overrides={}){
 const calls=[];let route=false;
 const profile={available:true,connected:false,online:true,officeLan:false,networkKey:'network-A',needsUsername:false};
 const deps={readRoute:async()=>route,inspect:async()=>({...profile}),prompt:async()=>({accepted:true}),provision:async()=>{calls.push('provision');return {credential:'fixture',psk:'fixture'};},connect:async input=>{calls.push(input);route=true;return {ok:true};},...overrides};
 return {calls,profile,gate:createVpnConsent(deps),setRoute:value=>{route=value;}};
}
test('office LAN or an already connected usable VPN proceeds without a consent window or connect call',async()=>{
 const fixture=setup({prompt:()=>{throw Error('must not prompt');}});fixture.setRoute(true);await fixture.gate.ensure();assert.deepEqual(fixture.calls,[]);
});
test('a hotspot is treated as outside the office and decline never fetches provisioning or connects',async()=>{
 const fixture=setup({prompt:async request=>{assert.match(request.message,/ไม่ได้เชื่อมต่อเครือข่ายออฟฟิศ/);return {accepted:false};}});
 await assert.rejects(fixture.gate.ensure(),/ไม่ยินยอม/);assert.deepEqual(fixture.calls,[]);assert.equal(fixture.gate.busy,false);
});
test('existing profile requires one current approval for one connection attempt',async()=>{
 const fixture=setup();await fixture.gate.ensure();assert.equal(fixture.calls.length,1);assert.equal(fixture.calls[0].consent.accepted,true);assert.equal(fixture.calls[0].consent.install,false);assert.equal(fixture.calls[0].provisioning,undefined);
});
test('missing profile shows install-and-connect consent and provisions only after approval',async()=>{
 const fixture=setup({prompt:async request=>{assert.match(request.message,/ยังไม่ได้ติดตั้ง/);assert.match(request.accept,/ติดตั้งและเชื่อมต่อ/);return {accepted:true,username:'vpn-user'};}});fixture.profile.available=false;fixture.profile.needsUsername=true;
 await fixture.gate.ensure();assert.equal(fixture.calls[0],'provision');assert.equal(fixture.calls[1].consent.install,true);assert.equal(fixture.calls[1].username,'vpn-user');
});
test('missing username, offline state and connected-but-conflicting VPN cannot dial',async()=>{
 const missing=setup();missing.profile.available=false;missing.profile.needsUsername=true;await assert.rejects(missing.gate.ensure(),/ชื่อผู้ใช้/);assert.deepEqual(missing.calls,[]);
 for(const change of [{online:false},{connected:true},{officeLan:true}]){const f=setup({prompt:()=>{throw Error('unexpected prompt');}});Object.assign(f.profile,change);await assert.rejects(f.gate.ensure());assert.deepEqual(f.calls,[]);}
});
test('network or profile changes while approval is open require a new user action',async()=>{
 for(const change of [{networkKey:'network-B'},{available:false},{connected:true},{online:false},{officeLan:true}]){
  let reads=0;const f=setup({inspect:async()=>++reads===1?{...f.profile}:{...f.profile,...change}});await assert.rejects(f.gate.ensure(),/เปลี่ยนไป/);assert.deepEqual(f.calls,[]);
 }
 const f=setup({prompt:async()=>{f.setRoute(true);return {accepted:true};}});await f.gate.ensure();assert.deepEqual(f.calls,[]);
});
test('overlapping refreshes share one prompt; failure never retries and requires a new approval',async()=>{
 let release,asks=0,connects=0;
 const f=setup({prompt:()=>{asks++;return new Promise(r=>{release=r;});},connect:async()=>{connects++;return {ok:false,message:'Connection failed'};}});
 const a=f.gate.ensure(),b=f.gate.ensure();assert.equal(a,b);await new Promise(setImmediate);release({accepted:true});await assert.rejects(a,/Connection failed/);assert.equal(asks,1);assert.equal(connects,1);
 const c=f.gate.ensure();await new Promise(setImmediate);release({accepted:false});await assert.rejects(c,/ไม่ยินยอม/);assert.equal(asks,2);assert.equal(connects,1);
});
test('dialog rejects stale replies and treats Escape, close and expiry as refusal',async()=>{
 let shown=0,hidden=0;const prompt=createConsentPrompt({show:()=>shown++,hide:()=>hidden++,timeoutMs:15});
 const a=prompt.ask({id:'first'});assert.throws(()=>prompt.answer({id:'wrong',accepted:true}),/expired/);prompt.cancel();assert.equal((await a).accepted,false);
 const b=prompt.ask({id:'second'});assert.equal((await b).accepted,false);assert.equal(shown,2);assert.equal(hidden,2);assert.throws(()=>prompt.answer({id:'second',accepted:true}),/expired/);
 const c=prompt.ask({id:'third'});prompt.answer({id:'third',accepted:true,username:'test'});assert.deepEqual(await c,{accepted:true,username:'test'});
});
test('existing profile accepts an explicitly entered VPN username when Windows credentials are missing',async()=>{
 const f=setup({prompt:async()=>({accepted:true,username:'replacement-user'})});await f.gate.ensure();assert.equal(f.calls[0],'provision');assert.equal(f.calls[1].username,'replacement-user');
 assert.notEqual(vpnConsentText({available:false}).accept,vpnConsentText({available:true}).accept);
});
