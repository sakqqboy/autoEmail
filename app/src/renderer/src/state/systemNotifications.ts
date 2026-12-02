import type { SystemNoticeKind } from '@shared/systemNotifications'

/** The main process supplies fixed text and checks the signed-in session. */
export function notifySystem(kind: SystemNoticeKind): void {
  void window.desktopBackground?.notify(kind).catch(() => undefined)
}
