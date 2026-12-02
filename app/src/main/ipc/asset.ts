import { networkDataSource } from '../network-monitor/data-source'
import { requireOfficeFile, requireOfficeHost } from '../network-monitor/office-target'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { writeFile } from 'node:fs/promises'
import type { AssetConnection, AssetExportRequest, AssetFailure, AssetHealth, AssetRequest } from '../../shared/asset'
import type { IpcResult } from '../../shared/types'
import { AssetApiError, assetApiUrl, connect, exportFromRenderer, getHealth, recordPdfExport, reportForPdf, requestFromRenderer } from '../api/tcf-asset'
import { renderAssetReportPdf } from '../report/asset-pdf'
import { toAppError } from './result'
import { requireProgramAccess } from '../auth/program-access'
import { requireSignedIn } from '../auth/session'
import { localDeviceRoute, usesLocalDeviceServer } from '../network-monitor/local-office-device'
import type { NetworkDevice } from '../../shared/networkMonitor'

/**
 * The bridge to the stores API: thin on purpose.
 *
 * Every handler does one call and hands back the contract's answer. No rule
 * lives here — the rules are on the server, where they are checked once for
 * every client rather than once per screen.
 *
 * A failure keeps its code and its traceId in `detail`, because that is what
 * the "Copy details for IT" button on the error screen sends on (spec §7.4).
 */
export function registerAssetHandlers(): void {
  ipcMain.handle('asset:health', async (): Promise<IpcResult<AssetHealth>> => {
    try {
      return { ok: true, value: await getHealth() }
    } catch (error) {
      return { ok: false, error: assetError(error, 'The stores server could not be reached.') }
    }
  })

  ipcMain.handle('asset:connect', async (): Promise<IpcResult<AssetConnection>> => {
    try {
      await requireOfficeHost(new URL(assetApiUrl()).hostname)
      return { ok: true, value: await connect() }
    } catch (error) {
      return { ok: false, error: assetError(error, 'The stores could not be opened.') }
    }
  })

  ipcMain.handle('asset:address', (): IpcResult<string> => ({ ok: true, value: assetApiUrl() }))

  /**
   * One call the screens asked for. The path is theirs to build and the main
   * process's to allow: `requestFromRenderer` checks it against the list of
   * endpoints TCF Connect offers before anything is sent, and attaches the
   * token the renderer never sees.
   */
  ipcMain.handle('asset:request', async (_event, request: AssetRequest): Promise<IpcResult<unknown>> => {
    try {
      const check = request.method === 'POST' && /^\/network-monitor\/devices\/(\d+)\/check$/.exec(request.path)
      if (check && !networkDataSource(assetApiUrl()).readOnly && usesLocalDeviceServer()) {
        const session = requireSignedIn()
        await requireProgramAccess('network-monitor', true)
        const rows = await requestFromRenderer<NetworkDevice[]>({ path: '/network-monitor' })
        const target = rows.find(row => row.id === Number(check[1]) && row.enabled)
        if (!target || requireSignedIn().signedInAt !== session.signedInAt) throw new Error('The device or session has changed.')
        const route = await localDeviceRoute(target.ip)
        if (requireSignedIn().signedInAt !== session.signedInAt) throw new Error('Please sign in again.')
        return { ok: true, value: await requestFromRenderer(request, undefined, route) }
      }
      return { ok: true, value: await requestFromRenderer(request) }
    } catch (error) {
      return { ok: false, error: assetError(error, 'The stores server could not answer that.') }
    }
  })

  ipcMain.handle('asset:export', async (event, request: AssetExportRequest): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string }>> => {
    try {
      const pdfTable = request.format === 'pdf' ? await reportForPdf(request) : null
      const report = pdfTable
        ? { bytes: await renderAssetReportPdf(pdfTable), filename: `${request.suggestedName}.pdf` }
        : await exportFromRenderer(request)
      const owner = BrowserWindow.fromWebContents(event.sender)
      const options = {
        title: 'Save asset report',
        defaultPath: report.filename,
        filters: [{ name: request.format.toUpperCase(), extensions: [request.format] }]
      }
      const chosen = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options)
      if (chosen.canceled || !chosen.filePath) return { ok: true, value: { canceled: true } }
      await requireOfficeFile(chosen.filePath)
      await writeFile(chosen.filePath, report.bytes)
      if (pdfTable) await recordPdfExport(request, pdfTable.rows.length)
      return { ok: true, value: { canceled: false, path: chosen.filePath } }
    } catch (error) {
      return { ok: false, error: assetError(error, 'The report could not be saved.') }
    }
  })
}

/**
 * An API failure as the screens read it. The operator sees `message`; the
 * details line is what they copy for IT, and it is the only place the code and
 * the traceId appear.
 */
function assetError(error: unknown, fallback: string): { message: string; detail?: string } {
  if (error instanceof AssetApiError) {
    const failure: AssetFailure = error.failure
    const extra = failure.details?.map((detail) => detail.message).join('; ')
    return {
      message: failure.message,
      detail: [failure.code, failure.traceId ? `trace ${failure.traceId}` : '', extra ?? '']
        .filter(Boolean)
        .join(' · ')
    }
  }
  return toAppError(error, fallback)
}
