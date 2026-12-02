import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme/fonts'
import './theme/global.css'
import { App } from './App'
import { StartupUpdate } from './screens/StartupUpdate'
import { InterfaceFeedback } from './components/InterfaceFeedback'

/**
 * In the real application the preload bridge has already put `window.api` in
 * place before this runs. When it is missing we are in an ordinary browser tab
 * — the `npm run dev:web` preview — so a stand-in is installed instead.
 *
 * The guard is `import.meta.env.DEV`, which the bundler evaluates at build
 * time, so the stand-in is dropped from a production build entirely and can
 * never reach the packaged application.
 */
async function bootstrap(): Promise<void> {
  if (import.meta.env.DEV && !window.api) {
    const { installBrowserApi } = await import('./dev/browserApi')
    installBrowserApi()
  }

  const container = document.getElementById('root')
  if (!container) throw new Error('The application shell is missing its root element.')

  createRoot(container).render(
    <StrictMode>
      {new URLSearchParams(window.location.search).has('startupUpdate') ? <StartupUpdate /> : <App />}
      <InterfaceFeedback />
    </StrictMode>
  )
}

void bootstrap()
