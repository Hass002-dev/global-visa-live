// C12: checks for the newsletter Worker (workers/newsletter/index.js).
//
// Everything here is practice only:
//   - the Worker is called directly, as a function, with made-up emails;
//   - Mailchimp is a pretend one that lives inside this file;
//   - if the Worker ever tries to reach any other address, this test stops it and fails.
//
// Run it on its own:   node tests/worker/newsletter-test.mjs
// To try it on another copy of the Worker (for example the old one), set WORKER_FILE.

import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const workerFile = process.env.WORKER_FILE || path.join(repo, 'workers', 'newsletter', 'index.js')

// ── tiny test helpers ──────────────────────────────────────────────────────────
let passed = 0
let failed = 0
function check(name, ok, detail) {
  if (ok) { passed++; console.log('  ok   ' + name) }
  else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? '   -> ' + detail : '')) }
}

// ── made-up values ─────────────────────────────────────────────────────────────
const OUR_SITE = 'https://www.globalvisajourneys.com'
const PRACTICE_KEY = 'practice-key-0000000000000000-us10' // not a real key
const PRACTICE_ENV = { MAILCHIMP_API_KEY: PRACTICE_KEY, MAILCHIMP_AUDIENCE_ID: 'aud123practice', MAILCHIMP_DC: 'us10' }

// ── the pretend Mailchimp ──────────────────────────────────────────────────────
// `mailchimpWillSay` is changed from test to test. Every call is written down in `calls`.
let calls = []
let mailchimpWillSay = () => ({ status: 200, body: { id: 'abc', status: 'pending' } })

globalThis.fetch = async (url, options = {}) => {
  const address = String(url)
  if (!/^https:\/\/us10\.api\.mailchimp\.com\/3\.0\/lists\/[A-Za-z0-9]+\/members$/.test(address)) {
    throw new Error('PRACTICE GUARD: the Worker tried to reach a real address: ' + address)
  }
  calls.push({ url: address, method: options.method, headers: options.headers, body: options.body ? JSON.parse(options.body) : null })
  const answer = mailchimpWillSay(calls.length)
  if (answer.throws) throw new Error(answer.throws)
  return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } })
}

// ── helpers to call the Worker ─────────────────────────────────────────────────
let nextVisitor = 1
function newVisitorAddress() { return '203.0.113.' + (nextVisitor++) } // documentation-only addresses

function signupRequest(body, { origin = OUR_SITE, ip = newVisitorAddress(), method = 'POST', rawBody } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }
  if (origin) headers.Origin = origin
  const init = { method, headers }
  if (method !== 'GET' && method !== 'HEAD') init.body = rawBody !== undefined ? rawBody : JSON.stringify(body)
  return new Request('https://gvj-mailchimp.example.workers.dev/', init)
}

async function callWorker(worker, request, env = PRACTICE_ENV) {
  calls = []
  const response = await worker.fetch(request, env)
  const text = await response.text()
  return { status: response.status, headers: response.headers, text, calls: [...calls] }
}

// ── load the Worker ────────────────────────────────────────────────────────────
console.log('\nWorker under test: ' + workerFile + '\n')
let worker
try {
  worker = (await import(pathToFileURL(workerFile).href)).default
  if (!worker || typeof worker.fetch !== 'function') throw new Error('the file has no default export with a fetch function')
} catch (err) {
  console.log('  FAIL could not load the Worker: ' + err.message)
  console.log('\n0 passed, 1 failed')
  process.exit(1)
}

// ── 1. A normal sign-up ────────────────────────────────────────────────────────
console.log('A normal sign-up from our own website')
{
  const r = await callWorker(worker, signupRequest({ email: '  Amara.Test@Example.COM ' }))
  check('answers 200 with success', r.status === 200 && JSON.parse(r.text).success === true, r.status + ' ' + r.text)
  check('asks Mailchimp exactly once', r.calls.length === 1, r.calls.length)
  const sent = r.calls[0]
  check('sends it to the right audience', !!sent && sent.url.includes('/lists/aud123practice/members'), sent && sent.url)
  check('uses POST', !!sent && sent.method === 'POST', sent && sent.method)
  check('the email is tidied: trimmed and lower-case', !!sent && sent.body.email_address === 'amara.test@example.com', sent && sent.body.email_address)
  check('DOUBLE OPT-IN: status is "pending" (Mailchimp emails a confirm button)', !!sent && sent.body.status === 'pending', sent && sent.body.status)
  check('never "subscribed" straight away', !!sent && sent.body.status !== 'subscribed')
  check('keeps the "Website Signup" tag', !!sent && Array.isArray(sent.body.tags) && sent.body.tags.includes('Website Signup'), sent && JSON.stringify(sent.body.tags))
  const auth = sent && (sent.headers.Authorization || sent.headers.authorization)
  check('logs in to Mailchimp with the key from the secret', auth === 'Basic ' + btoa('apikey:' + PRACTICE_KEY), auth)
  check('allows only our own website (not "*")', r.headers.get('Access-Control-Allow-Origin') === OUR_SITE, r.headers.get('Access-Control-Allow-Origin'))
  check('the answer never contains the key', !r.text.includes(PRACTICE_KEY) && ![...r.headers.values()].some((v) => v.includes(PRACTICE_KEY)))
}

// ── 2. Who is allowed to call it ───────────────────────────────────────────────
console.log('\nWho may call it')
{
  const stranger = await callWorker(worker, signupRequest({ email: 'a@example.com' }, { origin: 'https://evil.example.net' }))
  check('another website is refused (403)', stranger.status === 403, stranger.status)
  check('...and Mailchimp is not asked', stranger.calls.length === 0)
  check('...and it gets no permission header', !stranger.headers.get('Access-Control-Allow-Origin'), stranger.headers.get('Access-Control-Allow-Origin'))

  const lookAlike = await callWorker(worker, signupRequest({ email: 'a@example.com' }, { origin: 'https://www.globalvisajourneys.com.evil.example.net' }))
  check('a look-alike address is refused', lookAlike.status === 403 && lookAlike.calls.length === 0, lookAlike.status)

  const none = await callWorker(worker, signupRequest({ email: 'a@example.com' }, { origin: null }))
  check('a call with no origin at all is refused', none.status === 403 && none.calls.length === 0, none.status)

  const preflightOk = await callWorker(worker, signupRequest(null, { method: 'OPTIONS' }))
  check('the browser\'s "may I?" check from our site is approved', preflightOk.status === 204 || preflightOk.status === 200, preflightOk.status)
  check('...and names only our site', preflightOk.headers.get('Access-Control-Allow-Origin') === OUR_SITE, preflightOk.headers.get('Access-Control-Allow-Origin'))
  const preflightBad = await callWorker(worker, signupRequest(null, { method: 'OPTIONS', origin: 'https://evil.example.net' }))
  check('the same check from another website is refused', preflightBad.status === 403, preflightBad.status)

  const get = await callWorker(worker, signupRequest(null, { method: 'GET' }))
  check('GET is not allowed (405)', get.status === 405, get.status)
}

// ── 3. Bad emails ──────────────────────────────────────────────────────────────
console.log('\nBad emails are turned away before Mailchimp is bothered')
{
  const bad = {
    'empty': '',
    'no @ sign': 'amara.example.com',
    'nothing before the @': '@example.com',
    'no dot after the @': 'amara@example',
    'contains a space': 'am ara@example.com',
    'contains a line break': 'amara@example.com\nBcc: x@example.com',
    'two @ signs': 'a@b@example.com',
    'a number': 12345,
    'a list': ['a@example.com'],
    'an object': { email: 'a@example.com' },
    'nothing at all': undefined,
    'longer than 254 characters': 'a'.repeat(250) + '@example.com',
    'a name part longer than 64 characters': 'a'.repeat(65) + '@example.com',
  }
  for (const [label, value] of Object.entries(bad)) {
    const r = await callWorker(worker, signupRequest({ email: value }))
    check(label + ' -> 400, Mailchimp not asked', r.status === 400 && r.calls.length === 0, r.status + ' calls=' + r.calls.length)
  }
  const notJson = await callWorker(worker, signupRequest(null, { rawBody: 'this is not json' }))
  check('a body that is not JSON -> 400', notJson.status === 400 && notJson.calls.length === 0, notJson.status)
  const huge = await callWorker(worker, signupRequest(null, { rawBody: JSON.stringify({ email: 'a@example.com', junk: 'x'.repeat(50000) }) }))
  check('a huge body -> 413, Mailchimp not asked', huge.status === 413 && huge.calls.length === 0, huge.status)
}

// ── 4. What Mailchimp answers ──────────────────────────────────────────────────
console.log('\nWhat visitors are told')
{
  const fresh = await callWorker(worker, signupRequest({ email: 'new.person@example.com' }))

  mailchimpWillSay = () => ({ status: 400, body: { title: 'Member Exists', detail: 'known.person@example.com is already a list member.' } })
  const exists = await callWorker(worker, signupRequest({ email: 'known.person@example.com' }))
  check('someone already on the list gets the SAME answer as a new person', exists.status === fresh.status && exists.text === fresh.text, exists.status + ' ' + exists.text)

  mailchimpWillSay = () => ({ status: 400, body: { title: 'Invalid Resource', detail: 'fake.address@example.com looks fake or invalid, please enter a real email address.' } })
  const rejected = await callWorker(worker, signupRequest({ email: 'fake.address@example.com' }))
  check('a refusal from Mailchimp -> 400', rejected.status === 400, rejected.status)
  check('...and Mailchimp\'s own wording is NOT passed on', !/looks fake|Invalid Resource|list member/i.test(rejected.text), rejected.text)

  mailchimpWillSay = () => ({ status: 500, body: { title: 'Internal Server Error', detail: 'secret internal detail ' + PRACTICE_KEY } })
  const down = await callWorker(worker, signupRequest({ email: 'down.test@example.com' }))
  check('Mailchimp having a bad day -> 502 with a plain message', down.status === 502, down.status)
  check('...and nothing internal leaks', !/internal|secret/i.test(down.text) && !down.text.includes(PRACTICE_KEY), down.text)

  mailchimpWillSay = () => ({ throws: 'network exploded near ' + PRACTICE_KEY })
  const crashed = await callWorker(worker, signupRequest({ email: 'crash.test@example.com' }))
  check('a network failure -> 5xx with a plain message', crashed.status >= 500 && crashed.status < 600, crashed.status)
  check('...and the error text is not shown', !/exploded|network/i.test(crashed.text) && !crashed.text.includes(PRACTICE_KEY), crashed.text)

  mailchimpWillSay = () => ({ status: 200, body: { id: 'abc', status: 'pending' } })
  const missing = await callWorker(worker, signupRequest({ email: 'nokey.test@example.com' }), { MAILCHIMP_AUDIENCE_ID: 'aud123practice', MAILCHIMP_DC: 'us10' })
  check('with the key missing it says "server error" and stops', missing.status === 500 && missing.calls.length === 0, missing.status)
}

// ── 5. Speed limit ─────────────────────────────────────────────────────────────
console.log('\nSpeed limit')
{
  mailchimpWillSay = () => ({ status: 200, body: { id: 'abc', status: 'pending' } })

  // (a) Cloudflare's own limiter, when it is switched on for the Worker
  const keysSeen = []
  const strictLimiter = { limit: async ({ key }) => { keysSeen.push(key); return { success: false } } }
  const blocked = await callWorker(worker, signupRequest({ email: 'speed.test@example.com' }, { ip: '198.51.100.7' }), { ...PRACTICE_ENV, RATE_LIMITER: strictLimiter })
  check('when the limiter says no -> 429', blocked.status === 429, blocked.status)
  check('...and Mailchimp is not asked', blocked.calls.length === 0)
  check('...and visitors are counted by their internet address', keysSeen.length === 1 && keysSeen[0] === '198.51.100.7', JSON.stringify(keysSeen))
  const relaxedLimiter = { limit: async () => ({ success: true }) }
  const allowed = await callWorker(worker, signupRequest({ email: 'speed.test@example.com' }), { ...PRACTICE_ENV, RATE_LIMITER: relaxedLimiter })
  check('when the limiter says yes -> normal sign-up', allowed.status === 200 && allowed.calls.length === 1, allowed.status)

  // (b) without Cloudflare's limiter there is a basic one inside the Worker
  const sameVisitor = '192.0.2.99'
  const results = []
  for (let i = 0; i < 8; i++) results.push((await callWorker(worker, signupRequest({ email: `burst${i}@example.com` }, { ip: sameVisitor }))).status)
  check('one visitor sending 8 in a row is stopped part-way (429)', results.includes(429) && results[0] === 200, results.join(','))
  const otherVisitor = await callWorker(worker, signupRequest({ email: 'someone.else@example.com' }, { ip: '192.0.2.100' }))
  check('...and a different visitor is not affected', otherVisitor.status === 200, otherVisitor.status)

  // (c) both together: Cloudflare's limiter is not exact, so the Worker's own brake must stay on
  // even when Cloudflare's limiter says "yes" every time.
  const generous = { limit: async () => ({ success: true }) }
  const withBoth = []
  for (let i = 0; i < 8; i++) {
    withBoth.push((await callWorker(worker, signupRequest({ email: `both${i}@example.com` }, { ip: '192.0.2.150' }), { ...PRACTICE_ENV, RATE_LIMITER: generous })).status)
  }
  check('the Worker\'s own brake still works when Cloudflare\'s limiter keeps saying yes', withBoth[0] === 200 && withBoth.includes(429), withBoth.join(','))
}

// ── 6. The code itself ─────────────────────────────────────────────────────────
console.log('\nThe code file')
{
  const source = fs.readFileSync(workerFile, 'utf8')
  check('has no "allow everyone" (*) setting', !/Allow-Origin['"]?\s*:\s*['"]\*['"]/.test(source))
  check('has no key written into it', !/[0-9a-f]{32}-us\d+/i.test(source) && !/apikey:[A-Za-z0-9]{10,}/.test(source))
  check('never sets the status to "subscribed"', !/status['"]?\s*:\s*['"]subscribed['"]/.test(source))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
