import { beforeEach, describe, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: Object.assign(vi.fn(), {
  [Symbol.for('nodejs.util.promisify.custom')]: fixture.run
}) }))
import { readWindowsRouteSnapshot } from '../../src/modules/network-monitor/windows-route-reader.ts'
beforeEach(() => fixture.run.mockReset())
describe('Windows route reader under process pressure', () => {
  it('uses the native snapshot without starting WMI', async () => {
    fixture.run.mockResolvedValue({ stdout: JSON.stringify({routes: [], links: [], adapters: []}) })
    expect(await readWindowsRouteSnapshot('fixture fallback')).toEqual({routes: [], links: [], adapters: []})
    expect(fixture.run).toHaveBeenCalledTimes(1)
    expect(fixture.run.mock.calls[0]?.[0]).toBe('python.exe')
  })
  it('fails closed on timeout and can recover on the next scheduled read without WMI', async () => {
    const timeout = Object.assign(new Error('fixture timeout'), {killed: true})
    fixture.run.mockRejectedValueOnce(timeout).mockResolvedValueOnce({stdout: JSON.stringify({routes: [], links: [], adapters: []})})
    await expect(readWindowsRouteSnapshot('fixture fallback')).rejects.toBe(timeout)
    expect(fixture.run).toHaveBeenCalledTimes(1)
    await expect(readWindowsRouteSnapshot('fixture fallback')).resolves.toMatchObject({routes: []})
    expect(fixture.run.mock.calls.every(call => call[0] === 'python.exe')).toBe(true)
  })
  it('preserves the Windows fallback when Python is unavailable', async () => {
    fixture.run.mockRejectedValueOnce(Object.assign(new Error('missing runtime'), {code: 'ENOENT'}))
      .mockResolvedValueOnce({stdout: JSON.stringify({routes: [], links: [], adapters: []})})
    await expect(readWindowsRouteSnapshot('fixture fallback')).resolves.toMatchObject({routes: []})
    expect(fixture.run).toHaveBeenCalledTimes(2)
    expect(fixture.run.mock.calls[1]?.[0]).toBe('powershell.exe')
    expect(fixture.run.mock.calls[1]?.[1]).toContain('fixture fallback')
  })
})
