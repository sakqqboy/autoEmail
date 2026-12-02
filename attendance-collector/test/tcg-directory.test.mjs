import test from 'node:test';import assert from 'node:assert/strict';
import {readMissingEmployees} from '../src/tcg-directory.mjs';
const employee=(device,extra={})=>({id:'emp_'+device,eid:'TH'+device,name:'Employee '+device,status:'Active',deviceUserId:device,...extra});
test('reads only requested profiles, verifies fresh exact binding, and strips private fields',async()=>{
 const urls=[];const result=await readMissingEmployees({ids:['001','002','003'],index:{'001':['emp_001'],'002':['emp_002'],'003':['emp_003'],'999':['emp_999']},token:'fixture',request:async(url,options)=>{
  urls.push(url.href);assert.equal(options.redirect,'error');assert.equal(options.method,undefined);
  const code=url.pathname.split('_').at(-1);return Response.json(employee(code,{deviceUserId:code==='002'?'2':code,password:'private',salary:100}));
 }});
 assert.equal(urls.length,3);assert.ok(urls.every(url=>!url.includes('999')&&url.startsWith('https://tcgworkspace.com/api/items/employees/')));
 assert.deepEqual(result.rows.map(row=>row.deviceUserId).sort(),['001','003']);assert.ok(result.rows.every(row=>!('password'in row)&&!('salary'in row)));
});
test('does not read a full directory or guess an identity when the index has no match',async()=>{
 const result=await readMissingEmployees({ids:['new'],index:{},token:'fixture',request:async()=>{throw Error('Unexpected network request');}});
 assert.equal(result.missingIndex,1);assert.deepEqual(result.rows,[]);
});
test('authorized roster discovery only reads candidate details and still rejects a wrong binding',async()=>{
 const paths=[];const result=await readMissingEmployees({ids:['004'],index:{},token:'fixture',allowRosterDiscovery:true,request:async url=>{
  paths.push(url.pathname);if(url.pathname==='/api/employees')return Response.json({data:[employee('004'),employee('999')]});return Response.json(employee('004',{deviceUserId:'different'}));
 }});
 assert.deepEqual(paths,['/api/employees','/api/items/employees/emp_004']);assert.deepEqual(result.rows,[]);
});
test('authentication failure aborts metadata reads; denied profiles never become matches',async()=>{
 await assert.rejects(readMissingEmployees({ids:['001'],index:{'001':['emp_001']},token:'fixture',request:async()=>new Response('',{status:401})}),/sign-in expired/);
 const denied=await readMissingEmployees({ids:['001'],index:{'001':['emp_001']},token:'fixture',request:async()=>new Response('',{status:403})});assert.equal(denied.denied,1);assert.deepEqual(denied.rows,[]);
});
