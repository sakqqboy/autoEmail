import { readFile, writeFile, mkdir, cp, mkdtemp, stat, readdir } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createPrivateKey, createPublicKey } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { consolePackageFiles } from './console-package-files.mjs'
import { createConsolePatch } from './make-console-patch.mjs'
import { fileHash, planConsolePatch, stageConsolePatch } from '../src/console-patch.mjs'

const root=resolve(import.meta.dirname,'..'), workspace=resolve(root,'..')
const json=async path=>JSON.parse(await readFile(path,'utf8'))
export async function sourceForConsolePatch(base, destination) {
  // Preserve the same approved vendor set as the installed release, including HIP.
  await mkdir(destination)
  await cp(join(base.bundle,'vendor'),join(destination,'vendor'),{recursive:true})
  for(const name of consolePackageFiles){
    await mkdir(dirname(join(destination,name)),{recursive:true})
    await cp(join(root,name),join(destination,name))
  }
  return destination
}
export async function officePatchBases(scratch) {
  const base=await json(join(workspace,'output/data-service-console-1.8.5/latest-production.json'))
  const previous=join(workspace,'output/office-local-data-1.8.6/TCF Office Data 1.8.6')
  const publicKey=await readFile(join(previous,'console-patch-public.pem'),'utf8')
  const plan=await planConsolePatch({installRoot:base.bundle,envelope:await json(join(previous,'patch.json')),publicKey})
  const bundle=join(scratch,'1.8.6')
  await stageConsolePatch(plan,bundle)
  return [base,{bundle,version:plan.patch.version}]
}
if(import.meta.main){
  const {version}=await json(join(root,'package.json')), lock=await json(join(root,'runtime.lock.json'))
  if(await fileHash(process.execPath)!==lock.sha256) throw Error('Build with the pinned Windows runtime.')
  const scratch=await mkdtemp(join(tmpdir(),'tcf-console-release-'))
  const inputs=process.argv.slice(2)
  const bootstrapReleases=['1.8.7','1.8.8','1.8.9']
  if(!inputs.length && !bootstrapReleases.includes(version)) throw Error('Supply the previous release baseline.json as the build argument.')
  const bases=inputs.length?await Promise.all(inputs.map(json)):await officePatchBases(scratch)
  if(!inputs.length) {
    for(const prior of bootstrapReleases.slice(0,bootstrapReleases.indexOf(version))) {
      bases.push(await json(join(workspace,'output','console-production-update-'+prior,'baseline.json')))
    }
  }
  const staged=await sourceForConsolePatch(bases[0],join(scratch,'source'))
  const privateKey=createPrivateKey(await readFile(join(process.env.LOCALAPPDATA,'TCF Data Service Patch Signing/console-production-private.pem')))
  const publicKey=createPublicKey(privateKey).export({format:'pem',type:'spki'})
  if(publicKey.trim()!==(await readFile(join(root,'console-production-public.pem'),'utf8')).trim())throw Error('Incorrect Production signing key.')
  const envelope=await createConsolePatch({bases,version,channel:'console-production',sourceRoot:staged,privateKey,publicKey})
  const plans=await Promise.all(bases.map(base=>planConsolePatch({installRoot:base.bundle,envelope,publicKey})))
  const out=join(workspace,'output','console-production-update-'+version)
  await mkdir(out)
  const bundle=join(out,'delivery'), installed=join(out,'verified-baseline')
  await stageConsolePatch(plans[0],installed)
  await writeFile(join(out,'baseline.json'),JSON.stringify({version,bundle:installed},null,2))
  const helpers=['Apply Console Patch.ps1','runtime.lock.json','src/console-patch.mjs','src/patch-format.mjs','src/target.mjs',
    'src/dev-gateway-client.mjs','scripts/apply-console-patch.mjs','scripts/console-patch-lifecycle.mjs','scripts/console-patch-windows.ps1','scripts/console-startup.ps1']
  for(const name of helpers){await mkdir(dirname(join(bundle,name)),{recursive:true});await cp(join(root,name),join(bundle,name))}
  await writeFile(join(bundle,'edition.json'),JSON.stringify({edition:'production',enableAutomatic:true}))
  await writeFile(join(bundle,'patch.json'),JSON.stringify(envelope))
  await writeFile(join(bundle,'console-patch-public.pem'),publicKey)
  await writeFile(join(bundle,'Update Data Service.cmd'), '@echo off\r\ncd /d "%~dp0"\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Update Data Service.ps1"\r\nif errorlevel 1 pause\r\n')
  await writeFile(join(bundle,'Update Data Service.ps1'),`$ErrorActionPreference='Stop'
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if(!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
    $shell=Join-Path $PSHOME 'powershell.exe'
    $name='"'+$PSCommandPath+'"'
    $child=Start-Process $shell -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$name) -Verb RunAs -Wait -PassThru
    exit $child.ExitCode
}
& (Join-Path $PSScriptRoot 'Apply Console Patch.ps1')
`)
  const archive=join(out,'tcf-data-service-'+version+'-production-console.zip')
  const seven=join(workspace,'app/node_modules/7zip-bin/win/x64/7za.exe')
  execFileSync(seven,['a','-tzip','-mx=5',archive,'.'],{cwd:bundle,windowsHide:true,stdio:'ignore'})
  execFileSync(seven,['t',archive],{windowsHide:true,stdio:'ignore'})
  const result={version,bases:bases.map(b=>b.version),archive,bytes:(await stat(archive)).size,sha256:await fileHash(archive)}
  if(bootstrapReleases.includes(version)){
    const nsisRoot=join(process.env.LOCALAPPDATA,'electron-builder/Cache/nsis')
    const compilerVersion=(await readdir(nsisRoot)).filter(n=>/^nsis-\d/.test(n)).sort().pop()
    result.setup=join(out,'TCF-Data-Service-'+version+'-Update.exe')
    execFileSync(join(nsisRoot,compilerVersion,'makensis.exe'),['/V2','/DSETUP='+result.setup,'/DBUNDLE='+bundle,'/DVERSION='+version,join(root,'scripts/console-update-installer.nsi')],{windowsHide:true,stdio:'inherit'})
    result.setupSha256=await fileHash(result.setup)
  }
  await writeFile(join(out,'release.json'),JSON.stringify(result,null,2))
  console.log(JSON.stringify(result))
}
