import type { Api } from './index'
import type { DesktopBackgroundBridge } from '../shared/computerUpdates'

declare global {
  interface Window {
    api: Api
    desktopBackground?: DesktopBackgroundBridge
  }
}

export {}
