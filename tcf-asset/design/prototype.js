// TCF ASSET — clickable design prototype (Phase 4).
//
// Plain JavaScript on purpose: it has to open by double-clicking the HTML file,
// and nothing here is the product. The product's screens are written in React
// inside TCF Connect from Phase 5, from this design and the API contract.
//
// Everything is driven by the URL hash, so any screen in any state can be
// linked to and captured:  #screen=counts&view=review&state=data&role=DEPT_HEAD
(() => {
  const D = window.DATA
  const I = window.ICONS
  // The department badges: embedded by build-standalone.mjs, else read from TCF Connect in place.
  const art = (name) => window.PORTAL_ART?.[name] ?? `../../app/src/renderer/src/assets/portal/${name}.webp`

  // ── helpers ──────────────────────────────────────────────────────────────

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const ic = (name, size = 18, cls = '') => {
    if (!I[name]) console.error(`icon missing: ${name}`)
    return `<svg class="ta-i ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name] ?? ''}</svg>`
  }
  const num = (value) => Number(value).toLocaleString('en-US')
  const signed = (value) => (value > 0 ? '+' : value < 0 ? '−' : '') + num(Math.abs(value))
  const plural = (count, unit) => `${num(count)} ${unit}${Math.abs(count) === 1 ? '' : unit.endsWith('x') ? 'es' : 's'}`
  const chip = ([label, tone = 'neutral', icon], cls = '') =>
    `<span class="ta-chip ${tone === 'neutral' ? '' : `ta-chip--${tone}`} ${cls}">${icon ? ic(icon, 13) : ''}${esc(label)}</span>`
  const itemBy = (code) => D.items.find((item) => item.code === code)
  const locName = (code) => (D.locations.find(([c]) => c === code) ?? [code, code])[1]
  const stockStatus = (item) =>
    item.qty === 0 ? ['Out of stock', 'danger', 'circle-x'] : item.qty <= item.reorder ? ['Low', 'warn', 'triangle-alert'] : ['In stock', 'ok', 'circle-check']
  const progress = (value, max) =>
    `<div class="progress progress--navy" role="progressbar" aria-valuenow="${value}" aria-valuemin="0" aria-valuemax="${max}"><div class="progress__fill" style="width:${(value / max) * 100}%"></div></div>`
  const btn = (label, { kind = '', icon, go, dialog, disabled, title, small, busy } = {}) =>
    `<button class="ta-btn ${kind ? `ta-btn--${kind}` : ''} ${small ? 'ta-btn--small' : ''} ${busy ? 'is-busy' : ''}" ${go ? `data-go="${go}"` : ''} ${dialog ? `data-dialog="${dialog}"` : ''} ${disabled || busy ? 'disabled' : ''} ${title ? `title="${esc(title)}"` : ''}>${busy ? ic('loader-circle', 16) : icon ? ic(icon, 16) : ''}${esc(label)}</button>`
  const link = (label, go) => `<button class="daily-link" data-go="${go}">${esc(label)} ${ic('arrow-right', 15)}</button>`
  const head = (title, text, actions = '') =>
    `<div class="ta-head"><div><h1>${esc(title)}</h1>${text ? `<p>${text}</p>` : ''}</div>${actions ? `<div class="ta-actions">${actions}</div>` : ''}</div>`
  const fact = (icon, label, value) =>
    `<div class="profile-card__fact"><span class="profile-card__icon">${ic(icon, 20)}</span><div><dt>${esc(label)}</dt><dd>${value}</dd></div></div>`
  const check = (on) => `<span class="ta-check ${on ? 'is-on' : ''}" role="checkbox" aria-checked="${on}">${on ? ic('check', 14) : ''}</span>`
  const toggle = (label, on) => `<span class="ta-toggle ${on ? 'is-on' : ''}" role="switch" aria-checked="${on}"><i></i>${esc(label)}</span>`
  const select = (options, cls = '') => `<select class="ta-select ${cls}">${options.map((o) => `<option>${esc(o)}</option>`).join('')}</select>`
  const FROZEN_TITLE = 'The IT store is frozen for counting until the count is approved.'

  // TCF Connect's five departments (app/src/shared/departments.ts). Each gets its
  // own program, named after it: "<department> ASSET" (decision 1, 2026-09-19).
  const DEPTS = {
    accounting: { short: 'Accounting', name: 'Accounting', tagline: 'Books, payments and financial reporting', store: 'Accounting Store', code: 'WH-ACC', badge: 'accounting', shared: 18, categories: [['General', 'folder', 0]] },
    hr: { short: 'HR', name: 'HR', tagline: 'People, attendance and announcements', store: 'Human Resources Store', code: 'WH-HR', badge: 'hr', shared: 6, categories: [['General', 'folder', 4]] },
    it: { short: 'IT', name: 'IT', tagline: 'Systems, accounts and support', store: 'Information Technology Store', code: 'WH-IT', badge: 'it', shared: 10, categories: [['Email', 'mail', 1], ['Printer', 'printer', 0], ['Internet & Wifi', 'wifi', 0]] },
    legal: { short: 'Legal', name: 'Legal', tagline: 'Contracts, compliance and filings', store: 'Legal Store', code: 'WH-LEGAL', badge: 'legal', shared: 6, categories: [['General', 'folder', 0]] },
    ma: { short: 'M&A', name: 'M & A', tagline: 'Mergers, acquisitions and due diligence', store: 'Mergers & Acquisitions Store', code: 'WH-MA', badge: 'ma', shared: 0, categories: [['General', 'folder', 0]] }
  }
  const MY_DEPT = 'it' // the signed-in person's own department in the sample story
  const deptOf = (s) => DEPTS[s.dept] ?? DEPTS.it
  const programName = (d) => `${d.short} ASSET`
  const isVisitor = (s) => s.viewer === 'visitor'
  const artwork = (label) => window.assetArt(label, { title: false })

  // ── state in the hash ────────────────────────────────────────────────────

  const DEFAULTS = { screen: 'dashboard', view: '', state: 'data', role: 'SYS_ADMIN', frozen: 'yes', dialog: '', item: 'PAPER-A4-80', dept: 'it', viewer: 'member', capture: '' }
  const read = () => {
    const params = new URLSearchParams(location.hash.slice(1))
    return Object.fromEntries(Object.entries(DEFAULTS).map(([key, fallback]) => [key, params.get(key) ?? fallback]))
  }
  const go = (patch) => {
    const next = { ...read(), ...patch }
    location.hash = new URLSearchParams(Object.entries(next).filter(([key, value]) => value !== DEFAULTS[key])).toString()
  }

  const ALL = ['SYS_ADMIN', 'DEPT_HEAD', 'STOCK_KEEPER', 'STAFF', 'AUDITOR']
  const REQUESTERS = ['SYS_ADMIN', 'DEPT_HEAD', 'STOCK_KEEPER', 'STAFF']
  const STOCK_ROLES = ['SYS_ADMIN', 'DEPT_HEAD', 'STOCK_KEEPER', 'AUDITOR']

  // ── the frame: HOME's own top bar, then the module ───────────────────────

  function topbar(s) {
    return `
    <header class="home-topbar"><div class="home-topbar__inner">
      <button class="home-brand" data-go="screen=dashboard">TCF Connect</button>
      <details class="home-navigation"><summary>${ic('menu', 20)}<span>${esc(programName(deptOf(s)))}</span>${ic('chevron-down', 16)}</summary></details>
      <div class="home-account">
        <label class="home-search home-search--bar">${ic('search', 18)}<input type="search" placeholder="Search items, documents or people…"></label>
        <button class="home-notifications" aria-label="Notifications">${ic('bell', 22)}<i class="home-notifications__dot"></i></button>
        <details class="home-profile"><summary><span class="home-avatar">${ic('user', 20)}</span>${ic('chevron-down', 16)}</summary></details>
      </div>
    </div></header>`
  }

  function tabs(s) {
    const visible = (scr) => (isVisitor(s) ? VISITOR_SCREENS.includes(scr.id) : scr.roles.includes(s.role))
    return `<nav class="ta-tabs" aria-label="${esc(programName(deptOf(s)))}">${SCREENS.filter((scr) => !scr.hidden && visible(scr))
      .map((scr) => `<button class="ta-tab" data-go="screen=${scr.id}&view=&dialog=" ${s.screen === scr.id ? 'aria-current="page"' : ''}>${ic(scr.icon, 17)}${esc(scr.label)}${scr.badge ? `<span class="daily-count">${scr.badge}</span>` : ''}</button>`)
      .join('')}</nav>`
  }

  function frozenBanner(s) {
    if (s.frozen !== 'yes' || s.dept !== MY_DEPT || isVisitor(s) || ['settings', 'reports', 'catalogue', 'requisitions'].includes(s.screen)) return ''
    return `<div class="ta-banner" role="status">${ic('snowflake', 20)}<span><strong>The IT store is frozen for counting</strong> (${D.count.no}). Nothing can be received, issued or moved until the count is approved.</span><span class="ta-spacer"></span>${link('Open the count', 'screen=counts&view=')}</div>`
  }

  // ── screens ──────────────────────────────────────────────────────────────

  // What the dashboard offers each role. Nobody is shown work that is not theirs.
  function dashboardFor(role, frozen) {
    const approve = D.waiting.filter((w) => w.status[0] === 'To approve')
    const give = D.waiting.filter((w) => w.status[0] !== 'To approve')
    const mine = D.mine.filter((r) => r.step < 5 && !r.stopped).map((r) => ({ icon: 'clipboard-list', title: `${r.no} · ${r.store}`, sub: r.waiting, status: r.status, go: 'screen=requisitions' }))
    const tiles = {
      request: ['clipboard-list', 'New requisition', 'Ask any store for items', 'screen=catalogue'],
      mine: ['clipboard-list', 'My requests', '2 still open', 'screen=requisitions'],
      browse: ['package-search', 'Other stores', 'See what they share', 'screen=catalogue'],
      store: ['warehouse', 'My store', 'What IT holds now', 'screen=store'],
      receive: ['package-plus', 'Receive stock', frozen ? 'Paused while counting' : 'Record a delivery', 'screen=documents&view=new', frozen],
      issue: ['package-minus', 'To issue', '2 requisitions waiting', 'screen=issue'],
      count: ['list-checks', 'Count sheet', `${D.count.counted} of ${D.count.total} lines counted`, 'screen=counts'],
      approvals: ['clipboard-check', 'Approvals', '3 waiting for you', 'screen=approvals'],
      reports: ['chart-column', 'Reports', 'Six reports, any store', 'screen=reports'],
      audit: ['history', 'Audit log', 'Who changed what', 'screen=settings&view=audit']
    }
    switch (role) {
      case 'STAFF':
        return { tiles: [tiles.request, tiles.mine, tiles.browse, tiles.store], title: 'My requests', note: 'What you have asked for, and whose move it is.', list: mine, countCard: false }
      case 'AUDITOR':
        return { tiles: [tiles.store, tiles.count, tiles.reports, tiles.audit], title: 'Waiting in the IT store', note: 'Read only — what others still have to decide or hand over.', list: D.waiting, countCard: true }
      case 'DEPT_HEAD':
        return { tiles: [tiles.request, tiles.approvals, tiles.count, tiles.reports], title: 'Waiting for you', note: 'Decisions that are yours. The oldest is first.', list: approve, countCard: true }
      case 'STOCK_KEEPER':
        return { tiles: [tiles.request, tiles.receive, tiles.issue, tiles.count], title: 'Waiting for you', note: 'Hand-overs that are yours. The oldest is first.', list: give, countCard: true }
      default:
        return { tiles: [tiles.request, tiles.receive, tiles.issue, tiles.count], title: 'Waiting for you', note: 'Decisions and hand-overs that are yours. The oldest is first.', list: D.waiting, countCard: true }
    }
  }

  function dashboard(s) {
    const d = deptOf(s)
    const st = { ...D.store, name: d.store, code: d.code, dept: d.name === 'M & A' ? 'Mergers & Acquisitions' : d.store.replace(/ Store$/, '') }
    const frozen = s.frozen === 'yes' && s.dept === MY_DEPT
    const low = D.items.filter((item) => item.qty <= item.reorder)
    const plan = dashboardFor(s.role, frozen)
    const tile = (icon, title, sub, target, disabled) =>
      `<article class="daily-tool" ${disabled ? 'aria-disabled="true" style="opacity:.55"' : ''}><button class="daily-tool__open" ${disabled ? `title="${FROZEN_TITLE}"` : `data-go="${target}"`}><span class="ta-tile-icon">${ic(icon, 30)}</span><h3>${esc(title)}</h3><small>${esc(sub)}</small></button></article>`
    return `<div class="ta-dash" style="display:grid;gap:14px">
      <div class="ta-dash-hero">
        <section class="profile-card" aria-label="Your store">
          <div class="profile-card__top">
            <div class="profile-card__presence">
              <div class="profile-card__avatar" aria-hidden="true"><span class="ta-storemark">${ic('warehouse', 30)}</span>${frozen ? '' : '<i class="profile-card__dot"></i>'}</div>
              <span class="profile-card__status ${frozen ? 'ta-status-frozen' : ''}"><i></i>${frozen ? 'Frozen' : 'Open'}</span>
            </div>
            <div class="profile-card__who">
              <h1 class="profile-card__name">${esc(st.name)}</h1>
              <p class="profile-card__position">${st.code} · ${st.locations} locations · Keeper: ${esc(st.keepers)}</p>
              <span class="profile-card__chip">${esc(st.dept)}</span>
              <p class="profile-card__slogan">Everything ${esc(d.short)} hands out and lends, counted every month.</p>
            </div>
          </div>
          <dl class="profile-card__facts">
            ${fact('boxes', 'Items', st.items)}${fact('trending-down', 'Low stock', st.low)}${fact('circle-x', 'Out of stock', st.out)}${fact('truck', 'In transit', st.inTransit)}
          </dl>
        </section>
        ${plan.countCard ? `<section class="ta-card ta-countcard">
          <div class="ta-between"><h2>September count</h2>${chip(['Counting', 'info', 'list-checks'])}</div>
          <div class="ta-row">${chip(['Freeze', 'warn', 'snowflake'])}${chip(['Blind', 'neutral', 'eye-off'])}<span class="ta-mono ta-muted ta-small">${D.count.no}</span></div>
          <div style="display:grid;gap:8px"><div class="ta-between ta-small"><span class="ta-muted">Lines counted</span><b>${D.count.counted} of ${D.count.total}</b></div>${progress(D.count.counted, D.count.total)}</div>
          <p class="daily-note">Started ${D.count.started} by ${esc(D.count.by)}. Close it within three working days of month end.</p>
          <div>${link('Open the count', 'screen=counts')}</div>
        </section>` : `<section class="ta-card ta-countcard">
          <div class="ta-between"><h2>Your requests</h2>${chip(['2 open', 'info', 'clipboard-list'])}</div>
          <p class="daily-note">REQ-202609-0015 is approved and waiting for the HR stock keeper. REQ-202609-0024 is still a draft.</p>
          <p class="daily-note">${ic('snowflake', 13)} The IT store is being counted, so nothing leaves it until the count is approved.</p>
          <div>${link('See my requests', 'screen=requisitions')}</div>
        </section>`}
      </div>
      <div class="daily-body">
        <div class="daily-column">
          <section class="daily-block">
            <div class="daily-block__head"><h2>Quick actions</h2></div>
            <div class="daily-tools">${plan.tiles.map((t) => tile(...t)).join('')}</div>
          </section>
          <section class="daily-block">
            <div class="daily-block__head"><h2>Running low</h2>${link('View all', 'screen=reports&view=low')}</div>
            <div class="ta-lowlist">${low.map((item) => `
              <article class="ta-card ta-low is-link" data-go="screen=item&item=${item.code}">
                ${chip(stockStatus(item))}
                <strong>${esc(item.en)}</strong>
                <div class="ta-qtyline"><b>${num(item.qty)}</b><span class="ta-muted ta-small">${plural(item.qty, item.unit).replace(/^\S+ /, '')} · reorder at ${num(item.reorder)}</span></div>
              </article>`).join('')}
            </div>
          </section>
        </div>
        <section class="daily-panel">
          <div class="ta-panel-head"><div><h2>${plan.title}</h2><span class="daily-count">${plan.list.length}</span></div></div>
          <p class="daily-note">${plan.note}</p>
          <div class="daily-request-list">${plan.list.map((w) => `
            <button data-go="${w.go ?? `screen=${w.status[0] === 'To approve' ? 'approvals' : 'issue'}`}"><i class="ta-listicon">${ic(w.icon, 18)}</i><span><strong>${esc(w.title)}</strong><small>${esc(w.sub)}</small></span>${chip(w.status)}${ic('chevron-right', 16)}</button>`).join('')}
          </div>
          ${s.role === 'AUDITOR' ? '' : `<button class="daily-primary" data-go="screen=catalogue">${ic('plus', 18)} New requisition</button>`}
        </section>
      </div>
    </div>`
  }

  function store(s) {
    const frozen = s.frozen === 'yes'
    const lowOnly = s.view === 'low'
    const rows = D.items.filter((item) => !lowOnly || item.qty <= item.reorder)
    return `${head('My store', 'What the Information Technology Store holds now, in each item’s base unit. Click a row for its stock card.',
      btn('Export', { icon: 'download' }) + btn('Receive stock', { kind: 'action', icon: 'package-plus', go: 'screen=documents&view=new', disabled: frozen, title: frozen ? FROZEN_TITLE : '' }))}
    <section class="daily-panel ta-tablepanel">
      <div class="ta-toolbar">
        <label class="home-search home-search--bar">${ic('search', 18)}<input type="search" placeholder="Search by name, Thai name or code"></label>
        ${select(['All categories', 'Stationery', 'Printing', 'Cables', 'Peripherals', 'Computers'])}
        ${select(['All locations', ...D.locations.map(([, name]) => name)])}
        <button style="border:0;background:none;padding:0" data-go="screen=store&view=${lowOnly ? '' : 'low'}">${toggle('Low and out of stock only', lowOnly)}</button>
        <span class="ta-spacer"></span><span class="ta-muted ta-small">${rows.length} items</span>
      </div>
      <div class="ta-scroll"><table class="ta-table">
        <thead><tr><th>Item</th><th>Code</th><th>Category</th><th>Location</th><th class="num">On hand</th><th>Unit</th><th class="num">Reorder at</th><th>Status</th></tr></thead>
        <tbody>${rows.map((item) => `
          <tr class="is-link" data-go="screen=item&item=${item.code}">
            <td>${esc(item.en)}<span class="ta-sub ta-th">${esc(item.th)}</span></td>
            <td class="ta-code">${item.code}</td>
            <td>${esc(item.cat)}${item.type === 'ASSET' ? ` ${chip(['Tracked', 'gold', 'tag'])}` : ''}</td>
            <td>${esc(locName(item.loc))}</td>
            <td class="num">${num(item.qty)}${item.pack ? `<span class="ta-sub">${plural(item.qty / item.pack[1], item.pack[0])}</span>` : ''}</td>
            <td>${item.unit}</td>
            <td class="num">${num(item.reorder)}</td>
            <td>${chip(stockStatus(item))}</td>
          </tr>`).join('')}
        </tbody></table></div>
      <footer class="ta-tablefoot"><span>Showing 1–${rows.length} of ${rows.length} · quantities in base units</span>
        <span class="daily-pagination"><button disabled aria-label="Previous page">${ic('chevron-left', 14)}</button>Page 1 of 1<button disabled aria-label="Next page">${ic('chevron-right', 14)}</button></span></footer>
    </section>`
  }

  function catalogue(s) {
    const d = deptOf(s)
    const own = s.dept === MY_DEPT
    const goods = s.dept === 'hr' ? D.hrItems : D.items.filter((item) => own || item.share).slice(0, 6)
    const cart = s.dept === 'hr'
      ? [['Lanyard, blue', '10 pieces'], ['A4 envelope, brown', '1 box (50 pieces)']]
      : [['USB-C cable 1 m', '2 pieces']]
    const approver = own ? 'Your head approves it, then your stock keeper hands it over.' : `The ${d.short} head approves it, then the ${d.short} stock keeper hands it over.`
    return `${head(own ? 'Request from your store' : `Request from the ${d.short} store`,
      own ? 'An internal request: your own department’s head approves it.' : `You are not in ${esc(d.short)}, so this is a cross-department request. Pick what you need and send it.`)}
    <div class="daily-departments ta-stores">${Object.entries(DEPTS).map(([key, other]) => `
      <article class="daily-department ${key === s.dept ? 'is-selected' : ''} ${other.shared === 0 && key !== MY_DEPT ? 'is-disabled' : ''}">
        <button class="daily-department__open" data-go="screen=catalogue&dept=${key}&viewer=${key === MY_DEPT ? 'member' : 'visitor'}">${artwork(programName(other))}<small>${key === MY_DEPT ? 'Your department' : other.shared ? `${other.shared} items to request` : 'Nothing shared yet'}</small></button>
      </article>`).join('')}
    </div>
    <div class="ta-split">
      <section class="daily-block">
        <div class="daily-block__head"><h2>${esc(d.store)} ${own ? chip(['Internal', 'neutral', 'house']) : chip(['Cross-department', 'info', 'building-2'])}</h2>
          <label class="home-search home-search--bar">${ic('search', 18)}<input type="search" placeholder="Search the ${esc(d.short)} store"></label></div>
        <div class="ta-itemgrid">${goods.map((item) => {
          const inCart = ['LANYARD-BLUE', 'ENV-A4-BRN', 'CBL-USBC-1M'].includes(item.code)
          const out = item.qty === 0
          return `<article class="ta-card ta-itemcard">
            <strong>${esc(item.en)}</strong><span class="ta-muted ta-small ta-th">${esc(item.th)}</span>
            <span class="ta-avail">${out ? chip(['Out of stock', 'danger', 'circle-x']) : `<b>${num(item.qty)}</b> ${item.unit}s on the shelf`}</span>
            <div class="ta-add">${out ? '<span class="ta-muted ta-small">You can still ask; it is not reserved either way.</span>' : `
              ${item.pack ? select([item.pack[0], item.unit]) : `<span class="ta-muted ta-small" style="min-width:48px">${item.unit}</span>`}
              <span class="ta-qty"><button aria-label="Less">${ic('minus', 14)}</button><input value="${inCart ? (item.pack ? 1 : 10) : 1}" aria-label="Quantity"><button aria-label="More">${ic('plus', 14)}</button></span>
              ${inCart ? chip(['Added', 'ok', 'check']) : btn('Add', { small: true, icon: 'plus' })}`}
            </div></article>`
        }).join('')}</div>
      </section>
      <section class="daily-panel">
        <div class="ta-panel-head"><div><h2>Your request</h2><span class="daily-count">${cart.length}</span></div><span class="ta-muted ta-small">to ${esc(d.store)}</span></div>
        <div style="display:grid;gap:8px">${cart.map(([name, qty]) => `<div class="ta-cartline"><span><strong>${esc(name)}</strong><small>${esc(qty)}</small></span><button class="ta-btn ta-btn--small" aria-label="Remove">${ic('x', 14)}</button></div>`).join('')}</div>
        <label class="ta-field">What is it for?<textarea class="ta-textarea">${s.dept === 'hr' ? 'Onboarding kits for the October new starters' : 'Spare cables for the meeting room'}</textarea></label>
        <label class="ta-field">Needed by<input class="ta-input" value="7 Oct 2026"></label>
        <p class="ta-hint">${ic('info', 15)}<span>${approver} Nothing is reserved until then — the numbers are what is on the shelf now.</span></p>
        <div class="ta-row" style="justify-content:flex-end">${btn('Save draft')}${btn('Send request', { kind: 'commit', icon: 'send' })}</div>
      </section>
    </div>`
  }

  function requisitions() {
    const steps = ['Draft', 'Submitted', 'Approved', 'Issued', 'Received']
    return `${head('My requisitions', 'Everything you have asked for, and whose move it is now.', btn('New requisition', { kind: 'action', icon: 'plus', go: 'screen=catalogue' }))}
    <div class="ta-filterchips"><button class="ta-filterchip" aria-pressed="true">All <b>4</b></button><button class="ta-filterchip">Open <b>2</b></button><button class="ta-filterchip">Finished <b>2</b></button></div>
    <div class="ta-reqlist">${D.mine.map((r) => `
      <article class="ta-card ta-req">
        <div class="ta-between"><div style="display:grid;gap:4px"><span class="ta-row">${chip([r.no, 'neutral'], 'ta-chip--mono')}<span class="ta-muted ta-small">${esc(r.store)} · ${esc(r.created)}</span></span><h3>${esc(r.purpose)}</h3></div>${chip(r.status)}</div>
        <ol class="ta-steps">${steps.map((label, index) => {
          const cls = index < r.step ? 'is-done' : index === r.step ? (r.stopped ? 'is-stopped' : 'is-current') : ''
          const mark = cls === 'is-done' ? ic('check', 13) : cls === 'is-stopped' ? ic('x', 13) : ''
          return `<li class="${cls}"><span class="ta-dot">${mark}</span>${index === r.step && r.stopped ? 'Rejected' : label}</li>`
        }).join('')}</ol>
        <div class="ta-between"><span class="ta-waiting">${ic(r.stopped ? 'circle-alert' : r.step >= 5 ? 'badge-check' : 'hourglass', 16)}${esc(r.waiting)}</span>
          <span class="ta-row"><span class="ta-muted ta-small">${esc(r.lines)}</span>${r.step === 0 ? btn('Edit', { small: true, icon: 'pencil' }) + btn('Send', { small: true, kind: 'action', icon: 'send' }) : link('Open', 'screen=requisitions')}</span></div>
      </article>`).join('')}
    </div>`
  }

  function approvals(s) {
    return `${head('Waiting for your approval', 'Requests to the IT store, and adjustments raised in it. You never approve your own.',
      btn('Reject…', { kind: 'danger', icon: 'circle-x', dialog: 'reject' }) + btn('Approve selected (1)', { kind: 'action', icon: 'check' }))}
    <section class="daily-panel" style="gap:12px">
      <div class="ta-panel-head"><div>${check(false)}<h2>Requisitions</h2><span class="daily-count">${D.approvals.length}</span></div><span class="ta-muted ta-small">1 of 2 selected</span></div>
      ${D.approvals.map((a, index) => `
        <article class="ta-card ta-approval ${index === 0 ? 'is-selected' : ''}">
          <div class="ta-approval__head">${check(index === 0)}
            <div style="display:grid;gap:3px"><span class="ta-row">${chip([a.no, 'neutral'], 'ta-chip--mono')}${chip(['Cross-department', 'info', 'building-2'])}</span>
              <strong style="font-size:15px;font-weight:500">${esc(a.who)} · ${esc(a.dept)}</strong><span class="ta-muted ta-small">“${esc(a.purpose)}”</span></div>
            <div style="display:grid;gap:6px;justify-items:end">${chip([`Needed by ${a.need}`, 'neutral', 'calendar'])}<span class="ta-muted ta-small">${esc(a.age)}</span></div>
          </div>
          <table class="ta-inline-table ta-fixed"><colgroup><col style="width:32%"><col style="width:14%"><col style="width:14%"><col style="width:16%"><col></colgroup><thead><tr><th>Item</th><th class="num">Asked</th><th class="num">On the shelf</th><th class="num">Approve</th><th></th></tr></thead>
          <tbody>${a.lines.map(([item, qty, unit, shelf]) => `<tr><td>${esc(item)}</td><td class="num">${plural(qty, unit)}</td><td class="num">${num(shelf)}</td>
            <td class="num"><input class="ta-input ta-input--num" value="${qty}" aria-label="Approve quantity"></td>
            <td>${shelf - qty <= 0 ? chip(['Leaves the shelf empty', 'warn', 'triangle-alert']) : ''}</td></tr>`).join('')}</tbody></table>
        </article>`).join('')}
    </section>
    <section class="daily-block">
      <div class="daily-block__head"><h2>Adjustments</h2></div>
      <article class="ta-card ta-approval">
        <div class="ta-approval__head"><i class="ta-listicon">${ic('sliders-horizontal', 18)}</i>
          <div style="display:grid;gap:3px"><span class="ta-row">${chip(['ADJ-202609-0004', 'neutral'], 'ta-chip--mono')}${chip(['Damaged', 'warn', 'triangle-alert'])}</span>
            <strong style="font-size:15px;font-weight:500">Somchai Jaidee wants to write off 2 reams of A4 paper</strong><span class="ta-muted ta-small">“Water leak in cabinet A” · 1 photo attached · raised 29 Sep 2026</span></div>
          <div class="ta-row">${btn('Send back…', { small: true, icon: 'undo-2' })}${btn('Approve', { small: true, kind: 'action', icon: 'check' })}</div>
        </div>
        <p class="ta-hint">${ic('info', 15)}<span>You may approve this because you did not raise it (BR-08). The stock keeper posts it afterwards.</span></p>
      </article>
    </section>`
  }

  function issue(s) {
    const frozen = s.frozen === 'yes'
    return `${head('Ready to issue', 'Approved requisitions from the IT store. Give out what is on the shelf; the rest can follow or be closed.')}
    <div class="ta-reqlist">${D.issues.map((r, index) => `
      <section class="${index === 0 ? 'daily-panel' : 'ta-card ta-req'}" style="gap:14px">
        <div class="ta-between"><div style="display:grid;gap:4px"><span class="ta-row">${chip([r.no, 'neutral'], 'ta-chip--mono')}${chip(r.status)}</span>
          <h2 style="font-size:17px">${esc(r.who)} · ${esc(r.dept)}</h2><span class="ta-muted ta-small">Approved by ${esc(r.approvedBy)}</span></div>
          <div class="ta-row">${r.lines[0].issued ? btn('Close short…', { small: true }) : ''}${btn('Reject…', { small: true, kind: 'danger' })}${btn('Issue…', { kind: 'action', icon: 'package-minus', dialog: 'issue', disabled: frozen, title: frozen ? FROZEN_TITLE : '' })}</div></div>
        <table class="ta-inline-table"><thead><tr><th>Item</th><th class="num">Approved</th><th class="num">Given</th><th class="num">Still to give</th><th class="num">On the shelf</th><th>Pick from</th><th class="num">Give now</th></tr></thead>
        <tbody>${r.lines.map((l) => `<tr><td>${esc(l.item)}</td><td class="num">${plural(l.approved, l.unit)}</td><td class="num">${num(l.issued)}</td><td class="num">${num(l.approved - l.issued)}</td><td class="num">${num(l.available)}</td>
          <td>${select([locName(l.loc)])}</td><td class="num"><input class="ta-input ta-input--num" value="${l.approved - l.issued}" aria-label="Give now"></td></tr>`).join('')}</tbody></table>
      </section>`).join('')}
    </div>`
  }

  function documents(s) {
    if (s.view === 'new') return documentForm(s)
    return `${head('Stock documents', 'Everything that changed the IT store, and drafts that will. Posted documents are final; mistakes are reversed.',
      btn('New…', { kind: 'action', icon: 'plus', go: 'screen=documents&view=new' }))}
    <div class="ta-filterchips"><button class="ta-filterchip" aria-pressed="true">All <b>6</b></button><button class="ta-filterchip">Drafts <b>1</b></button><button class="ta-filterchip">Waiting approval <b>1</b></button><button class="ta-filterchip">In transit <b>1</b></button><button class="ta-filterchip">Posted <b>3</b></button></div>
    <section class="daily-panel ta-tablepanel">
      <div class="ta-scroll"><table class="ta-table">
        <thead><tr><th>Number</th><th>Type</th><th>Status</th><th>Date</th><th>About</th><th class="num">Lines</th><th>By</th><th></th></tr></thead>
        <tbody>${D.documents.map((d) => `<tr class="is-link"><td class="ta-code">${d.no}</td><td>${chip([d.type[0], 'neutral', d.type[1]])}</td><td>${chip(d.status)}</td><td>${d.date}</td><td>${esc(d.note)}</td><td class="num">${d.lines}</td><td>${esc(d.by)}</td><td>${ic('chevron-right', 16, 'ta-muted')}</td></tr>`).join('')}</tbody>
      </table></div>
    </section>`
  }

  function documentForm(s) {
    const frozen = s.frozen === 'yes'
    const types = [['Receive', 'package-plus'], ['Issue', 'package-minus'], ['Transfer', 'arrow-left-right'], ['Return', 'undo-2'], ['Adjust', 'sliders-horizontal'], ['Write-off', 'trash-2']]
    const lines = [
      ['A4 paper 80 gsm', 'PAPER-A4-80', 'ream', 10, 'CAB-A2', '5,000 sheets', ''],
      ['USB-C cable 1 m', 'CBL-USBC-1M', 'piece', 20, 'SHELF-C3', '20 pieces', ''],
      ['Lenovo ThinkPad T14', 'NB-LENOVO-T14', 'piece', 2, 'CAGE-1', '2 pieces', 'Tag both pieces when you post']
    ]
    return `<div class="ta-crumbs" style="min-height:0"><button class="ta-back" data-go="screen=documents&view=">${ic('arrow-left', 15)}Stock documents</button></div>
    ${head('New receipt · RCV-202609-0013', 'A draft moves nothing. It is saved as you type and posted only when you review it.')}
    <div class="ta-seg" role="group" aria-label="Document type">${types.map(([label, icon], index) => `<button aria-pressed="${index === 0}">${ic(icon, 16)}${label}</button>`).join('')}</div>
    <section class="daily-panel" style="gap:18px">
      <div class="ta-formgrid">
        <label class="ta-field">Into store${select(['Information Technology Store'])}</label>
        <label class="ta-field">Delivery note or reference<input class="ta-input" value="DN-45977"></label>
        <label class="ta-field">Posting date<input class="ta-input" value="30 Sep 2026"></label>
        <label class="ta-field">Remark<input class="ta-input" placeholder="Optional"></label>
      </div>
      <div class="ta-scanrow">${ic('scan-barcode', 22)}<input class="ta-input" placeholder="Scan a barcode or type an item code — Enter adds the line and jumps to its quantity" aria-label="Add an item">
        <span class="ta-muted ta-small"><span class="ta-kbd">Enter</span> add · <span class="ta-kbd">Tab</span> next field</span></div>
      <div class="ta-scroll" style="max-height:none"><table class="ta-table">
        <thead><tr><th>#</th><th>Item</th><th>Unit</th><th class="num">Quantity</th><th>Put in</th><th class="num">In base units</th><th></th></tr></thead>
        <tbody>${lines.map(([name, code, unit, qty, loc, base, note], index) => `<tr>
          <td class="ta-muted">${index + 1}</td>
          <td>${esc(name)}<span class="ta-sub ta-mono">${code}</span>${note ? `<span class="ta-sub" style="color:var(--portal-champagne)">${ic('tag', 12)} ${esc(note)}</span>` : ''}</td>
          <td>${select(code === 'PAPER-A4-80' ? ['ream', 'sheet', 'carton'] : [unit])}</td>
          <td class="num"><input class="ta-input ta-input--num" value="${qty}" aria-label="Quantity"></td>
          <td>${select([locName(loc)])}</td>
          <td class="num" style="color:var(--text-secondary);font-weight:400">${base}</td>
          <td><button class="ta-btn ta-btn--small" aria-label="Remove line">${ic('trash-2', 14)}</button></td></tr>`).join('')}
        </tbody></table></div>
      <div class="ta-formfoot"><span class="ta-muted ta-small">${ic('circle-check', 14)} Draft saved 11:41 · 3 lines</span>
        <span class="ta-row">${btn('Cancel draft')}${btn('Review and post…', { kind: 'action', icon: 'eye', dialog: 'post', disabled: frozen, title: frozen ? FROZEN_TITLE : '' })}</span></div>
      ${frozen ? `<p class="ta-hint">${ic('snowflake', 15)}<span>You can keep this draft. It can be posted once the September count is approved.</span></p>` : ''}
    </section>`
  }

  function item(s) {
    const it = itemBy(s.item) ?? D.items[0]
    const view = s.view || 'card'
    const sub = [['card', 'Stock card'], ['stores', 'By store'], ['counts', 'Count history']]
    let body = ''
    if (view === 'card') {
      body = `<div class="ta-scroll"><table class="ta-table">
        <thead><tr><th>Date</th><th>Document</th><th>Movement</th><th class="num">In</th><th class="num">Out</th><th class="num">Balance</th><th>To or from</th><th>By</th></tr></thead>
        <tbody><tr><td>1 Sep 2026</td><td colspan="4" class="ta-muted">Opening balance</td><td class="num">2,000</td><td></td><td></td></tr>
        ${D.ledger.map((e) => `<tr><td>${e.date}</td><td class="ta-code">${e.doc}</td><td>${chip(e.move)}</td><td class="num ta-plus">${e.qty > 0 ? num(e.qty) : ''}</td><td class="num ta-minus">${e.qty < 0 ? num(-e.qty) : ''}</td><td class="num">${num(e.bal)}</td><td>${esc(e.party)}</td><td>${esc(e.by)}</td></tr>`).join('')}
        </tbody></table></div>
        <footer class="ta-tablefoot"><span>Sheets · 1–30 Sep 2026 · closing balance 4,500</span>${btn('Export stock card', { small: true, icon: 'download' })}</footer>`
    } else if (view === 'stores') {
      body = `<div class="ta-scroll"><table class="ta-table"><thead><tr><th>Store</th><th>Location</th><th class="num">On hand</th><th class="num">Reorder at</th><th>Status</th></tr></thead><tbody>
        <tr><td>Information Technology Store</td><td>Cabinet A, shelf 2</td><td class="num">4,500</td><td class="num">1,000</td><td>${chip(['In stock', 'ok', 'circle-check'])}</td></tr>
        <tr><td>Accounting Store</td><td>Main</td><td class="num">1,000</td><td class="num">1,500</td><td>${chip(['Low', 'warn', 'triangle-alert'])}</td></tr>
        <tr><td>Human Resources Store</td><td>Main</td><td class="num">0</td><td class="num">—</td><td>${chip(['Not stocked', 'neutral', 'circle'])}</td></tr></tbody></table></div>`
    } else {
      body = `<div class="ta-scroll"><table class="ta-table"><thead><tr><th>Count</th><th>Period</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Difference</th><th>Reason</th></tr></thead><tbody>
        <tr><td class="ta-code">CNT-202609-0003</td><td>September 2026</td><td class="num">4,500</td><td class="num">3,500</td><td class="num ta-minus">−1,000</td><td>${chip(['Lost', 'warn', 'triangle-alert'])} <span class="ta-muted ta-small">(in review)</span></td></tr>
        <tr><td class="ta-code">CNT-202608-0002</td><td>August 2026</td><td class="num">2,000</td><td class="num">2,000</td><td class="num">0</td><td>${chip(['Matched', 'ok', 'circle-check'])}</td></tr></tbody></table></div>`
    }
    return `<div class="ta-crumbs" style="min-height:0"><button class="ta-back" data-go="screen=store&view=">${ic('arrow-left', 15)}My store</button></div>
    <section class="profile-card" aria-label="Item">
      <div class="profile-card__top">
        <div class="profile-card__presence"><div class="profile-card__avatar" aria-hidden="true"><span class="ta-storemark">${ic(it.type === 'ASSET' ? 'laptop' : 'package', 30)}</span></div></div>
        <div class="profile-card__who">
          <h1 class="profile-card__name">${esc(it.en)}</h1>
          <p class="profile-card__position ta-th">${esc(it.th)}</p>
          <span class="ta-row">${chip([it.code, 'neutral'], 'ta-chip--mono')}${chip([it.cat, 'neutral', 'layers'])}${it.type === 'ASSET' ? chip(['Tracked piece by piece', 'gold', 'tag']) : ''}${it.share ? chip(['Other departments may request', 'info', 'building-2']) : chip(['IT only', 'neutral', 'lock'])}</span>
        </div>
      </div>
      <dl class="profile-card__facts">${fact('warehouse', 'On hand here', `${num(it.qty)} ${it.unit}s`)}${fact('boxes', 'All stores', `${num(it.qty + 1000)} ${it.unit}s`)}${fact('trending-down', 'Reorder at', num(it.reorder))}${fact('ruler', 'Counted in', it.pack ? `${it.unit}, ${it.pack[0]} (${it.pack[1]})` : it.unit)}</dl>
    </section>
    <section class="daily-panel" style="gap:14px">
      <nav class="ta-subtabs">${sub.map(([id, label]) => `<button class="ta-tab" data-go="screen=item&view=${id}" ${view === id ? 'aria-current="page"' : ''}>${label}</button>`).join('')}</nav>
      ${body}
    </section>`
  }

  function counts(s) {
    const c = D.count
    const view = s.view || 'counting'
    const stepsFor = (current) => `<ol class="ta-steps ta-steps--count">${['Open', 'Counting', 'Review', 'Adjusted', 'Closed'].map((label, index) =>
      `<li class="${index < current ? 'is-done' : index === current ? 'is-current' : ''}"><span class="ta-dot">${index < current ? ic('check', 13) : ''}</span>${label}</li>`).join('')}</ol>`
    const subtabs = `<nav class="ta-subtabs">${[['counting', 'Counting'], ['review', 'Review'], ['history', 'Past counts']].map(([id, label]) =>
      `<button class="ta-tab" data-go="screen=counts&view=${id}" ${view === id ? 'aria-current="page"' : ''}>${label}</button>`).join('')}</nav>`

    if (view === 'history') {
      return `${head('Counts', 'Every month each store is counted, differences are explained and approved, and the month is locked.')}
      ${subtabs}
      <section class="daily-panel ta-tablepanel"><div class="ta-scroll"><table class="ta-table">
        <thead><tr><th>Count</th><th>Period</th><th class="num">Lines</th><th class="num">Matched</th><th class="num">Accuracy</th><th>Target 98%</th><th>Closed</th></tr></thead>
        <tbody><tr><td class="ta-code">${c.no}</td><td>${c.period}</td><td class="num">${c.total}</td><td class="num">—</td><td class="num">—</td><td>${chip(['Counting', 'info', 'list-checks'])}</td><td class="ta-muted">Open</td></tr>
        ${c.history.map(([no, period, lines, matched, accuracy, closed]) => `<tr><td class="ta-code">${no}</td><td>${period}</td><td class="num">${lines}</td><td class="num">${matched}</td><td class="num">${accuracy.toFixed(2)}%</td>
          <td>${accuracy >= 98 ? chip(['On target', 'ok', 'circle-check']) : chip(['Below target', 'warn', 'triangle-alert'])}</td><td>${closed}</td></tr>`).join('')}</tbody>
      </table></div></section>`
    }

    if (view === 'review') {
      const missing = c.review.filter((r) => !r[5]).length
      return `${head(`${c.period} count · review`, `${c.no} · figures are shown now that counting has finished.`,
        btn('Recount 1 line', { icon: 'repeat' }) + btn('Approve differences…', { kind: 'action', icon: 'check', dialog: 'approve-count', disabled: missing > 0, title: missing ? 'Every difference needs a reason first.' : '' }))}
      ${stepsFor(2)}
      <section class="daily-panel ta-tablepanel">
        <div class="ta-panel-head"><div><h2>Differences</h2><span class="daily-count">${c.review.length}</span></div><span class="ta-muted ta-small">Showing the 4 lines that differ · the other 10 matched</span></div>
        <div class="ta-scroll"><table class="ta-table">
          <thead><tr><th>Item</th><th>Location</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Difference</th><th>Entries</th><th>Reason</th><th>Recount</th></tr></thead>
          <tbody>${c.review.map(([code, loc, expected, counted, entries, reason, recount]) => {
            const it = itemBy(code)
            const diff = counted - expected
            return `<tr><td>${esc(it.en)}${it.type === 'ASSET' ? `<span class="ta-sub" style="color:var(--portal-champagne)">${ic('tag', 12)} Name the missing piece on approval</span>` : ''}</td><td>${esc(locName(loc))}</td>
              <td class="num">${num(expected)}</td><td class="num">${num(counted)}</td>
              <td class="num">${chip([signed(diff), diff < 0 ? 'danger' : 'info', diff < 0 ? 'trending-down' : 'plus'])}</td>
              <td class="ta-entries">${esc(entries)}</td>
              <td>${select(reason ? [{ LOST: 'Lost', DATA_ERROR: 'Data error' }[reason]] : ['Choose a reason…', 'Damaged', 'Lost', 'Expired', 'Data error', 'Other (add a note)'], `ta-reason ${reason ? '' : 'is-missing'}`)}</td>
              <td>${check(recount)}</td></tr>`
          }).join('')}</tbody></table></div>
        ${missing ? `<div class="ta-banner" role="status">${ic('triangle-alert', 18)}<span><strong>${missing} differences still need a reason.</strong> The count cannot be approved until every difference is explained.</span></div>` : ''}
      </section>`
    }

    const groups = Object.entries(c.counting)
    return `${head(`${c.period} count`, `${c.no} · opened by ${esc(c.by)}, ${c.started}.`,
      btn('Count sheet', { icon: 'printer' }) + btn('Finish counting', { kind: 'action', icon: 'check', disabled: true, title: '5 lines still to count' }))}
    <div class="ta-between ta-trackrow">${stepsFor(1)}<span class="ta-row">${chip(['Freeze', 'warn', 'snowflake'])}${chip(['Blind', 'neutral', 'eye-off'])}</span></div>
    ${subtabs}
    <section class="ta-card ta-countbar">
      <div><span class="ta-muted ta-small">Lines counted</span><div class="ta-bignum">${c.counted} <span class="ta-muted" style="font-size:16px;font-weight:400">of ${c.total}</span></div></div>
      <div style="display:grid;gap:8px">${progress(c.counted, c.total)}<span class="ta-muted ta-small">${ic('eye-off', 13)} Blind count — what the system expects stays hidden until review.</span></div>
      <div class="ta-row">${chip(['5 to count', 'neutral', 'circle-dot'])}</div>
    </section>
    <section class="daily-panel ta-tablepanel">
      <div class="ta-scanrow">${ic('scan-barcode', 22)}<input class="ta-input" placeholder="Scan a barcode or type a code — the quantity box takes the focus" aria-label="Find a line">
        <span class="ta-muted ta-small"><span class="ta-kbd">Enter</span> save and next · <span class="ta-kbd">Esc</span> back to scan</span></div>
      <div class="ta-scroll"><table class="ta-table">
        <thead><tr><th>Item</th><th>Code</th><th>Unit</th><th class="num">Counted</th><th>History</th><th>Status</th></tr></thead>
        <tbody>${groups.map(([loc, rows]) => `<tr class="ta-group"><td colspan="6">${ic('map-pin', 14)}${esc(locName(loc))}</td></tr>
          ${rows.map(([code, counted, entries]) => {
            const it = itemBy(code)
            return `<tr ${counted === null && code === 'BATT-AA' ? 'class="is-selected"' : ''}><td>${esc(it.en)}<span class="ta-sub ta-th">${esc(it.th)}</span></td><td class="ta-code">${code}</td><td>${it.unit}</td>
              <td class="num"><input class="ta-input ta-input--num" value="${counted === null ? '' : num(counted)}" placeholder="—" aria-label="Counted"></td>
              <td class="ta-entries">${entries > 1 ? `${entries} entries — last one counts` : entries ? '1 entry' : ''}</td>
              <td>${counted === null ? chip(['To count', 'neutral', 'circle-dot']) : chip(['Counted', 'ok', 'check'])}</td></tr>`
          }).join('')}`).join('')}
        </tbody></table></div>
    </section>`
  }

  function reports(s) {
    if (s.view === 'low') {
      const low = D.items.filter((item) => item.qty <= item.reorder)
      return `<div class="ta-crumbs" style="min-height:0"><button class="ta-back" data-go="screen=reports&view=">${ic('arrow-left', 15)}Reports</button></div>
      ${head('Low stock', 'Items at or below their reorder point, lowest cover first.', btn('Excel', { icon: 'file-spreadsheet' }) + btn('CSV', { icon: 'download' }) + btn('PDF', { icon: 'printer', title: 'Made by TCF Connect from the same data' }))}
      <section class="daily-panel ta-tablepanel">
        <div class="ta-toolbar">${select(['Information Technology Store', 'All stores I can see'])}<span class="ta-spacer"></span><span class="ta-muted ta-small">As of ${D.today}</span></div>
        <div class="ta-scroll"><table class="ta-table"><thead><tr><th>Item</th><th>Location</th><th class="num">On hand</th><th class="num">Reorder at</th><th class="num">Cover</th><th>Status</th></tr></thead>
        <tbody>${low.sort((a, b) => a.qty / a.reorder - b.qty / b.reorder).map((it) => `<tr class="is-link" data-go="screen=item&item=${it.code}"><td>${esc(it.en)}<span class="ta-sub ta-th">${esc(it.th)}</span></td><td>${esc(locName(it.loc))}</td><td class="num">${num(it.qty)}</td><td class="num">${num(it.reorder)}</td><td class="num">${Math.round((it.qty / it.reorder) * 100)}%</td><td>${chip(stockStatus(it))}</td></tr>`).join('')}</tbody></table></div>
      </section>`
    }
    return `${head('Reports', 'Every report opens on screen first and exports to Excel, CSV or PDF. Figures come straight from the ledger.')}
    <div class="ta-reportgrid">${D.reports.map(([name, text, icon], index) => `
      <article class="ta-card ta-report is-link" data-go="screen=reports&view=${index === 3 ? 'low' : ''}"><span class="daily-icon">${ic(icon, 22)}</span><h3>${esc(name)}</h3><p>${esc(text)}</p><footer><span>Excel · CSV · PDF</span>${ic('arrow-right', 16)}</footer></article>`).join('')}
    </div>`
  }

  function settings(s) {
    const view = s.view || 'people'
    const nav = [['items', 'Items', 'package'], ['units', 'Categories and units', 'ruler'], ['stores', 'Stores and locations', 'warehouse'], ['people', 'People and roles', 'users'], ['aliases', 'TCG department names', 'building-2'], ['system', 'System', 'sliders-horizontal'], ['audit', 'Audit log', 'history']]
    const admin = s.role === 'SYS_ADMIN'
    let body = ''
    if (view === 'people') {
      body = `<div class="ta-panel-head"><div><h2>People and roles</h2></div>${admin ? btn('Assign a role…', { kind: 'action', icon: 'user-cog', dialog: 'assign-role' }) : ''}</div>
      <div class="ta-toolbar"><label class="home-search home-search--bar">${ic('search', 18)}<input type="search" placeholder="Name or employee code"></label>
        <div class="ta-filterchips"><button class="ta-filterchip" aria-pressed="true">Everyone <b>72</b></button><button class="ta-filterchip">With a role <b>6</b></button><button class="ta-filterchip">No department <b>2</b></button></div></div>
      <div class="ta-scroll"><table class="ta-table"><thead><tr><th>Person</th><th>Department</th><th>Roles</th><th>Last seen</th><th></th></tr></thead>
      <tbody>${D.people.map((p) => `<tr><td>${esc(p.name)}<span class="ta-sub ta-mono">${p.code}</span></td>
        <td>${p.dept ? `${esc(p.dept)} ${p.source === 'MANUAL' ? chip(['Set by hand', 'gold', 'hand']) : chip(['From TCG', 'neutral', 'refresh-cw'])}` : chip(['No department', 'warn', 'triangle-alert'])}</td>
        <td><span class="ta-row">${p.roles.length ? p.roles.map((r) => chip([r[0], r[1]])).join('') : '<span class="ta-muted ta-small">Staff (everyone)</span>'}</span></td>
        <td class="ta-muted">${esc(p.seen)}</td><td>${admin ? btn('Edit', { small: true, icon: 'pencil' }) : ''}</td></tr>`).join('')}</tbody></table></div>`
    } else if (view === 'system') {
      body = `<div class="ta-panel-head"><div><h2>System</h2></div>${btn('Save changes', { kind: 'action', icon: 'check', disabled: !admin })}</div><div>
        <div class="ta-settingrow"><div><strong>Requests inside a department need its head’s approval</strong><p>Spec 8.2. When off, a request to your own department’s store goes straight to the stock keeper.</p></div>${toggle('On', true)}</div>
        <div class="ta-settingrow"><div><strong>Requests also need the requester’s own head</strong><p>Spec 8.3, step 1. The owning department always approves; this adds the asking side too.</p></div>${toggle('Off', false)}</div>
        <div class="ta-settingrow"><div><strong>New counts freeze the store</strong><p>Recommended. Nothing moves until the count is approved, so the figures cannot drift while people count.</p></div><div class="ta-seg"><button aria-pressed="true">${ic('snowflake', 15)}Freeze</button><button aria-pressed="false">${ic('clock', 15)}Snapshot</button></div></div>
        <div class="ta-settingrow"><div><strong>Counts are blind by default</strong><p>Counters do not see what the system expects until review.</p></div>${toggle('On', true)}</div></div>`
    } else if (view === 'audit') {
      body = `<div class="ta-panel-head"><div><h2>Audit log</h2></div><span class="ta-muted ta-small">${ic('lock', 13)} Read only — entries can never be changed or deleted</span></div>
      <div class="ta-toolbar">${select(['Everything', 'Stock documents', 'Requisitions', 'Counts', 'People and roles'])}${select(['Anyone', 'Surasak Nakngam', 'Somchai Jaidee'])}<span class="ta-spacer"></span>${btn('Export', { small: true, icon: 'download' })}</div>
      <div class="ta-scroll"><table class="ta-table"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Which</th><th>Change</th><th>From</th></tr></thead>
      <tbody>${D.audit.map(([when, who, what, which, change, ip]) => `<tr><td style="white-space:nowrap">${when}</td><td>${esc(who)}</td><td class="ta-code">${what}</td><td>${esc(which)}</td><td>${esc(change)}</td><td class="ta-code">${ip}</td></tr>`).join('')}</tbody></table></div>`
    } else if (view === 'aliases') {
      body = `<div class="ta-panel-head"><div><h2>TCG department names</h2></div>${btn('Add a name', { kind: 'action', icon: 'plus', disabled: !admin })}</div>
      <p class="ta-hint">${ic('info', 15)}<span>TCG Workspace sends each person’s department as text. These decide which department that text means here. Anything not listed means no department — nobody is guessed.</span></p>
      <div class="ta-scroll"><table class="ta-table"><thead><tr><th>Name sent by TCG Workspace</th><th class="num">People</th><th>Means</th></tr></thead><tbody>
      ${[['Accounts Department', 39, 'Accounting'], ['Legal Department', 7, 'Legal'], ['JP Management', 7, 'JP Management · request only'], ['Financial Audit', 5, 'Financial Audit · request only'], ['Management', 4, 'Management · request only'], ['M&A Department', 4, 'M&A'], ['IT Department', 2, 'IT'], ['HR Department', 2, 'HR']]
        .map(([name, people, means]) => `<tr><td>${esc(name)}</td><td class="num">${people}</td><td>${select([means])}</td></tr>`).join('')}
      <tr><td class="ta-muted">(no department sent)</td><td class="num">2</td><td>${chip(['Set by hand per person', 'warn', 'hand'])}</td></tr></tbody></table></div>`
    } else if (view === 'stores') {
      body = `<div class="ta-panel-head"><div><h2>Stores and locations</h2></div>${btn('Add a store', { kind: 'action', icon: 'plus', disabled: !admin })}</div>
      <div class="ta-scroll"><table class="ta-table"><thead><tr><th>Store</th><th>Department</th><th>Locations (count-sheet order)</th><th>Keepers</th></tr></thead><tbody>
      <tr><td>Information Technology Store<span class="ta-sub ta-mono">WH-IT</span></td><td>IT</td><td>${D.locations.map(([code]) => chip([code, 'neutral', 'map-pin'])).join(' ')}</td><td>Somchai Jaidee</td></tr>
      <tr><td>Human Resources Store<span class="ta-sub ta-mono">WH-HR</span></td><td>HR</td><td>${chip(['MAIN', 'neutral', 'map-pin'])}</td><td>Piyatida Kalaboot</td></tr>
      <tr><td>Accounting Store<span class="ta-sub ta-mono">WH-ACC</span></td><td>Accounting</td><td>${chip(['MAIN', 'neutral', 'map-pin'])}</td><td>${chip(['No keeper yet', 'warn', 'triangle-alert'])}</td></tr></tbody></table></div>`
    } else if (view === 'units') {
      body = `<div class="ta-panel-head"><div><h2>Categories and units</h2></div>${btn('Add', { kind: 'action', icon: 'plus', disabled: !admin })}</div>
      <div class="ta-split" style="grid-template-columns:1fr 1fr"><div class="ta-scroll"><table class="ta-table"><thead><tr><th>Category</th><th class="num">Items</th></tr></thead><tbody>
      ${[['Stationery', 2], ['Printing', 1], ['Cables', 3], ['Consumables', 1], ['Peripherals', 4], ['Computers', 3]].map(([name, count]) => `<tr><td>${name}</td><td class="num">${count}</td></tr>`).join('')}</tbody></table></div>
      <div class="ta-scroll"><table class="ta-table"><thead><tr><th>Unit</th><th>Code</th></tr></thead><tbody>
      ${[['Piece', 'PCS'], ['Box', 'BOX'], ['Pack', 'PACK'], ['Ream', 'REAM'], ['Set', 'SET'], ['Sheet', 'SHEET'], ['Carton', 'CARTON']].map(([name, code]) => `<tr><td>${name}</td><td class="ta-code">${code}</td></tr>`).join('')}</tbody></table></div></div>`
    } else {
      body = `<div class="ta-panel-head"><div><h2>Items</h2></div>${btn('Add an item', { kind: 'action', icon: 'plus', disabled: !admin })}</div>
      <div class="ta-scroll"><table class="ta-table"><thead><tr><th>Item</th><th>Type</th><th>Counted in</th><th>Other departments may request</th><th>Active</th></tr></thead><tbody>
      ${D.items.slice(0, 8).map((it) => `<tr><td>${esc(it.en)}<span class="ta-sub ta-mono">${it.code}</span></td><td>${it.type === 'ASSET' ? chip(['Tracked', 'gold', 'tag']) : chip(['Consumable', 'neutral', 'package'])}</td><td>${it.unit}${it.pack ? `, ${it.pack[0]} (${it.pack[1]})` : ''}</td><td>${toggle(it.share ? 'Yes' : 'No', it.share)}</td><td>${toggle('Yes', true)}</td></tr>`).join('')}</tbody></table></div>`
    }
    return `${head('Settings', admin ? 'Master data, people and system settings. Every change is recorded in the audit log.' : 'Read only — auditors see settings but change nothing.')}
    <div class="ta-settings">
      <nav class="ta-card ta-sidenav">${nav.map(([id, label, icon]) => `<button data-go="screen=settings&view=${id}" ${view === id ? 'aria-current="page"' : ''}>${ic(icon, 17)}${label}</button>`).join('')}</nav>
      <section class="daily-panel" style="gap:14px">${body}</section>
    </div>`
  }

  // TCF Connect's own department page (PageFrame + DepartmentScreen), with the
  // department's ASSET program pinned above its categories: every department has one.
  function departmentPage(s) {
    const d = deptOf(s)
    const own = s.dept === MY_DEPT
    const name = programName(d)
    const note = own
      ? 'Your department’s store: what it holds, what is waiting for you, and the monthly count.'
      : `The ${esc(d.short)} store: see what ${esc(d.short)} shares with other departments, and ask for it.`
    const chips = own
      ? chip(['5 waiting for you', 'info', 'hourglass']) + chip(['September count running', 'warn', 'snowflake'])
      : chip([d.shared ? `${d.shared} items you can request` : 'Nothing shared yet', d.shared ? 'info' : 'neutral', 'package-search'])
    return `<div class="page"><div class="page__inner ta-deptpage">
      <button class="page__back" data-go="screen=dashboard&dept=${MY_DEPT}&viewer=member">${ic('arrow-left', 15)}TCF Connect</button>
      <header class="page__head"><img class="page__badge" src="${art(d.badge)}" alt=""><div class="page__heading"><h1 class="page__title">${esc(d.name)}</h1><p class="page__lede">${esc(d.tagline)}</p></div></header>
      <p class="page__label">In every department</p>
      <section class="daily-panel ta-program">
        <button class="ta-program__art" data-go="screen=${own ? 'dashboard' : 'catalogue'}&viewer=${own ? 'member' : 'visitor'}" aria-label="Open ${esc(name)}">${artwork(name)}</button>
        <div class="ta-program__text">
          <h2>${esc(name)}</h2>
          <p>${note}</p>
          <div class="ta-row">${chips}</div>
          <div class="ta-row">${btn(`Open ${name}`, { kind: 'action', icon: 'arrow-right', go: `screen=${own ? 'dashboard' : 'catalogue'}&viewer=${own ? 'member' : 'visitor'}` })}</div>
        </div>
      </section>
      <div class="dept-cats">
        <div class="dept-cats__bar"><p class="page__label">Categories</p><button type="button" class="dept-manage-open">${ic('sliders-horizontal', 15)}Manage</button></div>
        <div class="dept-tiles">${d.categories.map(([label, icon, count]) => `
          <button type="button" class="dept-tile"><span class="dept-tile__icon">${ic(icon, 24)}</span><span class="dept-tile__text"><span class="dept-tile__name">${esc(label)}</span><span class="dept-tile__count">${count} program${count === 1 ? '' : 's'}</span></span>${ic('chevron-right', 18, 'dept-tile__go')}</button>`).join('')}
        </div>
      </div>
    </div></div>`
  }

  function artSheet() {
    const labels = ['TCF ASSET', ...Object.values(DEPTS).map(programName)]
    const file = (label) => `art/${label.toLowerCase().replace(/&/g, '').replace(/\s+/g, '-')}-3840.png`
    return `<div class="page"><div class="page__inner ta-artsheet">
      <button class="page__back" data-go="screen=dashboard">${ic('arrow-left', 15)}Back to the prototype</button>
      <p class="home__eyebrow">Decision 7 · 2026-09-19</p>
      <h1 class="page__title">ASSET artwork</h1>
      <p class="page__lede">One drawing for every department; only the plate changes. It is drawn in code, so the name is always spelled right and a new department gets its picture automatically. Each has a 4K master (3840 × 3840, transparent).</p>
      <div class="ta-artgrid">${labels.map((label) => `
        <figure class="ta-card ta-artcard">${artwork(label)}<figcaption><strong>${esc(label)}</strong><a class="daily-link" href="${file(label)}" download>${ic('download', 14)} 4K PNG</a></figcaption></figure>`).join('')}
      </div>
      <p class="page__label">At the size TCF Connect shows it</p>
      <div class="ta-artsizes">
        <div class="daily-tools" style="min-height:0"><article class="daily-tool"><button class="daily-tool__open"><span class="ta-tileart">${artwork('IT ASSET')}</span><h3>IT ASSET</h3></button></article>
          <article class="daily-tool"><button class="daily-tool__open"><span class="ta-tileart">${artwork('Accounting ASSET')}</span><h3>Accounting ASSET</h3></button></article></div>
        <p class="ta-hint">${ic('info', 15)}<span>HOME’s “Frequently used” tiles, 1:1. The plate stays legible down to this size; the tile repeats the name underneath it as every other program does.</span></p>
      </div>
    </div></div>`
  }

  const VISITOR_SCREENS = ['catalogue', 'requisitions']

  const SCREENS = [
    { id: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard', roles: ALL, render: dashboard,
      empty: ['warehouse', 'The IT store is empty', 'Nothing has been received yet. Record the first delivery and it will show up here.', btn('Receive stock', { kind: 'action', icon: 'package-plus' })] },
    { id: 'store', label: 'My store', icon: 'warehouse', roles: ALL, render: store,
      empty: ['package-search', 'No items match', 'Nothing in the IT store matches “projector”. Try the Thai name or the item code, or clear the filters.', btn('Clear filters', { icon: 'x' })] },
    { id: 'catalogue', label: 'Request', icon: 'package-search', roles: REQUESTERS, render: catalogue,
      empty: ['building-2', 'The M&A store shares nothing yet', 'Its owner has not opened any item to other departments. Try another store, or ask M&A directly.', btn('Choose another store', { kind: 'action', icon: 'arrow-left' })] },
    { id: 'requisitions', label: 'My requests', icon: 'clipboard-list', roles: REQUESTERS, render: requisitions,
      empty: ['clipboard-list', 'No requisitions yet', 'When you ask a store for something, it shows up here with whose move it is.', btn('New requisition', { kind: 'action', icon: 'plus' })] },
    { id: 'approvals', label: 'Approvals', icon: 'clipboard-check', roles: ['SYS_ADMIN', 'DEPT_HEAD'], badge: 3, render: approvals, emptyTone: 'ok',
      empty: ['circle-check', 'Nothing waiting for you', 'Every requisition and adjustment for the IT store has been decided.', ''],
      deny: 'Only department heads and system administrators approve requisitions and adjustments. If you should be one, ask a system administrator.' },
    { id: 'issue', label: 'To issue', icon: 'package-minus', roles: ['SYS_ADMIN', 'STOCK_KEEPER'], badge: 2, render: issue, emptyTone: 'ok',
      empty: ['circle-check', 'Nothing to hand out', 'Approved requisitions for the IT store appear here until they are issued or closed.', ''],
      deny: 'Only the IT store’s stock keepers hand stock out.' },
    { id: 'documents', label: 'Documents', icon: 'files', roles: STOCK_ROLES, render: documents,
      empty: ['files', 'No documents yet', 'Receipts, issues, transfers and adjustments for the IT store will be listed here.', btn('New document', { kind: 'action', icon: 'plus' })],
      deny: 'Stock documents are for stock keepers, department heads and auditors.' },
    { id: 'counts', label: 'Counts', icon: 'list-checks', roles: STOCK_ROLES, render: counts,
      empty: ['calendar-check', 'No count for September yet', 'Open this month’s count when you are ready. A FREEZE count stops all movement in the store until it is approved.', btn('Open the September count', { kind: 'action', icon: 'plus' })],
      deny: 'Counts are for stock keepers, department heads and auditors.' },
    { id: 'reports', label: 'Reports', icon: 'chart-column', roles: STOCK_ROLES, render: reports,
      empty: ['chart-column', 'Nothing in this period', 'No movements between 1 and 30 September 2026. Choose a longer period or another store.', btn('Change period', { icon: 'calendar' })],
      deny: 'Reports are for stock keepers, department heads and auditors.' },
    { id: 'settings', label: 'Settings', icon: 'settings', roles: ['SYS_ADMIN', 'AUDITOR'], render: settings,
      empty: ['users', 'Nobody has a role yet', 'Everyone with a department can already request. Give someone a role to let them keep, approve or audit.', btn('Assign a role', { kind: 'action', icon: 'user-cog' })],
      deny: 'Settings are for system administrators.' },
    { id: 'item', label: 'Item', icon: 'package', roles: ALL, hidden: true, render: item,
      empty: ['history', 'No movements yet', 'This item has never moved in the IT store. Its stock card starts with the first receipt.', ''] },
    { id: 'entry', label: 'Department page', icon: 'building-2', roles: ALL, hidden: true, page: departmentPage, empty: ['building-2', '', '', ''] },
    { id: 'art', label: 'ASSET artwork', icon: 'image', roles: ALL, hidden: true, page: artSheet, empty: ['image', '', '', ''] }
  ]
  for (const id of ['catalogue', 'requisitions']) SCREENS.find((scr) => scr.id === id).deny = 'Auditors read everything and request nothing.'
  for (const scr of SCREENS) scr.deny ??= 'You do not have access to this page.'

  // ── states ───────────────────────────────────────────────────────────────

  const stateBlock = (tone, icon, title, text, actions = '', extra = '') =>
    `<section class="daily-panel"><div class="ta-state ${tone ? `ta-state--${tone}` : ''}"><span class="daily-icon">${ic(icon, 26)}</span><h2>${esc(title)}</h2><p>${text}</p>${actions ? `<div class="ta-row" style="justify-content:center">${actions}</div>` : ''}${extra}</div></section>`
  const details = (text) => `<details class="ta-details"><summary>Details for IT</summary><pre>${esc(text)}</pre></details>`

  function loading() {
    const row = '<div class="ta-skelrow"><span class="ta-skel"></span><span class="ta-skel"></span><span class="ta-skel"></span><span class="ta-skel"></span><span class="ta-skel"></span><span class="ta-skel"></span></div>'
    return `<div class="ta-head" aria-busy="true"><div style="display:grid;gap:10px"><span class="ta-skel" style="width:240px;height:26px"></span><span class="ta-skel" style="width:420px;height:14px"></span></div></div>
    <section class="daily-panel" aria-label="Loading"><div class="ta-toolbar"><span class="ta-skel" style="width:320px;height:38px"></span><span class="ta-skel" style="width:150px;height:38px"></span><span class="ta-skel" style="width:150px;height:38px"></span></div>
    <div class="ta-skelrows">${row.repeat(9)}</div></section>`
  }

  function content(s, scr) {
    if (!scr.roles.includes(s.role) || s.state === 'denied') {
      return stateBlock('warn', 'lock', 'You do not have access to this page', esc(scr.deny), btn('Back to the dashboard', { kind: 'action', icon: 'arrow-left', go: 'screen=dashboard&state=data' }))
    }
    if (s.state === 'loading') return loading()
    if (s.state === 'empty') return stateBlock(scr.emptyTone ?? '', scr.empty[0], scr.empty[1], esc(scr.empty[2]), scr.empty[3])
    if (s.state === 'error') {
      return stateBlock('danger', 'circle-alert', 'This page could not be loaded', 'Something went wrong on the server. Try again; if it keeps happening, send IT the details below.',
        btn('Try again', { kind: 'action', icon: 'refresh-cw' }) + btn('Copy details for IT', { icon: 'copy' }),
        details(`GET /api/v1/stock/balances?warehouseId=3\n500 INTERNAL_ERROR · traceId 0f7c2b9e\n30 Sep 2026 11:42:07 (Bangkok) · TCF Connect 0.5.0`))
    }
    return scr.render(s)
  }

  // Whole-module states: the server is unreachable, or this TCF Connect is too old.
  function moduleState(s) {
    if (s.state === 'offline') {
      return stateBlock('danger', 'server-off', 'TCF Asset cannot reach its server', 'TCF Connect itself is fine — only the asset server did not answer. Check the network and try again. If it stays down, send IT the details (spec 7.4).',
        btn('Try again', { kind: 'action', icon: 'refresh-cw' }) + btn('Copy details for IT', { icon: 'copy' }),
        details('GET https://tcf-asset.invalid/api/v1/health\nNo answer after 10 s (ECONNREFUSED)\n30 Sep 2026 11:42:07 (Bangkok) · TCF Connect 0.5.0'))
    }
    if (s.state === 'outdated') {
      return stateBlock('warn', 'refresh-cw', 'Please update TCF Connect', 'This copy of TCF Connect (0.4.2) is older than the asset server accepts (0.5.0 or later). Install the update IT sent, then open TCF Asset again.',
        btn('Back to TCF Connect home', { kind: 'action', icon: 'house' }))
    }
    return ''
  }

  // ── dialogs ──────────────────────────────────────────────────────────────

  function dialog(s) {
    const busy = s.state === 'saving'
    const wrap = (title, body, foot) => `<div class="ta-overlay"><div class="home-dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="home-dialog__head"><h2>${esc(title)}</h2><button aria-label="Close" data-go="dialog=">${ic('x', 20)}</button></div>${body}<div class="ta-dialog-foot">${foot}</div></div></div>`
    switch (s.dialog) {
      case 'post':
        return wrap('Post RCV-202609-0013?', `
          <p>Posting moves the stock now. It can only be undone by a reversal — a new document that does the opposite.</p>
          <div class="ta-effect">
            <div><span>A4 paper 80 gsm · Cabinet A, shelf 2</span><b>4,500 → 9,500 sheets <span class="ta-plus">(+10 reams)</span></b></div>
            <div><span>USB-C cable 1 m · Shelf C3</span><b>34 → 54 <span class="ta-plus">(+20)</span></b></div>
            <div><span>Lenovo ThinkPad T14 · Locked cage</span><b>3 → 5 <span class="ta-plus">(+2)</span></b></div>
          </div>
          <div style="display:grid;gap:8px"><span class="ta-muted ta-small">${ic('tag', 13)} Tag the two new laptops</span>
            <div class="ta-formgrid" style="grid-template-columns:1fr 1fr"><span class="ta-muted ta-small">Asset tag</span><span class="ta-muted ta-small">Serial number (optional)</span><input class="ta-input" value="IT-NB-0044" aria-label="Asset tag, piece 1"><input class="ta-input" value="PF3ZK21C" aria-label="Serial number, piece 1"><input class="ta-input" value="IT-NB-0045" aria-label="Asset tag, piece 2"><input class="ta-input" placeholder="—" aria-label="Serial number, piece 2"></div></div>
          <p class="ta-muted ta-small">Posting date 30 Sep 2026 · September is open for the IT store.</p>`,
          btn('Back to edit', { go: 'dialog=', disabled: busy }) + btn(busy ? 'Posting…' : 'Post receipt', { kind: 'commit', icon: 'check', busy }))
      case 'issue':
        return wrap('Issue to Somchai Phanit (Accounting)?', `
          <p>This hands over 2 reams of A4 paper from Cabinet A, shelf 2 and completes REQ-202609-0019.</p>
          <div class="ta-effect"><div><span>A4 paper 80 gsm · IT store</span><b>4,500 → 3,500 sheets <span class="ta-minus">(−2 reams)</span></b></div></div>
          <p class="ta-muted ta-small">Somchai Phanit is asked to confirm receipt afterwards.</p>`,
          btn('Not yet', { go: 'dialog=', disabled: busy }) + btn(busy ? 'Issuing…' : 'Issue now', { kind: 'commit', icon: 'package-minus', busy }))
      case 'reject':
        return wrap('Reject REQ-202609-0023?', `
          <p>Kanya Srisuk (Legal) will see your reason. A rejected requisition is final — they would have to ask again.</p>
          <label class="ta-field">Reason <span class="ta-muted ta-small">(required)</span><textarea class="ta-textarea">We have only 2 toners left and reorder at 3. Please ask again after the delivery on 3 Oct.</textarea></label>`,
          btn('Keep it', { go: 'dialog=' }) + btn('Reject', { kind: 'danger', icon: 'circle-x', busy }))
      case 'approve-count':
        return wrap('Approve the September differences?', `
          <p>The IT store will be adjusted to what was counted, in one adjustment document that refers to this count. The freeze lifts straight after.</p>
          <div class="ta-effect">
            <div><span>A4 paper 80 gsm · Lost</span><b class="ta-minus">−1,000 sheets</b></div>
            <div><span>LAN cable Cat6 3 m · Lost</span><b class="ta-minus">−1</b></div>
            <div><span>Whiteboard marker, black · Data error</span><b class="ta-plus">+2</b></div>
            <div><span>Samsung 870 EVO SSD 1 TB · Lost — piece IT-SSD-0007</span><b class="ta-minus">−1</b></div>
          </div>`,
          btn('Not yet', { go: 'dialog=' }) + btn(busy ? 'Approving…' : 'Approve and adjust', { kind: 'commit', icon: 'check', busy }))
      case 'close-count':
        return wrap('Close September 2026 for the IT store?', `
          <div class="ta-effect">
            <div><span>Accuracy recorded</span><b>10 of 14 lines · 71.43%</b></div>
            <div><span>Locked for the IT store</span><b>September 2026 and every month before it</b></div>
          </div>
          <p>Nothing can be posted into a locked month again, and a closed count cannot be reopened from TCF Asset.</p>`,
          btn('Not yet', { go: 'dialog=' }) + btn(busy ? 'Closing…' : 'Close September', { kind: 'commit', icon: 'lock', busy }))
      case 'assign-role':
        return wrap('Assign a role', `
          <label class="ta-field">Person${select(['Kanya Srisuk · TH1301 · Legal'])}</label>
          <div class="ta-field">Role<div class="ta-seg"><button aria-pressed="false">Department head</button><button aria-pressed="true">Stock keeper</button><button aria-pressed="false">Auditor</button><button aria-pressed="false">System administrator</button></div></div>
          <label class="ta-field">Store${select(['Legal Store · WH-LEGAL'])}</label>
          <p class="ta-hint">${ic('info', 15)}<span>Everyone with a department can already request items. Stock keepers receive, hand out and count one store.</span></p>`,
          btn('Cancel', { go: 'dialog=' }) + btn('Assign', { kind: 'action', icon: 'check', busy }))
      default:
        return ''
    }
  }

  // ── prototype controls (not part of the design) ──────────────────────────

  function review(s) {
    const opts = (name, values) => `<select data-set="${name}">${values.map(([value, label]) => `<option value="${value}" ${s[name] === value ? 'selected' : ''}>${label}</option>`).join('')}</select>`
    return `<aside class="ta-review" aria-label="Prototype controls"><b>PROTOTYPE</b>
      ${opts('screen', SCREENS.map((scr) => [scr.id, scr.id === 'item' ? 'Item detail' : scr.label]))}
      ${opts('dept', Object.entries(DEPTS).map(([key, d]) => [key, programName(d)]))}
      ${opts('viewer', [['member', 'Member of this department'], ['visitor', 'From another department']])}
      ${opts('state', [['data', 'With data'], ['loading', 'Loading'], ['empty', 'Empty'], ['error', 'Error'], ['denied', 'No permission'], ['saving', 'Saving (in a dialog)'], ['offline', 'Server unreachable'], ['outdated', 'Client too old']])}
      ${opts('role', ALL.map((role) => [role, role]))}
      ${opts('frozen', [['yes', 'Store frozen'], ['no', 'Store open']])}
      ${opts('dialog', [['', 'No dialog'], ['post', 'Post receipt'], ['issue', 'Issue'], ['reject', 'Reject'], ['approve-count', 'Approve count'], ['close-count', 'Close count'], ['assign-role', 'Assign role']])}
    </aside>`
  }

  // ── render ───────────────────────────────────────────────────────────────

  function render() {
    const s = read()
    if (isVisitor(s) && !VISITOR_SCREENS.includes(s.screen) && !['entry', 'art'].includes(s.screen)) s.screen = 'catalogue'
    const scr = SCREENS.find((candidate) => candidate.id === s.screen) ?? SCREENS[0]
    const d = deptOf(s)
    if (scr.page) {
      document.body.classList.toggle('is-capture', s.capture === '1')
      document.getElementById('app').innerHTML = `${scr.page(s)}${review(s)}`
      document.title = `${scr.label} (prototype)`
      return
    }
    document.body.classList.toggle('is-capture', s.capture === '1')
    const whole = moduleState(s)
    document.getElementById('app').innerHTML = `<div class="home ta">${topbar(s)}<main class="ta-main">
      <div class="ta-crumbs"><button class="ta-back" data-go="screen=entry">${ic('arrow-left', 15)}${esc(d.name)}</button><p class="home__eyebrow">${esc(programName(d))} · ${esc(d.store)}</p></div>
      ${whole || `${tabs(s)}${frozenBanner(s)}${content(s, scr)}`}
    </main></div>${dialog(s)}${review(s)}`
    document.title = `${programName(d)} — ${scr.hidden ? 'Item' : scr.label} (prototype)`
  }

  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-go], [data-dialog]')
    if (!target || target.disabled) return
    if (target.dataset.dialog) return go({ dialog: target.dataset.dialog })
    go(Object.fromEntries(new URLSearchParams(target.dataset.go)))
  })
  document.addEventListener('change', (event) => {
    const name = event.target.dataset?.set
    if (name) go({ [name]: event.target.value })
  })
  window.addEventListener('hashchange', render)
  render()
})()
