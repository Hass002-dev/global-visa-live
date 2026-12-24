// C13: the homepage enquiry form, tested in a real (headless) browser.
//
//   node tests/browser/enquiry-form-test.mjs
//
// Everything outside our own page is PRETEND: Cloudflare's robot check, Firebase, and our Google
// script are replaced by stand-ins, so nothing real is contacted and no real enquiry is sent.
// The page's own security policy (CSP) still applies, so if it blocked the request this would fail.

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findChrome } from '../helpers/practice-pages.mjs'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

let passed = 0
let failed = 0
function check(name, ok, detail) {
  if (ok) { passed++ } else { failed++; console.log('  FAIL ' + name + (detail ? '   -> ' + detail : '')) }
}

// ---- our own pages, served from this computer only -------------------------------------------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' }
const server = createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = path.join(repo, urlPath === '/' ? 'index.html' : urlPath)
  const blocked = /^\/(_private|\.git|\.env)/.test(urlPath) || !file.startsWith(repo)
  if (blocked || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
}).listen(0, '127.0.0.1')
await new Promise((resolve) => server.once('listening', resolve))
const base = `http://127.0.0.1:${server.address().port}`

// ---- the pretend outside world ---------------------------------------------------------------
const FIREBASE_STUBS = {
  'firebase-app.js': 'export const initializeApp = () => ({})',
  'firebase-app-check.js': 'export const initializeAppCheck = () => {}; export class ReCaptchaEnterpriseProvider { getToken() { return Promise.resolve({ token: "pretend", expireTimeMillis: Date.now() + 3600000 }) } }',
  'firebase-firestore.js': `
    export const getFirestore = () => ({})
    export const collection = (db, name) => ({ name })
    export const addDoc = async (target, data) => {
      (window.__addDocCalls = window.__addDocCalls || []).push({ collection: target.name, data })
      if (window.__addDocShouldFail) throw new Error('pretend Firebase failure')
    }`,
}
// A pretend Turnstile: when asked, it puts an answer into the widget, like the real one does after a person passes.
const TURNSTILE_STUB = `
  window.__resetCalls = 0
  window.turnstile = { reset() { window.__resetCalls++; const box = document.querySelector('.cf-turnstile [name="cf-turnstile-response"]'); if (box) box.remove() } }
  window.__givePretendAnswer = () => {
    const widget = document.querySelector('#enquiry-form .cf-turnstile')
    if (!widget || widget.querySelector('[name="cf-turnstile-response"]')) return
    const box = document.createElement('input'); box.type = 'hidden'; box.name = 'cf-turnstile-response'; box.value = 'pretend-robot-check-answer'
    widget.appendChild(box)
  }`
const webhookCalls = []
let webhookAnswer = { success: true }

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gvj-enquiry-'))
const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=9361', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' })
let target
for (let i = 0; i < 50 && !target; i++) {
  await new Promise((r) => setTimeout(r, 200))
  try { target = (await (await fetch('http://127.0.0.1:9361/json')).json()).find((t) => t.type === 'page') } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let nextId = 0
const waiting = new Map()
const dialogs = []
const consoleErrors = []
const send = (method, params = {}) => new Promise((resolve) => { const id = ++nextId; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.result.exceptionDetails) throw new Error('evaluate failed: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300))
  return r.result.result.value
}

function answer(requestId, status, headers, body) {
  return send('Fetch.fulfillRequest', {
    requestId, responseCode: status,
    responseHeaders: Object.entries({ 'Access-Control-Allow-Origin': '*', ...headers }).map(([name, value]) => ({ name, value })),
    body: Buffer.from(body).toString('base64'),
  })
}

ws.addEventListener('message', async (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); return }
  if (msg.method === 'Page.javascriptDialogOpening') {
    dialogs.push(msg.params.message)
    send('Page.handleJavaScriptDialog', { accept: true })
  }
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '))
  }
  if (msg.method === 'Fetch.requestPaused') {
    const { requestId, request } = msg.params
    const url = new URL(request.url)
    if (url.origin === base) { send('Fetch.continueRequest', { requestId }); return }
    if (url.hostname === 'www.gstatic.com' && /firebasejs\/9\.22\.0\/(firebase-[\w-]+\.js)$/.test(url.pathname)) {
      const name = url.pathname.split('/').pop()
      return answer(requestId, 200, { 'Content-Type': 'text/javascript' }, FIREBASE_STUBS[name] || 'export {}')
    }
    if (url.hostname === 'challenges.cloudflare.com') return answer(requestId, 200, { 'Content-Type': 'text/javascript' }, TURNSTILE_STUB)
    if (url.hostname === 'script.google.com' && request.method === 'POST') {
      webhookCalls.push({ url: request.url, body: request.postData ? JSON.parse(request.postData) : null })
      return answer(requestId, 200, { 'Content-Type': 'application/json' }, JSON.stringify(webhookAnswer))
    }
    // anything else outside our page (fonts, analytics, chat, images): an empty pretend answer
    return answer(requestId, 200, { 'Content-Type': 'text/plain' }, '')
  }
})

await send('Page.enable'); await send('Runtime.enable')
await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
await send('Page.navigate', { url: base + '/index.html' })
for (let i = 0; i < 60; i++) {
  await sleep(200)
  if (await evaluate("!!document.getElementById('enquiry-form') && !!window.turnstile")) break
}
await sleep(500)

// Helpers that act like a visitor.
const fillForm = (overrides = {}) => evaluate(`(() => {
  const values = Object.assign({ name: 'Test Person', email: 'test@example.com', phone: '+44 7000 000001', message: 'How long does a visa take?', website: '' }, ${JSON.stringify(overrides)})
  document.getElementById('enq-name').value = values.name
  document.getElementById('enq-email').value = values.email
  document.getElementById('enq-phone').value = values.phone
  document.getElementById('enq-message').value = values.message
  document.getElementById('enq-website').value = values.website
})()`)
const clickSend = async () => { await evaluate("document.getElementById('enq-btn').click()"); await sleep(900) }
const state = () => evaluate(`({
  successShown: !document.getElementById('enq-success').classList.contains('hidden'),
  verifyMessageShown: !document.getElementById('enq-turnstile-error').classList.contains('hidden'),
  nameAfter: document.getElementById('enq-name').value,
  buttonText: document.getElementById('enq-btn').textContent.trim(),
  buttonDisabled: document.getElementById('enq-btn').disabled,
  addDocCalls: (window.__addDocCalls || []).length,
  firstAddDoc: (window.__addDocCalls || [])[0] || null,
  resetCalls: window.__resetCalls,
})`)
const resetWorld = async () => {
  webhookCalls.length = 0; dialogs.length = 0; webhookAnswer = { success: true }
  await evaluate('window.__addDocCalls = []; window.__addDocShouldFail = false; window.__resetCalls = 0; document.getElementById("enq-success").classList.add("hidden"); document.getElementById("enq-turnstile-error").classList.add("hidden"); document.querySelector(".cf-turnstile [name=cf-turnstile-response]")?.remove()')
}

console.log('Testing the homepage enquiry form in a real browser')

// 1. The widget and the trap field really are on the page, and the trap is out of sight.
{
  const info = await evaluate(`(() => {
    const trap = document.getElementById('enq-website').getBoundingClientRect()
    const widget = document.querySelector('#enquiry-form .cf-turnstile')
    return { widget: !!widget, trapOnScreen: trap.right > 0 && trap.left < window.innerWidth, trapSize: [trap.width, trap.height] }
  })()`)
  check('the Turnstile widget is inside the form', info.widget)
  check('the trap field is positioned off the screen', !info.trapOnScreen, JSON.stringify(info))
}

// 2. No robot-check answer: nothing is sent.
{
  await resetWorld(); await fillForm(); await clickSend()
  const s = await state()
  check('without a robot-check answer, nothing is sent to our script', webhookCalls.length === 0, 'calls: ' + webhookCalls.length)
  check('without a robot-check answer, the visitor is asked to complete the check', s.verifyMessageShown)
  check('without a robot-check answer, nothing is saved to Firebase either', s.addDocCalls === 0)
  check('without a robot-check answer, the form keeps what they typed', s.nameAfter === 'Test Person')
}

// 3. The normal case.
{
  await resetWorld(); await fillForm(); await evaluate('window.__givePretendAnswer()'); await clickSend()
  const s = await state()
  const call = webhookCalls[0]
  check('a normal enquiry is sent to our Google script exactly once', webhookCalls.length === 1, 'calls: ' + webhookCalls.length)
  check('it goes to the address the page is set up for', call && /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(call.url), call && call.url)
  check('it carries the four fields, the trap field and the robot-check answer',
    call && call.body && call.body.name === 'Test Person' && call.body.email === 'test@example.com' && call.body.phone === '+44 7000 000001' &&
    call.body.message === 'How long does a visa take?' && call.body.website === '' && call.body.turnstileToken === 'pretend-robot-check-answer', JSON.stringify(call && call.body))
  check('the visitor sees the "Message sent" confirmation', s.successShown)
  check('the form is cleared afterwards', s.nameAfter === '')
  check('a copy is saved in Firebase, in the enquiries collection', s.addDocCalls === 1 && s.firstAddDoc.collection === 'enquiries', JSON.stringify(s.firstAddDoc))
  check('the Firebase copy holds the enquiry text', s.firstAddDoc && s.firstAddDoc.data.message === 'How long does a visa take?' && s.firstAddDoc.data.email === 'test@example.com')
  check('the robot check is reset for next time', s.resetCalls >= 1)
  check('the button is usable again', !s.buttonDisabled && s.buttonText === 'Send Enquiry to HQ', s.buttonText)
  check('no error message popped up', dialogs.length === 0, JSON.stringify(dialogs))
}

// 4. A robot that fills the trap field is still sent (the script decides), with the trap text included.
{
  await resetWorld(); await fillForm({ website: 'http://spam.example' }); await evaluate('window.__givePretendAnswer()'); await clickSend()
  check('whatever is in the trap field is passed on so the script can drop it', webhookCalls[0] && webhookCalls[0].body.website === 'http://spam.example')
}

// 5. Our script refuses (bad robot check, for example): the visitor is told, and nothing is copied to Firebase.
{
  await resetWorld(); webhookAnswer = { success: false, error: 'invalid_token' }
  await fillForm(); await evaluate('window.__givePretendAnswer()'); await clickSend()
  const s = await state()
  check('when our script refuses, the visitor is told to WhatsApp us', dialogs.length === 1 && /WhatsApp us directly/.test(dialogs[0]), JSON.stringify(dialogs))
  check('when our script refuses, the "Message sent" confirmation is NOT shown', !s.successShown)
  check('when our script refuses, nothing is saved to Firebase', s.addDocCalls === 0)
  check('when our script refuses, what they typed is kept so they can try again', s.nameAfter === 'Test Person')
  check('when our script refuses, the robot check is reset for another go', s.resetCalls >= 1)
  check('when our script refuses, the button is usable again', !s.buttonDisabled)
}

// 6. Only the Firebase copy fails: the enquiry reached us, so the visitor is not alarmed.
{
  await resetWorld(); await evaluate('window.__addDocShouldFail = true')
  await fillForm(); await evaluate('window.__givePretendAnswer()'); await clickSend()
  const s = await state()
  check('if only the Firebase copy fails, the visitor still sees "Message sent"', s.successShown && dialogs.length === 0, JSON.stringify(dialogs))
}

// 7. The page's own security policy did not block anything we need.
check('no security-policy (CSP) blocks were reported', !consoleErrors.some((e) => /Content Security Policy|Refused to/i.test(e)), consoleErrors.filter((e) => /Content Security Policy|Refused to/i.test(e)).join(' | ').slice(0, 300))

console.log(`${passed} checks passed, ${failed} failed`)
ws.close(); chrome.kill(); server.close()
try { fs.rmSync(profile, { recursive: true, force: true }) } catch {}
setTimeout(() => process.exit(failed === 0 ? 0 : 1), 300)
