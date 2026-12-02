/**
 * A throwaway SMTP server for exercising a run without touching a real mailbox.
 *
 *   node scripts/fake-smtp.cjs [port]
 *
 * It accepts any sign-in, reports what it receives, and rejects one address on
 * purpose so the failure path gets exercised too. Nothing is delivered
 * anywhere and nothing leaves the machine.
 */
const net = require('node:net')

const port = Number(process.argv[2] || 2525)
/** Any recipient matching this is refused, to produce a real 550. */
const REJECT = /wrong@/i

let received = 0

const server = net.createServer((socket) => {
  let buffer = Buffer.alloc(0)
  let inData = false
  let dataBytes = 0
  let recipient = ''

  const say = (line) => socket.write(line + '\r\n')
  say('220 fake-smtp ready')

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk])

    for (;;) {
      if (inData) {
        // The message ends with CRLF "." CRLF. It can land anywhere, including
        // split across two chunks, so the whole buffer is searched each time
        // rather than just the chunk that arrived.
        const end = buffer.indexOf('\r\n.\r\n')
        if (end === -1) return

        dataBytes += end + 5
        buffer = buffer.subarray(end + 5)
        inData = false
        received += 1
        console.log(`RECEIVED #${received} to=${recipient} bytes=${dataBytes}`)
        dataBytes = 0
        say('250 2.0.0 Ok: queued')
        continue
      }

      const lineEnd = buffer.indexOf('\r\n')
      if (lineEnd === -1) return

      const line = buffer.subarray(0, lineEnd).toString('utf8')
      buffer = buffer.subarray(lineEnd + 2)
      const cmd = line.toUpperCase()

      if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) {
        say('250-fake-smtp')
        say('250-AUTH PLAIN LOGIN')
        say('250 8BITMIME')
      } else if (cmd.startsWith('AUTH')) {
        say('235 2.7.0 Authentication successful')
      } else if (cmd.startsWith('MAIL FROM')) {
        say('250 2.1.0 Ok')
      } else if (cmd.startsWith('RCPT TO')) {
        recipient = line.replace(/^RCPT TO:\s*/i, '').replace(/[<>]/g, '')
        if (REJECT.test(recipient)) {
          console.log(`REJECTED to=${recipient}`)
          say('550 5.1.1 No such user here')
        } else {
          say('250 2.1.5 Ok')
        }
      } else if (cmd.startsWith('DATA')) {
        inData = true
        say('354 End data with <CR><LF>.<CR><LF>')
      } else if (cmd.startsWith('QUIT')) {
        say('221 2.0.0 Bye')
        socket.end()
        return
      } else {
        say('250 2.0.0 Ok')
      }
    }
  })

  socket.on('error', () => {})
})

server.listen(port, '127.0.0.1', () =>
  console.log(`fake smtp listening on 127.0.0.1:${port}`)
)
