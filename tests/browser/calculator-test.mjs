// The Visa Readiness Calculator and the assessment form on calculator.html, in a real (headless) browser.
//
//   node tests/browser/calculator-test.mjs
//
// Everything outside our own page is PRETEND: Firebase, Cloudflare's robot check, our Google
// script and Google Analytics are replaced by stand-ins, so nothing real is contacted and no
// real assessment is sent. The people in it are made up.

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
const TURNSTILE_STUB = `
  window.turnstile = { reset() { document.querySelector('#tool-manual .cf-turnstile [name="cf-turnstile-response"]')?.remove() } }
  window.__givePretendAnswer = () => {
    const widget = document.querySelector('#tool-manual .cf-turnstile')
    if (!widget || widget.querySelector('[name="cf-turnstile-response"]')) return
    const box = document.createElement('input'); box.type = 'hidden'; box.name = 'cf-turnstile-response'; box.value = 'pretend-robot-check-answer'
    widget.appendChild(box)
  }`
const webhookCalls = []
let webhookAnswer = { success: true }

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gvj-calculator-'))
const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=9363', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' })
let target
for (let i = 0; i < 50 && !target; i++) {
  await new Promise((r) => setTimeout(r, 200))
  try { target = (await (await fetch('http://127.0.0.1:9363/json')).json()).find((t) => t.type === 'page') } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let nextId = 0
const waiting = new Map()
const pageErrors = []
const send = (method, params = {}) => new Promise((resolve) => { const id = ++nextId; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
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
  if (msg.method === 'Runtime.exceptionThrown') pageErrors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text)
  if (msg.method === 'Fetch.requestPaused') {
    const { requestId, request } = msg.params
    const url = new URL(request.url)
    if (url.origin === base) { send('Fetch.continueRequest', { requestId }); return }
    if (url.hostname === 'www.gstatic.com' && /firebasejs\/9\.22\.0\/(firebase-[\w-]+\.js)$/.test(url.pathname)) {
      return answer(requestId, 200, { 'Content-Type': 'text/javascript' }, FIREBASE_STUBS[url.pathname.split('/').pop()] || 'export {}')
    }
    if (url.hostname === 'challenges.cloudflare.com') return answer(requestId, 200, { 'Content-Type': 'text/javascript' }, TURNSTILE_STUB)
    if (url.hostname === 'script.google.com' && request.method === 'POST') {
      webhookCalls.push(request.postData ? JSON.parse(request.postData) : null)
      // A text answer stands for a broken reply that is not JSON.
      return answer(requestId, 200, { 'Content-Type': 'application/json' }, typeof webhookAnswer === 'string' ? webhookAnswer : JSON.stringify(webhookAnswer))
    }
    // anything else outside our page (fonts, analytics, chat, images): an empty pretend answer
    return answer(requestId, 200, { 'Content-Type': 'text/plain' }, '')
  }
})

await send('Page.enable'); await send('Runtime.enable')
await send('Emulation.setFocusEmulationEnabled', { enabled: true })
await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })

/* Opens the page fresh. consent: 'all', 'necessary' or null (never answered the cookie banner). */
async function openPage(consent) {
  await send('Page.navigate', { url: base + '/calculator.html' })
  for (let i = 0; i < 60; i++) { await sleep(150); if (await evaluate("document.readyState === 'complete' && !!document.getElementById('c_destination')")) break }
  await evaluate(consent ? `localStorage.setItem('gvj_cookie_consent', '${consent}')` : "localStorage.removeItem('gvj_cookie_consent')")
  await send('Page.reload')
  await sleep(300)
  for (let i = 0; i < 60; i++) { await sleep(150); if (await evaluate("document.readyState === 'complete' && !!window.turnstile && document.getElementById('c_travel_date').min !== ''")) break }
  await evaluate('window.__addDocCalls = []; window.__addDocShouldFail = false')
  webhookCalls.length = 0
  webhookAnswer = { success: true }
}

/* A date N days from today, as the date box wants it. */
const dateIn = (days) => `(() => { const d = new Date(); d.setDate(d.getDate() + (${days})); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) })()`
const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)

/* The test person: GBP 3,000 a month, GBP 8,000 saved, 6 months of statements, employed, Spain, 7 days. */
async function runCalculator(daysAway) {
  await evaluate(`(() => {
    document.getElementById('tab-btn-auto').click()
    document.getElementById('c_destination').focus()
    document.getElementById('c_destination').value = 'Spain'; document.getElementById('c_destination').dispatchEvent(new Event('change'))
    document.getElementById('c_days').value = '7'
    document.getElementById('c_travel_date').value = ${daysAway === null ? "''" : dateIn(daysAway)}
  })()`)
  await click('[onclick="calcNext(1)"]')
  await evaluate(`(() => {
    document.getElementById('c_income').value = '3000'
    document.getElementById('c_balance').value = '8000'
    document.getElementById('c_statement_history').value = '6months'
  })()`)
  await click('[onclick="calcNext(2)"]')
  await evaluate(`(() => { document.getElementById('c_employment').value = 'employed'; document.getElementById('c_employment').dispatchEvent(new Event('change')) })()`)
  await click('[onclick="calcNext(3)"]')
  await sleep(100)
  return evaluate(`(() => {
    const out = document.getElementById('calc-result-output')
    return {
      verdict: out.querySelector('.verdict-box h3')?.textContent.trim(),
      tooLateBanner: !!document.getElementById('calc-too-late'),
      text: out.innerText,
      onResultStep: document.querySelector('.calc-step[data-step="3"]').classList.contains('active'),
    }
  })()`)
}

const events = () => evaluate(`window.dataLayer.map((entry) => Array.from(entry)).filter((a) => a[0] === 'event').map((a) => ({ name: a[1], details: a[2] || {} }))`)

console.log('Testing the calculator and the assessment form in a real browser')

// ---- 1. The calculator ------------------------------------------------------------------------
await openPage('all')
{
  const r = await runCalculator(60)
  check('travelling in 60 days: the result is green', r.verdict === 'FINANCIALLY STRONG', r.verdict)
  check('travelling in 60 days: it shows the statement advice', r.text.includes('Get a new bank statement close to your appointment.'))
  check('travelling in 60 days: no "too late" warning', !r.tooLateBanner)
  check('Spain needs GBP 960 for 7 days (GBP 107 a day, minimum GBP 960)', /Required:\s*£960\b/.test(r.text) && r.text.includes('£107/day'), r.text.slice(0, 300))
  check('Spain shows no euro figure any more', !/€1,098|€122/.test(r.text))
  check('the advice does not count as a flag', /0 flagged/.test(r.text), (r.text.match(/\d+ flagged/) || [])[0])
}
{
  const evs = await events()
  const names = evs.map((e) => e.name)
  check('Analytics (cookies accepted): calculator started is recorded', names.includes('calculator_started'), names.join(','))
  check('Analytics: each of the 3 calculator steps is recorded', evs.filter((e) => e.name === 'calculator_step_finished').map((e) => e.details.step_number).join(',') === '1,2,3')
  check('Analytics: the result is recorded as green', evs.some((e) => e.name === 'calculator_result_shown' && e.details.result === 'green'))
  check('Analytics: no income or balance is sent', !JSON.stringify(evs).match(/3000|8000/), JSON.stringify(evs))
}

await openPage('all')
{
  const r = await runCalculator(null)
  check('no travel date: the result is green', r.verdict === 'FINANCIALLY STRONG', r.verdict)
  check('no travel date: it shows the statement advice', r.text.includes('Get a new bank statement close to your appointment.'))
}

await openPage('all')
{
  const r = await runCalculator(10)
  check('travelling in 10 days: the "too late" warning is shown', r.tooLateBanner && r.text.includes('probably too late to apply'), r.text.slice(0, 200))
  check('travelling in 10 days: the result is amber, not green', r.verdict === 'REVIEW RECOMMENDED', r.verdict)
}

await openPage('all')
{
  const r = await runCalculator(20)
  check('travelling in 20 days: green, with no warning and no advice', r.verdict === 'FINANCIALLY STRONG' && !r.tooLateBanner && !r.text.includes('Get a new bank statement'), r.verdict)
}

await openPage('all')
{
  await evaluate(`(() => {
    document.getElementById('c_destination').value = 'Spain'; document.getElementById('c_days').value = '7'
    document.getElementById('c_travel_date').value = ${dateIn(-1)}
  })()`)
  await click('[onclick="calcNext(1)"]')
  const s = await evaluate(`({ stillOnFirstStep: document.querySelector('.calc-step[data-step="0"]').classList.contains('active'),
                               message: !document.getElementById('c-date-error').classList.contains('hidden') })`)
  check('calculator: a travel date in the past is refused, with a message', s.stillOnFirstStep && s.message, JSON.stringify(s))
  const privacy = await evaluate(`(() => {
    const note = document.getElementById('calc-money-privacy'), income = document.getElementById('c_income')
    return { text: note && note.textContent.trim(), above: !!note && !!(note.compareDocumentPosition(income) & Node.DOCUMENT_POSITION_FOLLOWING) }
  })()`)
  check('the privacy line sits above the money questions', privacy.above && privacy.text === "We use this only to work out your result. We don't save it.", JSON.stringify(privacy))
}

// ---- 2. The assessment form -------------------------------------------------------------------
const FIELDS = ['fullName', 'email', 'whatsapp', 'nationality', 'countryOfResidence', 'destination', 'purposeOfTravel', 'travelDateFrom', 'travelDateTo',
  'employmentStatus', 'monthlyIncomeRange', 'bankBalanceRange', 'statementHistory', 'hasSponsor', 'previousRefusal', 'refusalDetail',
  'travelHistory', 'heardAboutUs', 'additionalNotes', 'timestamp', 'source']

const activeManualStep = () => evaluate("Number(document.querySelector('.manual-step.active').dataset.step)")
async function fillAssessmentToTrip() {
  await evaluate(`(() => {
    document.getElementById('tab-btn-manual').click()
    document.getElementById('m_name').focus()
    document.getElementById('m_name').value = 'Amara Testperson'
    document.getElementById('m_email').value = 'amara@example.test'
    document.getElementById('m_whatsapp').value = '7000000001'
    document.getElementById('m_nationality').value = 'Sierra Leone'
    document.getElementById('m_residence').value = 'United Kingdom'
  })()`)
  await click('[onclick="manualNext(1)"]')
}
async function fillTrip(fromDays, toDays) {
  await evaluate(`(() => {
    document.getElementById('m_destination').value = 'Spain'
    document.getElementById('m_purpose').value = 'Tourism'
    document.getElementById('m_date_from').value = ${dateIn(fromDays)}
    document.getElementById('m_date_to').value = ${dateIn(toDays)}
  })()`)
  await click('#trip-continue-row [onclick="manualNext(2)"]')
}
async function fillRestAndSend() {
  await evaluate(`(() => {
    document.getElementById('m_employment').value = 'Employed'
    document.getElementById('m_income').value = '£2,000–£3,500'
    document.getElementById('m_balance').value = 'Over £6,000'
    document.getElementById('m_statement').value = '6 months or more'
    document.getElementById('m_sponsor').value = 'No'
  })()`)
  await click('[onclick="manualNext(3)"]')
  await evaluate(`(() => {
    document.getElementById('m_refusal_yn').value = 'Yes'; document.getElementById('m_refusal_yn').dispatchEvent(new Event('change'))
    document.getElementById('m_refusal_detail').value = 'Spain 2022'
    document.getElementById('m_travel_history').value = 'Europe or USA'
    document.getElementById('m_source').value = 'Google'
    document.getElementById('m_notes').value = 'Practice note, every field filled in.'
    window.__givePretendAnswer()
  })()`)
  await click('#manual-submit-btn')
  await sleep(600)
}

await openPage('all')
{
  await fillAssessmentToTrip()
  await fillTrip(-1, 7)
  const past = await evaluate(`({ step: Number(document.querySelector('.manual-step.active').dataset.step), message: document.getElementById('m-date-error').textContent })`)
  check('assessment: a start date in the past is refused, with a message', past.step === 1 && /cannot be in the past/.test(past.message), JSON.stringify(past))
  await fillTrip(40, 35)
  const backwards = await evaluate(`({ step: Number(document.querySelector('.manual-step.active').dataset.step), message: document.getElementById('m-date-error').textContent })`)
  check('assessment: a return date before the start date is refused, with a message', backwards.step === 1 && /before the start date/.test(backwards.message), JSON.stringify(backwards))
  await fillTrip(40, 47)
  check('assessment: good dates move on to the next step', (await activeManualStep()) === 2)
  await fillRestAndSend()

  const sheet = webhookCalls[0] || {}
  const copy = (await evaluate('window.__addDocCalls'))[0]
  check('the full assessment is sent to our Google script once', webhookCalls.length === 1, String(webhookCalls.length))
  check('the Google script gets the robot-check answer', sheet.turnstileToken === 'pretend-robot-check-answer')
  check('a copy is saved to the assessments collection', copy && copy.collection === 'assessments', JSON.stringify(copy && copy.collection))
  check('the Firebase copy has exactly the 21 fields the rule accepts', copy && JSON.stringify(Object.keys(copy.data).sort()) === JSON.stringify([...FIELDS].sort()), copy && Object.keys(copy.data).join(','))
  check('the Firebase copy has no robot-check answer', copy && !('turnstileToken' in copy.data))
  check('every field in the copy is text', copy && Object.values(copy.data).every((v) => typeof v === 'string'))
  check('the visitor sees the success message', (await activeManualStep()) === 4)

  const evs = await events()
  const names = evs.map((e) => e.name)
  check('Analytics: assessment started is recorded', names.includes('assessment_started'), names.join(','))
  check('Analytics: the 4 assessment steps are recorded', evs.filter((e) => e.name === 'assessment_step_finished').map((e) => e.details.step_number).join(',') === '1,2,3,4',
    evs.filter((e) => e.name === 'assessment_step_finished').map((e) => e.details.step_number).join(','))
  check('Analytics: assessment sent is recorded', names.includes('assessment_sent'))
  check('Analytics: no name, email, phone, income or balance is sent', !/Amara|example\.test|7000000001|£/.test(JSON.stringify(evs)), JSON.stringify(evs))
}

await openPage('all')
{
  await evaluate('window.__addDocShouldFail = true')
  await fillAssessmentToTrip(); await fillTrip(40, 47); await fillRestAndSend()
  check('sheet works but the Firebase copy fails: the visitor still sees success', (await activeManualStep()) === 4)
}

for (const [label, reply] of [['{ success: false }', { success: false, error: 'not_saved' }], ['the old script\'s { ok: false }', { ok: false }]]) {
  await openPage('all')
  webhookAnswer = reply
  await fillAssessmentToTrip(); await fillTrip(40, 47); await fillRestAndSend()
  const s = await evaluate(`({
    step: Number(document.querySelector('.manual-step.active').dataset.step),
    error: !document.getElementById('manual-submit-error').classList.contains('hidden'),
    whatsapp: document.getElementById('manual-submit-error-whatsapp')?.href || '',
    button: !document.getElementById('manual-submit-btn').disabled,
    copies: (window.__addDocCalls || []).length,
  })`)
  check(`sheet fails (${label}): the error is shown`, s.step === 3 && s.error, JSON.stringify(s))
  check(`sheet fails (${label}): the error has our WhatsApp link`, s.whatsapp.startsWith('https://wa.me/447511219482'), s.whatsapp)
  check(`sheet fails (${label}): the Firebase copy is still saved, once`, s.copies === 1, String(s.copies))
  check(`sheet fails (${label}): the button works again for a retry`, s.button)
}

/* The visitor presses Submit again on the last step (with a fresh robot-check answer). */
async function tryAgain() {
  await evaluate('window.__givePretendAnswer()')
  await click('#manual-submit-btn')
  await sleep(600)
}
const formState = () => evaluate(`({
  step: Number(document.querySelector('.manual-step.active').dataset.step),
  error: !document.getElementById('manual-submit-error').classList.contains('hidden'),
  copies: (window.__addDocCalls || []).length,
})`)

await openPage('all')
{
  webhookAnswer = 'the sheet sent back something that is not JSON'
  await fillAssessmentToTrip(); await fillTrip(40, 47); await fillRestAndSend()
  let s = await formState()
  check('sheet answer unreadable: the error is shown and one Firebase copy is saved', s.step === 3 && s.error && s.copies === 1, JSON.stringify(s))

  await tryAgain()
  s = await formState()
  check('retry, sheet fails again: the error is shown again', s.step === 3 && s.error, JSON.stringify(s))
  check('retry, sheet fails again: no second Firebase copy', s.copies === 1, String(s.copies))

  webhookAnswer = { success: true }
  await tryAgain()
  s = await formState()
  check('retry, sheet works this time: the visitor sees success', s.step === 4, JSON.stringify(s))
  check('retry, sheet works this time: still no second Firebase copy', s.copies === 1, String(s.copies))
  check('the sheet got both retries (3 sends in all)', webhookCalls.length === 3, String(webhookCalls.length))
}

await openPage('all')
{
  webhookAnswer = { success: false }
  await evaluate('window.__addDocShouldFail = true')
  await fillAssessmentToTrip(); await fillTrip(40, 47); await fillRestAndSend()
  await evaluate('window.__addDocShouldFail = false')
  webhookAnswer = { success: true }
  await tryAgain()
  const s = await formState()
  check('sheet and Firebase both fail, then retry works: the Firebase copy is tried again', s.step === 4 && s.copies === 2, JSON.stringify(s))
}

// ---- 3. No Analytics without "Accept all" ------------------------------------------------------
for (const consent of [null, 'necessary']) {
  await openPage(consent)
  await runCalculator(60)
  await openPage(consent)
  await fillAssessmentToTrip(); await fillTrip(40, 47); await fillRestAndSend()
  const ours = (await events()).filter((e) => /^(calculator|assessment)_/.test(e.name))
  check(`Analytics: nothing is recorded when cookies are ${consent ? 'necessary only' : 'not answered'}`, ours.length === 0, JSON.stringify(ours))
}

// ---- 4. Phone size, and the footer link --------------------------------------------------------
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await openPage('all')
{
  await runCalculator(10)
  const wide = await evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
  check('phone size: the result with the warning does not scroll sideways', !wide)
  const footer = await evaluate(`[...document.querySelectorAll('footer a')].filter((a) => a.textContent.trim() === 'Schengen Visa').map((a) => a.getAttribute('href'))`)
  check('the footer "Schengen Visa" link opens the Where to Apply page', footer.length === 1 && footer[0] === 'schengen-visa-uk/', JSON.stringify(footer))
}

check('no script errors on the page', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))

ws.close(); chrome.kill(); server.close()
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
