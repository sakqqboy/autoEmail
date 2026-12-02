import { beforeEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), balloon: vi.fn(), notify: vi.fn(), fetch: vi.fn(), session: { user: { id: 'it-a' } } as any }))
vi.mock('electron', () => ({
  app: { quit: vi.fn() }, BrowserWindow: {}, shell: { writeShortcutLink: vi.fn() },
  ipcMain: { handle: (name: string, handler: (...args: any[]) => any) => state.handlers.set(name, handler), removeHandler: (name: string) => state.handlers.delete(name) },
  Menu: { buildFromTemplate: (items: unknown) => items },
  Tray: class { setToolTip() {} setContextMenu() {} on() {} destroy() {} displayBalloon = state.balloon },
  Notification: class { static isSupported() { return true }; constructor(options: unknown) { state.notify(options) }; on() {}; once() {}; show() {}; close() {} }
}))
vi.mock('../src/main/paths', () => ({ appIconPath: () => 'icon.ico' }))
vi.mock('../src/main/auth/session', () => ({ requireSignedIn: () => { if (!state.session) throw Error('Signed out'); return state.session }, readSession: () => state.session }))
vi.mock('../src/main/api/tcf-asset', () => ({ requestFromRenderer: state.fetch }))
import { installBackground } from '../src/main/background'

beforeEach(() => { state.handlers.clear(); vi.clearAllMocks(); state.session = { user: { id: 'it-a' } } })
const fixture = (focused = false) => {
  const mainFrame = {}
  const webContents = { mainFrame, send: vi.fn() }
  const window = { webContents, isVisible: () => focused, isFocused: () => focused, isDestroyed: () => false, isMinimized: () => false, show: vi.fn(), focus: vi.fn() }
  const background = installBackground(window as any)
  return {
    background,
    send: (ids: unknown, sender = webContents) => state.handlers.get('background:computer-notification')!({ sender, senderFrame: mainFrame }, ids),
    notify: (kind: unknown, sender = webContents) => state.handlers.get('background:notification')!({ sender, senderFrame: mainFrame }, kind)
  }
}
describe('desktop computer notifications', () => {
  it('delivers HR pickup text with the employee email and no password', async () => {
    state.fetch.mockResolvedValue({ notify: false, notifyPickup: true, requests: [{ id: 8, employeeName: 'New Employee', emailAddress: 'new@example.invalid', department: 'Accounting', status: 'READY' }] })
    const f = fixture()
    await f.send([8])
    expect(state.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Computer ready for pickup', body: 'The computer prepared for New Employee (new@example.invalid) is ready for pickup. Please collect it from the IT department.' }))
    f.background.dispose()
  })
  it('rejects untrusted frames and invalid IDs before querying any data', async () => {
    const f = fixture()
    await expect(f.send([1], {} as any)).rejects.toThrow('Untrusted')
    await expect(f.send(['1'])).rejects.toThrow('Invalid')
    expect(state.fetch).not.toHaveBeenCalled()
    f.background.dispose()
  })
  it('uses server-authorized names, notifies Windows while focused, and deduplicates', async () => {
    state.fetch.mockResolvedValue({ notify: true, requests: [{ id: 1, employeeName: 'Demo Employee', department: 'IT', status: 'REQUESTED' }] })
    const f = fixture(true)
    await f.send([1]); await f.send([1])
    expect(state.notify).toHaveBeenCalledTimes(1)
    expect(state.notify).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('Demo Employee') }))
    expect(state.balloon).not.toHaveBeenCalled()
    f.background.dispose()
  })
  it('does not notify another department or a session that signed out during the request', async () => {
    const f = fixture()
    state.fetch.mockResolvedValue({ notify: false, requests: [] })
    await f.send([1])
    state.fetch.mockImplementation(async () => { state.session = null; return { notify: true, requests: [{ id: 1, status: 'REQUESTED' }] } })
    await f.send([1])
    expect(state.balloon).not.toHaveBeenCalled(); expect(state.notify).not.toHaveBeenCalled()
    f.background.dispose()
  })
  it('accepts only signed-in, fixed-content system notifications', async () => {
    const f = fixture(true)
    await f.notify('message')
    expect(state.notify).toHaveBeenCalledWith({ title: 'New message', body: 'Open TCF Connect to read your message.', icon: 'icon.ico' })
    expect(() => f.notify('arbitrary text')).toThrow('Invalid notification kind')
    expect(() => f.notify('message', {} as any)).toThrow('Untrusted')
    state.session = null
    expect(() => f.notify('workday')).toThrow('Signed out')
    expect(state.notify).toHaveBeenCalledTimes(1)
    f.background.dispose()
  })
})
