const { createReadStream } = require('node:fs')
const { mkdir, copyFile } = require('node:fs/promises')
const { join } = require('node:path')
const { homedir } = require('node:os')
const { createHash } = require('node:crypto')
const manifest = require('./pc-setup/installers.json')
async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex').toUpperCase()
}
async function main() {
  const dir = join(__dirname,'pc-setup','media')
  await mkdir(dir,{recursive:true})
  for (const {file,sha256} of Object.values(manifest)) {
    const target = join(dir,file)
    if (await digest(target).catch(()=>null) === sha256) continue
    const source = join(process.env.TCF_PC_INSTALLERS || join(homedir(),'Desktop','programLn'),file)
    if (await digest(source) !== sha256) throw new Error('Installer differs from approved media: ' + file)
    await copyFile(source,target)
  }
}
main().catch(error=>{ console.error(error.message); process.exitCode = 1 })
