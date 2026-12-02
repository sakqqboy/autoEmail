import test from 'node:test';import assert from 'node:assert/strict';import {Runner} from '../src/runner.mjs';
test('a new scan wakes upload immediately while connection failures retain their retry delay',()=>{
 const data={fromDate:'2026-11-16'};const queue={get:key=>data[key],set:(key,value)=>data[key]=value,enqueue(){},stats:()=>({pending:1})};const runner=new Runner({queue,central:{},secret:()=>0});let wakes=0;runner.tick=()=>wakes++;runner.running=true;runner.nextUpload=Date.now()+5000;
 const record={deviceUserId:'001',recordTime:'2026-11-16T08:00:00+07:00'};runner.accept([record]);assert.equal(wakes,1);assert.equal(runner.nextUpload,0);
 runner.uploadError='offline';runner.nextUpload=12345;runner.accept([record]);assert.equal(wakes,1);assert.equal(runner.nextUpload,12345);
});
