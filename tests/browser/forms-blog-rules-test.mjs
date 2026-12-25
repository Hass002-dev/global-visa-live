// The real form pages, the blog listing and the admin blog table, against the PRACTICE database
// with the Firestore rules as they are live (the App Check line switched off, as it is live today).
//
//   npm run test:practice      (runs this inside the emulators, with made-up people only)
//
// Checks that the tighter rules still accept everything the real pages send:
//   - the homepage enquiry copy (also a very long message, which the page now trims),
//   - every result the student and work quizzes can produce, and a real "Save My Results" click,
//   - the blog listing still shows live posts,
//   - the admin blog buttons work, and a post ID that tries to carry code never runs.
// The Google sheet script and Cloudflare's robot check are pretend; nothing leaves this computer
// except the page's own libraries.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { pointAtPracticeServers, findChrome } from '../helpers/practice-pages.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(here, '../..')
createRequire(import.meta.url)('../helpers/practice-only.js').assertPracticeOnly({ needs: ['database', 'signin'] })

let ok = 0, bad = 0
const check = (name, passed, detail = '') => { passed ? ok++ : bad++; console.log((passed ? 'ok   ' : 'FAIL ') + name + (passed ? '' : '  -> ' + String(detail).slice(0, 400))) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- the practice database, with the rules as they are live (no App Check) -----------------------
const PROJECT = process.env.GCLOUD_PROJECT
const DB_HOST = 'http://' + process.env.FIRESTORE_EMULATOR_HOST
const DB = `${DB_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/`
const owner = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }
const realRules = fs.readFileSync(path.join(REPO, 'firestore.rules'), 'utf8')
async function loadRules(text) {
  const res = await fetch(`${DB_HOST}/emulator/v1/projects/${PROJECT}:securityRules`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: text }] } }),
  })
  if (!res.ok) throw new Error('the practice database did not accept the rules: ' + (await res.text()).slice(0, 300))
}
await loadRules(realRules.replace(/request\.app != null/g, 'true'))

const enc = (v) => v instanceof Date ? { timestampValue: v.toISOString() }
  : typeof v === 'boolean' ? { booleanValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } }
  : v && typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } }
  : { stringValue: String(v) }
const dec = (v) => v.mapValue ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, dec(x)]))
  : v.arrayValue ? (v.arrayValue.values || []).map(dec) : v.timestampValue ? new Date(v.timestampValue) : 'booleanValue' in v ? v.booleanValue : v.stringValue
const putAsOwner = (docPath, data) => fetch(DB + docPath, { method: 'PATCH', headers: owner, body: JSON.stringify({ fields: enc(data).mapValue.fields }) })
const listAsOwner = async (collection) => ((await (await fetch(DB + collection + '?pageSize=300', { headers: owner })).json()).documents || [])
  .map((d) => ({ id: d.name.split('/').pop(), ...dec({ mapValue: d }) }))
const getAsOwner = async (docPath) => { const res = await fetch(DB + docPath, { headers: owner }); return res.status === 200 ? dec({ mapValue: await res.json() }) : null }

// ---- practice copies of the pages ----------------------------------------------------------------
// The form pages and the blog listing only use the database: swap in the made-up project, connect
// the practice database and let the page's protection rule reach it. Nothing else changes.
function pointFormPageAtPracticeDatabase(html, pageName) {
  let page = html.replace(/\r\n/g, '\n').replace(/const firebaseConfig = \{[\s\S]*?\n\s*\};/,
    "const firebaseConfig = { apiKey: 'demo-key', authDomain: 'demo-gvj.firebaseapp.com', projectId: 'demo-gvj', storageBucket: 'demo-gvj.appspot.com', appId: 'demo' };")
  if (page.includes('global-visa-journeys.firebaseapp.com')) throw new Error('live settings were left in ' + pageName)
  const sdk = (page.match(/from "(https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-firestore\.js)"/) || [])[1]
  if (!sdk) throw new Error('no Firestore library found in ' + pageName)
  page = page.replace(/^(\s*)import \{ initializeApp \}/m, `$1import { connectFirestoreEmulator } from "${sdk}";\n$1import { initializeApp }`)
  page = page.replace(/(const db\s*=\s*getFirestore\(app\);)/, "$1\nconnectFirestoreEmulator(db, '127.0.0.1', 8080);")
  page = page.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*?)connect-src /, '$1connect-src http://127.0.0.1:8080 ')
  if (!page.includes('connectFirestoreEmulator(db') || !page.includes('connect-src http://127.0.0.1:8080')) throw new Error('the practice database was not connected in ' + pageName)
  return page
}
const practicePages = {
  '/index.html': pointFormPageAtPracticeDatabase(fs.readFileSync(path.join(REPO, 'index.html'), 'utf8'), 'index.html'),
  '/student.html': pointFormPageAtPracticeDatabase(fs.readFileSync(path.join(REPO, 'student.html'), 'utf8'), 'student.html'),
  '/work.html': pointFormPageAtPracticeDatabase(fs.readFileSync(path.join(REPO, 'work.html'), 'utf8'), 'work.html'),
  '/blog/index.html': pointFormPageAtPracticeDatabase(fs.readFileSync(path.join(REPO, 'blog', 'index.html'), 'utf8'), 'blog/index.html'),
  '/admin.html': pointAtPracticeServers(fs.readFileSync(path.join(REPO, 'admin.html'), 'utf8'), 'admin.html'),
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' }
const server = createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (practicePages[urlPath]) { res.writeHead(200, { 'Content-Type': TYPES['.html'] }); return res.end(practicePages[urlPath]) }
  const file = path.join(REPO, urlPath)
  if (/^\/(_private|\.git|node_modules)(\/|$)/.test(urlPath) || !file.startsWith(REPO) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' })
  res.end(fs.readFileSync(file))
}).listen(5510)
const SITE = 'http://localhost:5510'

// ---- Chrome ----------------------------------------------------------------------------------------
const run = fs.mkdtempSync(path.join(os.tmpdir(), 'gvj-forms-rules-'))
const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=9334', `--user-data-dir=${path.join(run, 'profile')}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
let ws
try {
  let target
  for (let i = 0; i < 50 && !target; i++) { await sleep(300); try { target = (await (await fetch('http://127.0.0.1:9334/json/list')).json()).find((t) => t.type === 'page') } catch {} }
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  let id = 0; const waiting = new Map(), errors = []
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data)
    if (d.id) { waiting.get(d.id)?.(d); waiting.delete(d.id) }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text)
  })
  const send = (method, params = {}) => new Promise((res, rej) => { const n = ++id; waiting.set(n, (d) => d.error ? rej(new Error(method + ' ' + d.error.message)) : res(d.result)); ws.send(JSON.stringify({ id: n, method, params })) })
  const js = async (code) => { const r = await send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('page code failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value }
  const until = async (code, label) => { for (let i = 0; i < 150; i++) { if (await js(code)) return true; await sleep(200) } throw new Error('timed out: ' + label) }
  const go = async (url) => { await send('Page.navigate', { url }); await sleep(800); await until('document.readyState === "complete"', url) }
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['*google-analytics*', '*googletagmanager*', '*tawk.to*', '*workers.dev*', '*facebook.net*', '*script.google.com*'] })
  await send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false })
  // Every page starts with "No thanks" on the cookie bar, so nothing is tracked.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.setItem('gvj_cookie_consent', 'necessary') } catch (e) {}" })

  // ---- 1. Homepage enquiry form --------------------------------------------------------------------
  await go(SITE + '/index.html')
  await until('!!document.getElementById("enquiry-form")', 'enquiry form')
  await sleep(1500) // let the page's Firebase module load
  const sendEnquiry = (name, email, phone, message) => js(`(async () => {
    // Pretend Google sheet script (always says saved) and a pretend robot-check answer.
    const realFetch = window.fetch
    window.fetch = (url, opts) => /script\\.google\\.com/.test(String(url)) ? Promise.resolve(new Response('{"success":true}', { headers: { 'Content-Type': 'application/json' } })) : realFetch(url, opts)
    const form = document.getElementById('enquiry-form')
    let holder = form.querySelector('.cf-turnstile'); if (!holder) { holder = document.createElement('div'); holder.className = 'cf-turnstile'; form.appendChild(holder) }
    let box = holder.querySelector('[name="cf-turnstile-response"]'); if (!box) { box = document.createElement('input'); box.type = 'hidden'; box.name = 'cf-turnstile-response'; holder.appendChild(box) }
    box.value = 'pretend-robot-check-answer'
    document.getElementById('enq-name').value = ${JSON.stringify(name)}
    document.getElementById('enq-email').value = ${JSON.stringify(email)}
    document.getElementById('enq-phone').value = ${JSON.stringify(phone)}
    document.getElementById('enq-message').value = ${JSON.stringify(message)}
    document.getElementById('enq-success').classList.add('hidden')
    form.requestSubmit()
    for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 200)); if (!document.getElementById('enq-success').classList.contains('hidden')) return true }
    return false })()`)
  const waitForEnquiry = async (email) => { for (let i = 0; i < 40; i++) { const found = (await listAsOwner('enquiries')).find((d) => d.email === email); if (found) return found; await sleep(250) } return null }

  check('enquiry: the visitor sees the thank-you message', await sendEnquiry('Amara Testperson', 'amara@example.test', '+44 7000 000001', 'How long does a Spain visa take?'))
  let saved = await waitForEnquiry('amara@example.test')
  check('enquiry: a normal enquiry copy is saved under the new rules', saved && saved.message === 'How long does a Spain visa take?' && saved.timestamp instanceof Date, JSON.stringify(saved))
  const longMessage = 'This is a very long made-up message. '.repeat(80) // about 2,900 characters
  check('enquiry (very long message): the visitor still sees the thank-you message', await sendEnquiry('  Kofi Testperson  ', 'kofi@example.test', '', longMessage))
  saved = await waitForEnquiry('kofi@example.test')
  check('enquiry (very long message): the copy is saved, cut to 2,000 characters like the sheet', saved && saved.message.length === 2000 && saved.name === 'Kofi Testperson' && saved.phone === '', saved ? `${saved.message.length} chars, name "${saved.name}"` : 'not saved')

  // ---- 2. Student and work quizzes: every possible result, then a real "Save My Results" click ----
  for (const quiz of ['student', 'work']) {
    await go(`${SITE}/${quiz}.html`)
    await until('typeof window._fbSaveQuizLead === "function" && typeof selectOption === "function"', quiz + ' quiz ready')
    // Go through every combination of answers, exactly as a visitor would pick them, and keep each
    // different payload the page would save.
    const payloads = await js(`(() => {
      const groups = {}
      document.querySelectorAll('.quiz-option[data-q]').forEach((el) => { (groups[el.dataset.q] = groups[el.dataset.q] || []).push(el) })
      const questions = Object.keys(groups)
      const seen = new Map()
      const realScroll = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = () => {}
      const walk = (i) => {
        if (i === questions.length) {
          showResults()
          const payload = { quizType: '${quiz}', email: 'combo@example.test', answers: answers, result: lastResult, page: '${quiz}.html', timestamp: new Date().toISOString(), source: 'quiz_lead' }
          const key = JSON.stringify(payload.result)
          if (!seen.has(key)) seen.set(key, JSON.parse(JSON.stringify(payload)))
          return
        }
        for (const el of groups[questions[i]]) { selectOption(el); walk(i + 1) }
      }
      walk(0)
      Element.prototype.scrollIntoView = realScroll
      return { questions, combos: questions.reduce((n, q) => n * groups[q].length, 1), payloads: [...seen.values()] }
    })()`)
    const results = []
    for (const payload of payloads.payloads) results.push(await js(`window._fbSaveQuizLead(${JSON.stringify(payload)})`))
    check(`${quiz} quiz: all ${payloads.combos} answer combinations (${payloads.payloads.length} different results) are accepted by the rules`,
      results.length > 0 && results.every(Boolean), `${results.filter((r) => !r).length} refused; questions: ${payloads.questions.join(', ')}`)

    // A real visit: reload, answer the quiz, type an email, press "Save My Results".
    await go(`${SITE}/${quiz}.html`)
    await until('typeof window._fbSaveQuizLead === "function"', quiz + ' quiz ready again')
    const email = `${quiz}.visitor@example.test`
    const shown = await js(`(async () => {
      const groups = {}
      document.querySelectorAll('.quiz-option[data-q]').forEach((el) => { (groups[el.dataset.q] = groups[el.dataset.q] || []).push(el) })
      Object.values(groups).forEach((options) => selectOption(options[options.length - 1]))
      showResults()
      document.getElementById('quiz-lead-email').value = '${email}'
      document.getElementById('quiz-lead-btn').click()
      for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 200)); if (!document.getElementById('quiz-lead-success').classList.contains('hidden')) return 'saved' ; if (!document.getElementById('quiz-lead-save-error').classList.contains('hidden')) return 'error shown' }
      return 'nothing shown' })()`)
    const lead = (await listAsOwner('quiz_leads')).find((d) => d.email === email)
    check(`${quiz} quiz: "Save My Results" shows the saved message and the lead is in the database`, shown === 'saved' && lead && lead.quizType === quiz, `${shown}; ${JSON.stringify(lead)}`)
  }

  // ---- 3. Blog listing: live posts still show ---------------------------------------------------------
  const AUTO_ID = 'Ab3dE5gH7jK9mN1pQ2rS'
  const TRICK_ID = "x');window.__ranCode=1;('"
  const TRICK_ID_2 = 'y" onmouseover="window.__ranCode=2" data-x="'
  const now = new Date()
  const post = (title, extra = {}) => ({ title, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), category: 'General Visa Strategy', author: 'GVJ Team', excerpt: 'A made-up test post.',
    heroImage: 'https://images.unsplash.com/photo-1436491865332-7a61a109cc05', bodyHtml: '<p>Made-up.</p>', tags: ['test'], ctaType: 'quickscan', status: 'published', live: true, createdAt: now, publishedAt: now.toISOString(), ...extra })
  await putAsOwner('blog_posts/' + AUTO_ID, post('Practice Post One'))
  await putAsOwner('blog_posts/' + encodeURIComponent(TRICK_ID), post('Practice Post With Odd ID', { live: false }))
  await putAsOwner('blog_posts/' + encodeURIComponent(TRICK_ID_2), post('Practice Post With Odd ID Two', { status: 'draft', live: false }))
  await go(SITE + '/blog/index.html')
  let listed = false
  for (let i = 0; i < 60 && !listed; i++) { await sleep(250); listed = await js('document.body.innerText.includes("Practice Post One")') }
  const hidden = await js('!document.body.innerText.includes("Practice Post With Odd ID")')
  check('blog listing: a live post is shown, posts that are not live are not', listed && hidden, `listed ${listed}, hidden ${hidden}`)

  // ---- 4. Admin blog table ---------------------------------------------------------------------------
  const PASS = 'local-test-only-1'
  await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'office@globalvisajourneys.com', password: PASS }) })
  await go(SITE + '/admin.html')
  await until('typeof window.doAdminLogin === "function" && !!document.getElementById("admin-email")', 'admin ready')
  await sleep(800)
  await js(`document.getElementById('admin-email').value='office@globalvisajourneys.com'; document.getElementById('admin-password').value='${PASS}'; doAdminLogin(); true`)
  await until('typeof window.switchAdminTab === "function" && !!document.getElementById("client-tbody") && document.getElementById("atab-blog").offsetParent !== null', 'admin signed in')
  await js("switchAdminTab('blog'); true")
  await until('document.getElementById("blog-tbody").innerText.includes("Practice Post With Odd ID Two")', 'blog table')
  await sleep(500)
  const table = await js(`(() => ({
    onclickLeft: document.querySelectorAll('#blog-tbody [onclick]').length,
    buttons: document.querySelectorAll('#blog-tbody button[data-post-action]').length,
    ids: [...new Set([...document.querySelectorAll('#blog-tbody button[data-post-action]')].map((b) => b.dataset.postId))] }))()`)
  check('admin: the post buttons carry no onclick code, only the post ID as data', table.onclickLeft === 0 && table.buttons === 12, JSON.stringify(table))
  check('admin: odd post IDs come through as plain text, unchanged', table.ids.includes(TRICK_ID) && table.ids.includes(TRICK_ID_2), JSON.stringify(table.ids))
  // Hover and click every button of the odd posts (except delete): no code from an ID may run.
  const pressed = await js(`(async () => {
    window.confirm = () => true
    const rows = [...document.querySelectorAll('#blog-tbody tr')].filter((tr) => tr.innerText.includes('Odd ID')).map((tr) => tr.querySelector('button[title="Edit"]'))
    for (const b of rows) { b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); b.click(); await new Promise((r) => setTimeout(r, 300)) }
    return { pressed: rows.length, ran: window.__ranCode || 0, editorTitle: document.getElementById('bf-title').value } })()`)
  check('admin: no code from a post ID runs on hover or click', pressed.pressed === 2 && pressed.ran === 0, 'buttons pressed ' + pressed.pressed + ', window.__ranCode = ' + pressed.ran)
  check('admin: Edit opens the right post', /^Practice Post With Odd ID/.test(pressed.editorTitle), pressed.editorTitle)

  await js(`switchAdminTab('blog'); true`)
  const pressFor = (postId, action) => js(`(() => { const b = [...document.querySelectorAll('#blog-tbody button[data-post-action="${action}"]')].find((x) => x.dataset.postId === ${JSON.stringify(postId)}); if (!b) return false; b.click(); return true })()`)
  const waitFor = async (docPath, test) => { for (let i = 0; i < 40; i++) { const d = await getAsOwner(docPath); if (test(d)) return d; await sleep(250) } return getAsOwner(docPath) }
  await pressFor(AUTO_ID, 'live')
  let doc = await waitFor('blog_posts/' + AUTO_ID, (d) => d && d.live === false)
  check('admin: the Live button takes a post off the listing', doc && doc.live === false, JSON.stringify(doc && { live: doc.live }))
  await until(`!![...document.querySelectorAll('#blog-tbody button[data-post-action="publish"]')].find((x) => x.dataset.postId === '${AUTO_ID}')`, 'table redrawn')
  await pressFor(AUTO_ID, 'publish')
  doc = await waitFor('blog_posts/' + AUTO_ID, (d) => d && d.status === 'draft')
  check('admin: the Publish button switches a post to draft', doc && doc.status === 'draft', JSON.stringify(doc && { status: doc.status }))
  await until(`!![...document.querySelectorAll('#blog-tbody button[data-post-action="delete"]')].find((x) => x.dataset.postId === ${JSON.stringify(TRICK_ID)})`, 'table redrawn again')
  await js('window.confirm = () => true; true')
  await pressFor(TRICK_ID, 'delete')
  doc = await waitFor('blog_posts/' + encodeURIComponent(TRICK_ID), (d) => d === null)
  check('admin: the Delete button deletes the post with the odd ID (and only that one)', doc === null && (await getAsOwner('blog_posts/' + encodeURIComponent(TRICK_ID_2))) !== null)
  check('admin: no page errors from the blog table', !errors.some((e) => /blog|post|data-post|__ranCode/i.test(e)), errors.join(' | '))
} catch (err) {
  check('the test finished', false, err.message)
} finally {
  try { ws?.close() } catch {}
  chrome.kill(); server.close()
  await loadRules(realRules)
}
console.log(`${ok} passed, ${bad} failed`)
process.exit(bad === 0 ? 0 : 1)
