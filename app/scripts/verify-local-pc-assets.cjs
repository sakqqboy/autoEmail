const {readdirSync,readFileSync,existsSync,writeFileSync,copyFileSync}=require('node:fs')
const {join,resolve,relative}=require('node:path')
const {createHash}=require('node:crypto')
const {execFileSync}=require('node:child_process')
const asar=require('@electron/asar')
const assert=require('node:assert/strict')
const root=resolve(__dirname,'..'),built=join(root,'release','TCF Connect Local')
const installed=join(process.env.LOCALAPPDATA,'Programs','TCF Connect Local')
const output=resolve(root,'../output/pc-assets-0.6.69')
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
let checked=0
function verify(folder){
 for(const entry of readdirSync(folder,{withFileTypes:true})){
  const source=join(folder,entry.name),name=relative(built,source)
  if(name==='Optional Remote Desktop'||name==='Install.bat'||name==='Setup Remote Desktop.cmd')continue
  if(entry.isDirectory()){verify(source);continue}
  const target=join(installed,name)
  assert.ok(existsSync(target),'Missing installed file: '+name)
  assert.equal(hash(target),hash(source),'Installed file differs: '+name)
  checked++
 }
}
verify(built)
const installedAsar=join(installed,'resources','app.asar')
const version=JSON.parse(asar.extractFile(installedAsar,'package.json').toString('utf8')).version
assert.equal(version,require('../package.json').version)
const reader=join(installed,'resources','pc-setup','inventory.ps1')
assert.equal(hash(reader),hash(join(root,'scripts','pc-setup','inventory.ps1')))
const inventory=JSON.parse(execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',reader],{windowsHide:true,timeout:45000,encoding:'utf8'}).replace(/^\uFEFF/,''))
assert.ok(inventory.machine&&inventory.attributes.cpu&&inventory.attributes.ram)
writeFileSync(join(output,'native-inventory.json'),JSON.stringify(inventory,null,2))
writeFileSync(join(output,'installed.json'),JSON.stringify({version,installed,checkedFiles:checked,asarSha256:hash(installedAsar),readerSha256:hash(reader),nativeReadWarnings:inventory.warnings,verifiedAt:new Date().toISOString()},null,2))
if(existsSync(join(root,'out','it-asset-pc-history.png')))copyFileSync(join(root,'out','it-asset-pc-history.png'),join(output,'it-asset-pc-history.png'))
console.log(`PASS: installed Local ${version}, ${checked} identical files, packaged native inventory reader completed.`)
