import { beforeAll,afterAll,expect,it } from 'vitest'
import { mkdir,mkdtemp,writeFile,rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { freshDatabase } from '../support/db.ts'
import { person,startServer,type TestServer } from '../support/server.ts'
import { createSecretVault } from '../../src/common/secret-vault.ts'
let server: TestServer
let directory: string
beforeAll(async()=>{
  await freshDatabase()
  directory=await mkdtemp(join(tmpdir(),'pc-setup-test-'))
  const key=join(directory,'key')
  const data=Object.fromEntries(['IT','Manager','Accounting','HR','Audit','Legal'].map(d=>[d,{server:'test-only',nas:'test-only'}]))
  await writeFile(join(directory,'pc-setup.sealed'),await createSecretVault(key).seal(JSON.stringify({...data,wifi:'fixture'})))
  server=await startServer({CONFIG_SECRET_KEY_FILE:key,CLIENT_RELEASE_DIR:directory})
  server.directory.set([person({tcgUserId:'u-pcit',department:'IT Department'}),person({tcgUserId:'u-pchr',department:'HR Department'})],'u-pcit')
})
afterAll(async()=>{await server?.close(); if(directory) await rm(directory,{recursive:true})})
const prepare=(department:string,employee:string,token='t-pcit')=>server.call('/pc-setup/prepare',{token,method:'POST',body:{department,employee,workstation:'TEST-PC'}})
it('serves optional media only to an authenticated IT operator',async()=>{
  const fixture=Buffer.from('PC installer fixture'),digest=createHash('sha256').update(fixture).digest('hex').toUpperCase()
  await mkdir(join(directory,'pc-setup-media'))
  await writeFile(join(directory,'pc-setup-media',digest),fixture)
  const url=server.url+'/api/v1/pc-setup/media/'+digest
  expect((await fetch(url)).status).toBe(401)
  expect((await fetch(url,{headers:{Authorization:'Bearer t-pchr'}})).status).toBe(403)
  const response=await fetch(url,{headers:{Authorization:'Bearer t-pcit'}})
  expect(response.status).toBe(200)
  expect(Buffer.from(await response.arrayBuffer())).toEqual(fixture)
})
it('restricts provisioning to IT and reserves one shared slot per employee and machine on retry',async()=>{
  expect((await prepare('HR','one','t-pchr')).status).toBe(403)
  const [a,b,c]=await Promise.all([prepare('Accounting','one'),prepare('Accounting','one'),prepare('HR','two')])
  for(const result of [a,b,c]) {expect(result.status,JSON.stringify(result.body)).toBe(200);expect(result.headers.get('Cache-Control')).toBe('no-store')}
  const user=(r:typeof a)=>(r.body.data as {nasUser:string}).nasUser
  expect(user(a)).toBe(user(b)); expect(new Set([user(a),user(c)])).toEqual(new Set(['act-01','act-02']))
  expect((await prepare('Audit','three')).body.data).toMatchObject({nasUser:'act-03'})
  for(let n=1;n<=10;n++) expect((await prepare(n%2?'Manager':'IT','m'+n)).body.data).toMatchObject({nasUser:'md-'+String(n).padStart(2,'0')})
  expect((await prepare('IT','extra')).status).toBe(409)
})
