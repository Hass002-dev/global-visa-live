// B5 end to end: real portal and admin pages (copies), local emulators, made-up people.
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
const run = fs.mkdtempSync(path.join(os.tmpdir(), 'gvj-uploads-')), siteDir = path.join(run, 'site'), downloads = path.join(run, 'downloads')
fs.mkdirSync(siteDir, { recursive: true }); fs.mkdirSync(downloads, { recursive: true })

// ---- copies of the pages that talk only to the practice servers
buildPracticeSite(REPO, siteDir)

let ok = 0, bad = 0
const check = (n, c, x = '') => { c ? ok++ : bad++; console.log((c ? 'ok   ' : 'FAIL ') + n + (c ? '' : '  -> ' + x)) }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const DB = 'http://127.0.0.1:8080/v1/projects/demo-gvj/databases/(default)/documents/'
const owner = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }
const enc = v => Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } } : { stringValue: v }
const dec = v => v.mapValue ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, dec(x)])) : v.arrayValue ? (v.arrayValue.values || []).map(dec) : v.stringValue
const put = (p, o) => fetch(DB + p, { method: 'PATCH', headers: owner, body: JSON.stringify({ fields: enc(o).mapValue.fields }) })
const get = async p => { const d = await (await fetch(DB + p, { headers: owner })).json(); return d.fields ? dec({ mapValue: d }) : {} }
const pdf = text => Buffer.from(`%PDF-1.4\n% made-up test file: ${text}\n%%EOF\n`)
const store = (p, bytes) => fetch(`http://127.0.0.1:9199/v0/b/demo-gvj.appspot.com/o?name=${encodeURIComponent(p)}`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/pdf' }, body: bytes })
const signUp = async email => (await (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASS }) })).json()).localId
const PASS = 'local-test-only-1'

const amara = await signUp('amara@example.test')
await signUp('office@globalvisajourneys.com')
const oldLink = 'https://firebasestorage.googleapis.com/v0/b/global-visa-journeys.firebasestorage.app/o/clients%2Fkofi%2Fbank%2Fb.pdf?alt=media&token=OLDTOKEN'
await store('clients/kofi/bank/b.pdf', pdf('old bank'))
await store('clients/kofi/employment/x.pdf', pdf('odd name'))
await put('clients/kofi', {
  email: 'kofi@example.test', firstName: 'Kofi', lastName: 'Test', status: 'payment_confirmed', statusUpdatedAt: '2026-12-01T00:00:00.000Z',
  documents: {
    bank: { filename: 'b.pdf', url: oldLink, uploadedAt: '2026-11-01T00:00:00.000Z', path: 'clients/kofi/bank/b.pdf' },
    employment: { filename: 'invoice.exe', uploadedAt: '2026-12-01T00:00:00.000Z', path: 'clients/kofi/employment/x.pdf' },
    payslips: { filename: 'p.pdf', uploadedAt: '2026-12-01T00:00:00.000Z', path: `clients/${amara}/passport/other.pdf` },
    ties: { filename: 'gone.pdf', uploadedAt: '2026-12-01T00:00:00.000Z', path: 'clients/kofi/ties/gone.pdf' }
  }
})
const passportFile = path.join(run, 'My Passport.pdf'), letterFile = path.join(run, 'letter.pdf')
fs.writeFileSync(passportFile, pdf('passport')); fs.writeFileSync(letterFile, pdf('letter'))

const serve = port => createServer((req, res) => {
  const name = path.basename(decodeURIComponent(req.url.split('?')[0])), file = path.join(siteDir, name)
  if (!name || !fs.existsSync(file)) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': name.endsWith('.css') ? 'text/css' : name.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' })
  res.end(fs.readFileSync(file))
}).listen(port)
const servers = [serve(5500), serve(5501)] // two addresses so the two sign-ins stay separate
const PORTAL = 'http://localhost:5500/portal.html', ADMIN = 'http://localhost:5501/admin.html'

const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${path.join(run, 'profile')}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
let ws
try {
  let target
  for (let i = 0; i < 50 && !target; i++) { await sleep(300); try { target = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find(t => t.type === 'page') } catch {} }
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise(r => ws.addEventListener('open', r))
  let id = 0; const waiting = new Map(), errors = [], consoleLines = []
  ws.addEventListener('message', m => {
    const d = JSON.parse(m.data)
    if (d.id) { waiting.get(d.id)?.(d); waiting.delete(d.id) }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text)
    if (d.method === 'Runtime.consoleAPICalled') consoleLines.push(d.params.args.map(a => a.value ?? a.description ?? '').join(' '))
  })
  const send = (method, params = {}) => new Promise((res, rej) => { const n = ++id; waiting.set(n, d => d.error ? rej(new Error(method + ' ' + d.error.message)) : res(d.result)); ws.send(JSON.stringify({ id: n, method, params })) })
  const js = async code => (await send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true })).result.value
  const until = async (code, label) => { for (let i = 0; i < 150; i++) { if (await js(code)) return true; await sleep(200) } throw new Error('timed out: ' + label + ' | page says: ' + (await js('document.body.innerText.slice(0,300)'))) }
  const go = async url => { await send('Page.navigate', { url }); await sleep(800); await until('document.readyState === "complete"', url) }
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  const shot = async name => fs.writeFileSync(path.join(here, name + '.png'), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'))
  const chooseFile = async (selector, file) => {
    const { root } = await send('DOM.getDocument')
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
    await send('DOM.setFileInputFiles', { nodeId, files: [file] })
  }
  const record = async test => { for (let i = 0; i < 100; i++) { const r = await get('clients/' + amara); if (test(r)) return r; await sleep(200) } return get('clients/' + amara) }

  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('DOM.enable')
  await send('Network.setBlockedURLs', { urls: ['*google-analytics*', '*googletagmanager*', '*tawk.to*', '*workers.dev*', '*facebook.net*'] })
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })

  // ---- client uploads in the portal
  await size(1300, 900)
  await go(PORTAL)
  await until('typeof window.doLogin === "function" && !!document.getElementById("login-email")', 'portal ready')
  await sleep(800)
  await js(`document.getElementById('login-email').value='amara@example.test'; document.getElementById('login-password').value='${PASS}'; doLogin(); true`)
  await until('!!document.getElementById("upload-btn-passport") && document.getElementById("view-dashboard").classList.contains("active")', 'dashboard')
  await record(r => r.email)
  await js('triggerUpload("passport"); true'); await chooseFile('#file-input-global', passportFile)
  let r = await record(x => x.documents?.passport)
  check('the passport upload is saved', !!r.documents?.passport?.path, JSON.stringify(r.documents))
  check('no link is saved with it', !!r.documents?.passport && !('url' in r.documents.passport), JSON.stringify(r.documents?.passport))
  await js('addAdditionalDocCard(); true')
  const card = await js('document.getElementById("additional-doc-cards").lastElementChild.id')
  await js(`document.getElementById('${card}-label').value='Sponsor letter'; true`)
  await chooseFile(`#${card}-input`, letterFile)
  r = await record(x => x.additionalDocuments?.length)
  check('the extra document is saved', !!r.additionalDocuments?.[0]?.path, JSON.stringify(r.additionalDocuments))
  check('no link is saved with the extra document', !!r.additionalDocuments?.[0] && !('fileURL' in r.additionalDocuments[0]), JSON.stringify(r.additionalDocuments))
  check('nothing in the record opens without signing in', !/token=|alt=media/.test(JSON.stringify(r)), JSON.stringify(r).slice(0, 300))

  // ---- D9: a program renamed .pdf is refused in the browser, before any upload
  const fakeFile = path.join(run, 'statement.pdf')
  fs.writeFileSync(fakeFile, Buffer.from('MZ\x90\x00\x03\x00\x00\x00 made-up fake program', 'latin1'))
  const NOT_REAL = 'This file is not a real PDF or photo'
  await js('triggerUpload("bank"); true'); await chooseFile('#file-input-global', fakeFile)
  await until(`(document.getElementById('upload-pct-bank')?.innerText || '').includes('${NOT_REAL}')`, 'fake file message')
    .then(() => check('a fake PDF is refused with a clear message', true)).catch(e => check('a fake PDF is refused with a clear message', false, e.message.slice(0, 200)))
  await js('addAdditionalDocCard(); true')
  const fakeCard = await js('document.getElementById("additional-doc-cards").lastElementChild.id')
  await js(`document.getElementById('${fakeCard}-label').value='Fake'; true`)
  await chooseFile(`#${fakeCard}-input`, fakeFile)
  await until(`(document.getElementById('${fakeCard}-status')?.innerText || '').includes('${NOT_REAL}')`, 'fake extra document message')
    .then(() => check('a fake extra document is refused with a clear message', true)).catch(e => check('a fake extra document is refused with a clear message', false, e.message.slice(0, 200)))
  await sleep(1500)
  r = await get('clients/' + amara)
  check('nothing is saved for the fake files', !r.documents?.bank && (r.additionalDocuments || []).length === 1, JSON.stringify(r.documents) + ' / ' + (r.additionalDocuments || []).length)
  await go(PORTAL)
  await until('document.getElementById("additional-doc-saved")?.innerText.includes("Sponsor letter")', 'saved list after reload')
  check('the client still sees their uploads after a refresh', true)
  await sleep(1000)
  check('no link is printed in the browser console', !consoleLines.some(l => /token=|alt=media/.test(l)), (consoleLines.find(l => /token=|alt=media/.test(l)) || '').slice(0, 200))

  // ---- admin downloads
  await go(ADMIN)
  await until('typeof window.doAdminLogin === "function" && !!document.getElementById("admin-email")', 'admin ready')
  await sleep(800)
  await js(`document.getElementById('admin-email').value='office@globalvisajourneys.com'; document.getElementById('admin-password').value='${PASS}'; doAdminLogin(); true`)
  await until('document.getElementById("client-tbody").innerText.includes("amara@example.test")', 'client list')
  const modal = 'document.getElementById("modal-docs-body")'
  const noLinks = () => js('!/token=|alt=media|firebasestorage/.test(document.getElementById("modal-docs-body").innerHTML)')
  const press = part => js(`(() => { const b = [...${modal}.querySelectorAll('button')].find(b => (b.dataset.path || '').includes(${JSON.stringify(part)})); if (!b) return false; b.click(); return true })()`)
  const arrived = async bytes => { for (let i = 0; i < 75; i++) { for (const f of fs.readdirSync(downloads)) { if (!f.endsWith('.crdownload') && fs.readFileSync(path.join(downloads, f)).equals(bytes)) return f } await sleep(200) } return '' }

  await js(`openDocsModal('${amara}'); true`)
  check('the admin window holds no file links', await noLinks())
  await shot('admin-docs')
  await press('/passport/')
  const got = await arrived(pdf('passport'))
  check('admin can download the passport, same file', !!got, fs.readdirSync(downloads).join(', '))
  check('the downloaded file ends in .pdf', got.endsWith('.pdf'), got)
  await press('/additional/')
  check('admin can download the extra document', !!(await arrived(pdf('letter'))), fs.readdirSync(downloads).join(', '))

  await js(`openDocsModal('kofi'); true`)
  check('an old saved link is not shown', await noLinks())
  await press('kofi/bank/')
  check('an older upload still downloads', !!(await arrived(pdf('old bank'))), fs.readdirSync(downloads).join(', '))
  await press('kofi/employment/')
  const odd = await arrived(pdf('odd name'))
  check('a PDF named like a program is saved as .pdf', odd.endsWith('.pdf') && !odd.endsWith('.exe'), odd)
  check('a path into another client folder is not offered', !(await press('/passport/other.pdf')) && await js(`${modal}.innerText.includes('File unavailable')`))
  await press('kofi/ties/')
  await until(`${modal}.innerText.includes('File not found. It may have been blocked as unsafe')`, 'missing file message').then(() => check('a missing file shows a clear message', true)).catch(e => check('a missing file shows a clear message', false, e.message.slice(0, 200)))
  check('no script errors', errors.length === 0, errors.slice(0, 3).join(' | '))
} catch (e) {
  bad++; console.log('FAIL stopped: ' + e.message.slice(0, 500))
} finally {
  ws?.close(); chrome.kill(); servers.forEach(s => s.close())
  console.log(`${ok} passed, ${bad} failed`)
  process.exit(bad ? 1 : 0)
}
