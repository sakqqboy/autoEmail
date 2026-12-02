import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Serves the interface on its own, for looking at a screen in an ordinary
 * browser tab — VS Code's Simple Browser, for example.
 *
 * This is a preview of the UI only. There is no Electron process behind it, so
 * the file dialogs, the matching engine and the mail server are all stand-ins
 * (see `src/renderer/src/dev/browserApi.ts`). Real files and real email need
 * the real application.
 */
export default defineConfig({
  root: 'src/renderer',
  resolve: {
    alias: {
      '@renderer': resolve('src/renderer/src'),
      '@shared': resolve('src/shared')
    }
  },
  plugins: [react()],
  server: {
    port: 5199,
    strictPort: true,
    // VS Code's Simple Browser loads the page through its own host, so the
    // dev server has to accept it rather than only localhost.
    host: '127.0.0.1'
  }
})
