/**
 * Builds the application icon from the artwork.
 *
 *   npm run icon
 *
 * The source is a single large PNG. Windows wants a .ico holding several
 * sizes, because it picks a different one for the taskbar, the Alt-Tab list,
 * the desktop and the file listing — and letting Windows shrink one big image
 * for all of them gives a soft, muddy result at 16 and 32 pixels.
 *
 * The resizing is done by Chromium, through Electron's own nativeImage, which
 * is already installed. No image library is added for this.
 *
 * Every size is stored as PNG inside the .ico. That is legal from Windows
 * Vista onwards and it is what keeps the transparent edges correct: the
 * alternative, a raw DIB, would need the alpha un-premultiplied by hand and
 * gets a dark fringe if that is done even slightly wrong.
 */

const { join } = require('node:path')
const { writeFileSync, readFileSync } = require('node:fs')
const { app, nativeImage } = require('electron')

const root = join(__dirname, '..')
const source = join(root, 'build', 'icon-source.png')

/** The sizes Windows actually asks for. 256 is what the .ico is judged by. */
const SIZES = [16, 24, 32, 48, 64, 128, 256]

/** CRC-32, for the PNG chunks. Six lines beats a dependency. */
function crc32(buf) {
  const table = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  let crc = 0xffffffff
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Wraps the PNGs in an ICO container.
 *
 * Header, then one 16-byte directory entry per size, then the images. A
 * width or height byte of 0 means 256 — the field is one byte, so that is
 * how the format spells its own largest size.
 */
function buildIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // 1 = icon
  header.writeUInt16LE(images.length, 4)

  const directory = Buffer.alloc(16 * images.length)
  let offset = header.length + directory.length

  images.forEach(({ size, data }, index) => {
    const at = index * 16
    directory[at] = size >= 256 ? 0 : size
    directory[at + 1] = size >= 256 ? 0 : size
    directory[at + 2] = 0 // palette size: none, it is a true-colour image
    directory[at + 3] = 0 // reserved
    directory.writeUInt16LE(1, at + 4) // colour planes
    directory.writeUInt16LE(32, at + 6) // bits per pixel
    directory.writeUInt32LE(data.length, at + 8)
    directory.writeUInt32LE(offset, at + 12)
    offset += data.length
  })

  return Buffer.concat([header, directory, ...images.map((i) => i.data)])
}

/** Guards against a silently wrong PNG — a truncated icon is hard to notice. */
function pngSize(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG')
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

app.whenReady().then(() => {
  const report = []
  const say = (line) => {
    report.push(line)
    console.log(line)
  }

  try {
    const original = nativeImage.createFromPath(source)
    if (original.isEmpty()) throw new Error(`could not read ${source}`)

    const { width, height } = original.getSize()
    say(`source ${width}x${height}`)
    if (width !== height) {
      say(`  note: the artwork is not square, so Windows will see it letterboxed`)
    }

    const images = SIZES.map((size) => {
      // 'best' is Lanczos rather than the default box filter. At 16 pixels the
      // difference between the two is the difference between a readable mark
      // and a grey smudge.
      const data = original.resize({ width: size, height: size, quality: 'best' }).toPNG()
      const actual = pngSize(data)
      if (actual.width !== size || actual.height !== size) {
        throw new Error(`resize to ${size} produced ${actual.width}x${actual.height}`)
      }
      return { size, data }
    })

    const ico = buildIco(images)
    writeFileSync(join(root, 'build', 'icon.ico'), ico)
    say(
      `build/icon.ico  ${(ico.length / 1024).toFixed(1)} KB  ` +
        `[${images.map((i) => i.size).join(', ')}]`
    )

    // A plain 256px PNG as well: Electron's window icon takes a PNG, and it is
    // the friendlier format to look at when checking the artwork.
    const png = original.resize({ width: 256, height: 256, quality: 'best' }).toPNG()
    writeFileSync(join(root, 'build', 'icon.png'), png)
    say(`build/icon.png  ${(png.length / 1024).toFixed(1)} KB  256x256`)

    say('OK')
  } catch (error) {
    say(`FAILED: ${error.message}`)
  }

  writeFileSync(join(root, 'build', '.icon-report.txt'), report.join('\n') + '\n')
  app.exit(report.includes('OK') ? 0 : 1)
})
