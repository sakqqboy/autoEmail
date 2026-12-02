import { BrowserWindow } from 'electron'

export interface AssetPdfTable {
  title: string
  headers: string[]
  rows: string[][]
}

const escape = (value: string): string => value
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** Chromium is used deliberately: it shapes Thai vowels and tone marks correctly. */
export async function renderAssetReportPdf(table: AssetPdfTable): Promise<Uint8Array> {
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  try {
    const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><style>
      @page { size: A4 landscape; margin: 12mm; }
      * { box-sizing: border-box; }
      body { margin: 0; color: #14233f; font-family: "IBM Plex Sans Thai", "Noto Sans Thai", "Leelawadee UI", Tahoma, sans-serif; font-size: 9px; }
      h1 { margin: 0 0 3px; color: #172554; font-size: 19px; font-weight: 700; }
      .meta { margin: 0 0 13px; color: #64748b; font-size: 8px; }
      table { width: 100%; border-collapse: collapse; table-layout: fixed; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; }
      th { padding: 7px 8px; color: white; background: #172554; text-align: left; font-size: 8px; }
      td { padding: 6px 8px; border: 1px solid #dbe4ef; vertical-align: top; overflow-wrap: anywhere; }
      tbody tr:nth-child(even) { background: #f7f9fc; }
      .footer { position: fixed; right: 0; bottom: -7mm; color: #7b8798; font-size: 7px; }
    </style></head><body>
      <h1>${escape(table.title)}</h1><p class="meta">Generated ${escape(new Date().toISOString())} · ${table.rows.length.toLocaleString()} rows</p>
      <table><thead><tr>${table.headers.map((header) => `<th>${escape(header)}</th>`).join('')}</tr></thead>
      <tbody>${table.rows.map((row) => `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <span class="footer">TCF ASSET · ${escape(table.title)}</span>
    </body></html>`
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    await window.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
    return await window.webContents.printToPDF({ printBackground: true, landscape: true, pageSize: 'A4', margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 } })
  } finally {
    window.destroy()
  }
}
