// C7 end to end: real portal + admin pages (copies pointed at local practice servers), made-up people.
// "Closing the browser" is simulated by opening a brand-new tab: a new tab has empty session memory,
// exactly like a browser that was closed and opened again.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import { createRequire } from 'node:module'
import { buildPracticeSite, findChrome } from '../helpers/practice-pages.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(here, '../..')
createRequire(import.meta.url)('../helpers/practice-only.js').assertPracticeOnly({ needs: ['database', 'signin', 'files'] })
const run = fs.mkdtempSync(path.join(os.tmpdir(), 'gvj-signin-')), siteDir = path.join(run, 'site')

buildPracticeSite(REPO, siteDir)

let ok = 0, bad = 0
const check = (n, c, x = '') => { c ? ok++ : bad++; console.log((c ? 'ok   ' : 'FAIL ') + n + (c ? '' : '  -> ' + x)) }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const PASS = 'local-test-only-1'
const signUp = async email => (await (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASS }) })).json()).localId
await signUp('amara@example.test')
await signUp('office@globalvisajourneys.com')

const serve = port => createServer((req, res) => {
  const name = path.basename(decodeURIComponent(req.url.split('?')[0])), file = path.join(siteDir, name)
  if (!name || !fs.existsSync(file)) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': name.endsWith('.css') ? 'text/css' : name.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' })
  res.end(fs.readFileSync(file))
}).listen(port)
const servers = [serve(5500), serve(5501)] // portal and admin on separate addresses
const PORTAL = 'http://localhost:5500/portal.html'
const ADMIN = 'http://localhost:5501/admin.html'

const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=9334', `--user-data-dir=${path.join(run, 'profile')}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
const errors = []
const tabs = []
// A "tab" = its own connection to Chrome with empty session memory.
const openTab = async url => {
  const t = await (await fetch('http://127.0.0.1:9334/json/new?about:blank', { method: 'PUT' })).json()
  const ws = new WebSocket(t.webSocketDebuggerUrl)
  await new Promise(r => ws.addEventListener('open', r))
  let id = 0; const waiting = new Map()
  ws.addEventListener('message', m => {
    const d = JSON.parse(m.data)
    if (d.id) { waiting.get(d.id)?.(d); waiting.delete(d.id) }
    if (d.method === 'Runtime.exceptionThrown') errors.push(url + ': ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text))
  })
  const send = (method, params = {}) => new Promise((res, rej) => { const n = ++id; waiting.set(n, d => d.error ? rej(new Error(method + ' ' + d.error.message)) : res(d.result)); ws.send(JSON.stringify({ id: n, method, params })) })
  const tab = {
    send,
    js: async code => (await send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true })).result.value,
    until: async (code, label) => { for (let i = 0; i < 100; i++) { if (await tab.js(code)) return true; await sleep(200) } throw new Error('timed out: ' + label + ' | page says: ' + (await tab.js('document.body.innerText.slice(0,200)'))) },
    close: async () => { ws.close(); await fetch('http://127.0.0.1:9334/json/close/' + t.id) }
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['*google-analytics*', '*googletagmanager*', '*tawk.to*', '*workers.dev*', '*facebook.net*'] })
  await send('Page.navigate', { url })
  await sleep(800); await tab.until('document.readyState === "complete"', url)
  tabs.push(tab)
  return tab
}
const IDB_COUNT = `new Promise(res => { const r = indexedDB.open('firebaseLocalStorageDb'); r.onerror = () => res(0); r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains('firebaseLocalStorage')) return res(0); const q = db.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll(); q.onsuccess = () => res(q.result.filter(x => /authUser/.test(x.fbase_key)).length); q.onerror = () => res(0) } })`
const memory = tab => tab.js(`(async () => ({ local: Object.keys(localStorage).filter(k => /authUser/.test(k)).length, session: Object.keys(sessionStorage).filter(k => /authUser/.test(k)).length, idb: await (${IDB_COUNT}) }))()`)
const onView = (tab, v) => tab.js(`document.getElementById('view-${v}')?.classList.contains('active')`)
const waitReady = (tab, fn, field) => tab.until(`typeof window.${fn} === 'function' && !!document.getElementById('${field}') && (document.getElementById('view-login').classList.contains('active') || document.getElementById('view-dashboard').classList.contains('active'))`, 'page ready')
const signIn = async (tab, kind, tick) => {
  const [email, pass, box, fn, want] = kind === 'portal'
    ? ['login-email', 'login-password', 'keep-signed-in', 'doLogin', 'amara@example.test']
    : ['admin-email', 'admin-password', 'keep-signed-in', 'doAdminLogin', 'office@globalvisajourneys.com']
  await tab.js(`document.getElementById('${email}').value='${want}'; document.getElementById('${pass}').value='${PASS}'; const b=document.getElementById('${box}'); if (b) b.checked=${tick}; ${fn}(); true`)
  await tab.until(`document.getElementById('view-dashboard').classList.contains('active')`, kind + ' dashboard')
  await sleep(500)
}

try {
  for (let i = 0; i < 50; i++) { await sleep(300); try { await fetch('http://127.0.0.1:9334/json/version'); break } catch {} }

  for (const [kind, url, fn, field, out] of [['portal', PORTAL, 'doLogin', 'login-email', 'doLogout'], ['admin', ADMIN, 'doAdminLogin', 'admin-email', 'doAdminLogout']]) {
    // ---------- box left unticked (shared computer)
    let tab = await openTab(url); await waitReady(tab, fn, field)
    check(`${kind}: the "keep me signed in" box exists`, await tab.js(`!!document.getElementById('keep-signed-in')`))
    check(`${kind}: the box starts unticked`, await tab.js(`document.getElementById('keep-signed-in')?.checked === false`))
    await signIn(tab, kind, false)
    let m = await memory(tab)
    check(`${kind}: unticked -> sign-in is NOT saved for later (long-term memory empty)`, m.local === 0 && m.idb === 0, JSON.stringify(m))
    check(`${kind}: unticked -> sign-in lives only in this tab`, m.session === 1, JSON.stringify(m))
    await tab.send('Page.reload'); await sleep(1500)
    await tab.until(`document.getElementById('view-dashboard').classList.contains('active') || document.getElementById('view-login').classList.contains('active')`, 'reloaded')
    check(`${kind}: unticked -> a refresh in the same tab keeps you signed in`, await onView(tab, 'dashboard'))
    const next = await openTab(url); await sleep(1500)
    await next.until(`document.getElementById('view-dashboard').classList.contains('active') || document.getElementById('view-login').classList.contains('active')`, 'new tab settled')
    check(`${kind}: unticked -> browser closed and reopened shows the sign-in page`, await onView(next, 'login'))
    check(`${kind}: ...and the dashboard is not showing`, !(await onView(next, 'dashboard')))
    await tab.js(`${out}(); true`); await sleep(500)
    await tab.close(); await next.close()

    // ---------- box ticked (own phone)
    tab = await openTab(url); await waitReady(tab, fn, field)
    await signIn(tab, kind, true)
    m = await memory(tab)
    check(`${kind}: ticked -> sign-in is saved for later`, m.local + m.idb >= 1, JSON.stringify(m))
    check(`${kind}: ticked -> nothing extra left only in the tab`, m.session === 0, JSON.stringify(m))
    const again = await openTab(url); await sleep(1500)
    await again.until(`document.getElementById('view-dashboard').classList.contains('active') || document.getElementById('view-login').classList.contains('active')`, 'reopened settled')
    check(`${kind}: ticked -> browser closed and reopened is still signed in`, await onView(again, 'dashboard'))
    await again.js(`${out}(); true`); await sleep(800)
    const after = await openTab(url); await sleep(1500)
    await after.until(`document.getElementById('view-dashboard').classList.contains('active') || document.getElementById('view-login').classList.contains('active')`, 'after logout settled')
    check(`${kind}: signing out really signs out (even with the box ticked)`, await onView(after, 'login'))
    m = await memory(after)
    check(`${kind}: nothing is left behind after signing out`, m.local === 0 && m.idb === 0 && m.session === 0, JSON.stringify(m))
    await tab.close(); await again.close(); await after.close()

    // ---------- wrong password does not break the next try
    tab = await openTab(url); await waitReady(tab, fn, field)
    const [e, p] = kind === 'portal' ? ['login-email', 'login-password'] : ['admin-email', 'admin-password']
    await tab.js(`document.getElementById('${e}').value='${kind === 'portal' ? 'amara@example.test' : 'office@globalvisajourneys.com'}'; document.getElementById('${p}').value='wrong-password'; ${fn}(); true`)
    await sleep(1500)
    check(`${kind}: a wrong password leaves you on the sign-in page`, await onView(tab, 'login'))
    await signIn(tab, kind, false)
    check(`${kind}: and the next correct try works`, await onView(tab, 'dashboard'))
    await tab.js(`${out}(); true`); await sleep(500); await tab.close()
  }
  check('no script errors on any page', errors.length === 0, errors.slice(0, 3).join(' | '))
} catch (e) {
  bad++; console.log('FAIL stopped: ' + e.message.slice(0, 500))
} finally {
  chrome.kill(); servers.forEach(s => s.close())
  console.log(`${ok} passed, ${bad} failed`)
  process.exit(bad ? 1 : 0)
}
