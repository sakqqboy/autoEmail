/** Visual smoke test for the employee-directory module with isolated sample data. */
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')
const profile = mkdtempSync(join(tmpdir(), 'tcf-connect-directory-smoke-'))
const shot = join(root, 'out', 'employee-directory-smoke.png')
const reviewShot = join(root, 'out', 'employee-directory-review-smoke.png')
const editorShot = join(root, 'out', 'employee-directory-editor-smoke.png')
app.setPath('userData', profile)
require(join(root, 'out', 'main', 'index.js'))

app.whenReady().then(async () => {
  await new Promise((done) => setTimeout(done, 800))
  const database = new DatabaseSync(join(profile, 'tcf-connect.sqlite3'))
  database.exec('PRAGMA foreign_keys = ON;')
  const now = new Date().toISOString()
  database.prepare("INSERT INTO employee_sync_runs (id, source_id, status, started_at, completed_at, received_count, inserted_count, resolved_assignment_count, partial_assignment_count, unresolved_assignment_count) VALUES ('smoke-run', 'source_tcg_workspace', 'SUCCESS', ?, ?, 3, 3, 1, 1, 1)").run(now, now)
  const insertEmployee = database.prepare("INSERT INTO employees (id, source_id, external_id, employee_code, full_name, first_name, last_name, nickname, email, email_normalized, status, employment_status, last_synced_at, seen_in_sync_run_id, is_active, source_snapshot_json) VALUES (?, 'source_tcg_workspace', ?, ?, ?, ?, ?, ?, ?, ?, 'Active', 'Permanent', ?, 'smoke-run', 1, '{}')")
  insertEmployee.run('smoke-1', 'source-1', '5002', 'Surasak Nakngam', 'Surasak', 'Nakngam', 'Sak', 'surasak@example.com', 'surasak@example.com', now)
  insertEmployee.run('smoke-2', 'source-2', 'L001', 'Legal Employee', 'Legal', 'Employee', null, 'legal@example.com', 'legal@example.com', now)
  insertEmployee.run('smoke-3', 'source-3', 'A001', 'Unmapped Employee', 'Unmapped', 'Employee', null, 'unmapped@example.com', 'unmapped@example.com', now)
  const insertAssignment = database.prepare("INSERT INTO employee_assignments (id, employee_id, organization_unit_id, position_id, assignment_type, assignment_source, resolution_status, external_entity_id, external_department, external_position, is_active) VALUES (?, ?, ?, ?, 'PRIMARY', 'API', ?, ?, ?, ?, 1)")
  insertAssignment.run('assignment-1', 'smoke-1', 'org_tcf_it_team', 'position_senior', 'RESOLVED', 'entity_tcf', 'IT', 'Senior')
  insertAssignment.run('assignment-2', 'smoke-2', 'org_tcf_legal', 'position_assistant_senior', 'PARTIAL', 'entity_tcflegal', 'Unknown Legal Unit', 'Assistant Senior')
  insertAssignment.run('assignment-3', 'smoke-3', 'org_tcf_group', 'position_staff', 'UNRESOLVED', 'unknown', 'Unknown', 'Unknown')
  database.close()

  const window = BrowserWindow.getAllWindows()[0]
  try {
    await window.webContents.executeJavaScript(`
      (() => {
        const clickText = (text) => {
          const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes(text))
          if (!button) throw new Error('button not found: ' + text)
          button.click()
        }
        clickText('HR')
      })()
    `)
    await new Promise((done) => setTimeout(done, 150))
    await window.webContents.executeJavaScript(`
      (() => {
        const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes('Employee Directory'))
        if (!button) throw new Error('Employee Directory tool not found')
        button.click()
      })()
    `)
    await new Promise((done) => setTimeout(done, 500))
    const report = await window.webContents.executeJavaScript(`({
      title: document.querySelector('.directory-title-row h1')?.textContent,
      rows: document.querySelectorAll('.directory-table tbody tr').length,
      tabs: [...document.querySelectorAll('.directory-tab')].map((node) => node.textContent.trim())
    })`)
    writeFileSync(shot, (await window.webContents.capturePage()).toPNG())
    if (report.title !== 'Employee Directory' || report.rows !== 3 || report.tabs.length !== 3) {
      throw new Error(JSON.stringify(report))
    }
    await window.webContents.executeJavaScript(`
      [...document.querySelectorAll('.directory-tab')]
        .find((item) => item.textContent.includes('Needs review')).click()
    `)
    await new Promise((done) => setTimeout(done, 100))
    const reviewRows = await window.webContents.executeJavaScript(
      "document.querySelectorAll('.review-row').length"
    )
    writeFileSync(reviewShot, (await window.webContents.capturePage()).toPNG())
    if (reviewRows !== 2) throw new Error(`review rows were ${reviewRows}`)

    await window.webContents.executeJavaScript("document.querySelector('.review-row').click()")
    await new Promise((done) => setTimeout(done, 100))
    const editorName = await window.webContents.executeJavaScript(
      "document.querySelector('.employee-editor h2')?.textContent"
    )
    writeFileSync(editorShot, (await window.webContents.capturePage()).toPNG())
    if (!editorName) throw new Error('employee editor did not open')

    console.log(JSON.stringify(report))
    console.log('screenshot:', shot)
    console.log('review rows:', reviewRows)
    console.log('editor employee:', editorName)
    console.log('EMPLOYEE DIRECTORY SMOKE TEST PASSED')
    for (const openWindow of BrowserWindow.getAllWindows()) openWindow.destroy()
    app.quit()
  } catch (error) {
    console.error('EMPLOYEE DIRECTORY SMOKE TEST FAILED:', error)
    app.exit(1)
  }
})
