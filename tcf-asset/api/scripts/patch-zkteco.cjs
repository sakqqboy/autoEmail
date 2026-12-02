/** Apply the reviewed SDK patch using Node alone, including npm ci --omit=dev. */
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const patch = fs.readFileSync(path.join(root, 'patches', '@graphland+zkteco+0.1.0.patch'), 'utf8').replaceAll('\r\n', '\n')
let target, source, original, before = [], after = [], inHunk = false
const applyHunk = () => {
  if (!inHunk) return
  const previous = before.join('\n'), next = after.join('\n')
  if (source.includes(previous)) source = source.replace(previous, next)
  else if (!source.includes(next)) throw Error('ZK SDK changed; review its patch before installing.')
  before = []; after = []; inHunk = false
}
const save = () => {
  if (!target) return
  applyHunk()
  if (source !== original) fs.writeFileSync(target, source)
}
for (const line of patch.split('\n')) {
  if (line.startsWith('diff --git ')) {
    save()
    const relative = line.match(/ b\/(.+)$/)?.[1]
    if (!/^node_modules\/@graphland\/zkteco\/(?:dist\/transport\/tcp\.js|src\/transport\/tcp\.ts)$/.test(relative || '')) throw Error('Unexpected SDK patch target.')
    target = path.resolve(root, relative)
    if (!target.startsWith(path.join(root, 'node_modules') + path.sep)) throw Error('Invalid SDK patch path.')
    source = fs.readFileSync(target, 'utf8').replaceAll('\r\n', '\n')
    original = source
  } else if (line.startsWith('@@ ')) {
    applyHunk(); inHunk = true
  } else if (inHunk) {
    if (line.startsWith(' ') || line.startsWith('-')) before.push(line.slice(1))
    if (line.startsWith(' ') || line.startsWith('+')) after.push(line.slice(1))
  }
}
save()
console.log('ZK TCP timeout and complete-history fixes are installed.')
