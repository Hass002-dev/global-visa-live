/**
 * GVJ Newsletter Worker  (Cloudflare name: gvj-mailchimp)
 *
 * The newsletter box on the website sends an email address here. This Worker checks it and asks
 * Mailchimp to add the person. It exists so the Mailchimp key never has to be in the website.
 *
 * What it does, in order:
 *   1. Only our own website may call it (a look-alike address or another site is refused).
 *   2. A visitor who sends too many requests too fast is slowed down (429).
 *   3. The email is checked: it must look like an email and must not be huge.
 *   4. Mailchimp is asked to add the person as "pending". That means DOUBLE OPT-IN: Mailchimp emails
 *      them a confirm button, and they only join the list once they click it. Nobody can sign up
 *      someone else's address without that person agreeing.
 *   5. Visitors are only ever told "done", "that address cannot be used" or "try later".
 *      Mailchimp's own wording and our internal errors are never passed on.
 *
 * Secrets and settings are set in Cloudflare (never in this file, because this file is in git):
 *   MAILCHIMP_API_KEY      (secret)  the Mailchimp key. Dashboard > Workers & Pages > gvj-mailchimp >
 *                                    Settings > Variables and Secrets > Add > type "Secret"
 *   MAILCHIMP_AUDIENCE_ID  (text)    the audience (list) id
 *   MAILCHIMP_DC           (text)    the data centre at the end of the key, for example us10
 *   RATE_LIMITER           (binding, optional) Cloudflare's own speed limiter. See wrangler.toml.
 *                                    The Worker also has a counter of its own, which always runs.
 */

// The only website allowed to use this Worker.
const ALLOWED_ORIGINS = ['https://www.globalvisajourneys.com'];

const MAX_BODY_BYTES = 1000;          // a real sign-up is about 40 bytes
const MAX_EMAIL_LENGTH = 254;         // the longest an email address is allowed to be
const MAX_NAME_PART_LENGTH = 64;      // the part before the @
const MAILCHIMP_TIMEOUT_MS = 8000;    // do not wait for Mailchimp forever
const SIGNUP_TAG = 'Website Signup';

// Basic shape: something, an @, something, a dot, something. No spaces anywhere.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

// The Worker's own speed limit. It always runs, next to Cloudflare's limiter (see isTooFast).
// It remembers visitors only inside one running copy of the Worker, so it is a brake, not a wall.
const WORKER_MAX_REQUESTS = 5;
const WORKER_WINDOW_MS = 60 * 1000;
const recentRequestsByVisitor = new Map();


// ── Replies ────────────────────────────────────────────────────────────────────

// Every reply is plain JSON. The "allowed website" header is added only for our own website.
function reply(status, body, origin) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (ALLOWED_ORIGINS.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function answerToBrowserCheck(origin) {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    },
  });
}


// ── Speed limit ────────────────────────────────────────────────────────────────

function visitorAddress(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

// Returns true when this visitor should be told to slow down.
// Two brakes, and either one can say "too fast". Cloudflare's limiter is shared across its servers
// but is not exact (it can let a few extra through). The Worker's own counter is exact, but only
// within one running copy. Together they cover each other's gaps.
async function isTooFast(request, env) {
  const visitor = visitorAddress(request);

  if (countedInMemoryAsTooFast(visitor)) return true;

  if (env.RATE_LIMITER) {
    const { success } = await env.RATE_LIMITER.limit({ key: visitor });
    if (!success) return true;
  }
  return false;
}

// Counts this visitor's requests in the last minute, here in memory.
function countedInMemoryAsTooFast(visitor) {
  const now = Date.now();
  const recent = (recentRequestsByVisitor.get(visitor) || []).filter((time) => now - time < WORKER_WINDOW_MS);
  recent.push(now);
  recentRequestsByVisitor.set(visitor, recent);

  if (recentRequestsByVisitor.size > 5000) forgetOldVisitors(now); // keep memory small
  return recent.length > WORKER_MAX_REQUESTS;
}

function forgetOldVisitors(now) {
  for (const [visitor, times] of recentRequestsByVisitor) {
    if (times.every((time) => now - time >= WORKER_WINDOW_MS)) recentRequestsByVisitor.delete(visitor);
  }
}


// ── Reading and checking the email ─────────────────────────────────────────────

// Reads the request body, but gives up if it is bigger than we would ever expect.
// Returns the text, or null if it was too big.
async function readSmallBody(request) {
  const reader = request.body ? request.body.getReader() : null;
  if (!reader) return '';

  const pieces = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    pieces.push(value);
  }
  return new TextDecoder().decode(await new Blob(pieces).arrayBuffer());
}

// Turns whatever was typed into a clean address, or returns null if it cannot be an email.
function cleanEmail(value) {
  if (typeof value !== 'string') return null;

  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH) return null;
  if (CONTROL_CHARACTERS.test(email)) return null;
  if (!EMAIL_SHAPE.test(email)) return null;

  const [namePart, ...rest] = email.split('@');
  if (rest.length !== 1) return null;                      // more than one @
  if (namePart.length > MAX_NAME_PART_LENGTH) return null;
  return email;
}


// ── Mailchimp ──────────────────────────────────────────────────────────────────

// The three settings must be there and look right before we use them to build an address.
function mailchimpSettingsAreValid(env) {
  return (
    typeof env.MAILCHIMP_API_KEY === 'string' && env.MAILCHIMP_API_KEY.length > 0 &&
    /^[A-Za-z0-9]+$/.test(env.MAILCHIMP_AUDIENCE_ID || '') &&
    /^[a-z]{2}\d{1,2}$/.test(env.MAILCHIMP_DC || '')
  );
}

// Asks Mailchimp to add the person. The answer is one of:
//   'asked'        Mailchimp accepted it (a confirm email is on its way)
//   'already-here' the address is already on the list
//   'refused'      Mailchimp will not take this address
//   'unavailable'  Mailchimp is down or did not answer
async function askMailchimpToAdd(email, env) {
  let response;
  try {
    response = await fetch(
      `https://${env.MAILCHIMP_DC}.api.mailchimp.com/3.0/lists/${env.MAILCHIMP_AUDIENCE_ID}/members`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Basic ${btoa(`apikey:${env.MAILCHIMP_API_KEY}`)}`,
        },
        // "pending" is what makes Mailchimp send the confirm email (double opt-in).
        body: JSON.stringify({ email_address: email, status: 'pending', tags: [SIGNUP_TAG] }),
        signal: AbortSignal.timeout(MAILCHIMP_TIMEOUT_MS),
      }
    );
  } catch (error) {
    console.error('Mailchimp could not be reached.'); // no details: they could contain the key or the email
    return 'unavailable';
  }

  if (response.ok) return 'asked';

  let title = '';
  try { title = (await response.json()).title || ''; } catch { /* not JSON: ignore */ }

  if (title === 'Member Exists') return 'already-here';
  if (response.status >= 400 && response.status < 500) {
    console.error('Mailchimp refused an address: ' + title);
    return 'refused';
  }
  console.error('Mailchimp had a problem: status ' + response.status);
  return 'unavailable';
}


// ── The Worker ─────────────────────────────────────────────────────────────────

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const fromOurWebsite = ALLOWED_ORIGINS.includes(origin);

    // The browser asks "may this website call you?" before the real request.
    if (request.method === 'OPTIONS') {
      return fromOurWebsite ? answerToBrowserCheck(origin) : new Response(null, { status: 403 });
    }

    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405 });
    }

    if (!fromOurWebsite) {
      return new Response(JSON.stringify({ error: 'Not allowed' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    }

    if (await isTooFast(request, env)) {
      return reply(429, { error: 'Too many attempts. Please wait a minute and try again.' }, origin);
    }

    // Read and check the email.
    const text = await readSmallBody(request);
    if (text === null) return reply(413, { error: 'That request is too big.' }, origin);

    let body;
    try { body = JSON.parse(text); } catch { return reply(400, { error: 'Please enter a valid email address.' }, origin); }

    const email = cleanEmail(body && body.email);
    if (!email) return reply(400, { error: 'Please enter a valid email address.' }, origin);

    // A setup mistake on our side must not be blamed on the visitor, nor explained to them.
    if (!mailchimpSettingsAreValid(env)) {
      console.error('Mailchimp settings are missing or wrong in the Worker settings.');
      return reply(500, { error: 'Something went wrong. Please try again later.' }, origin);
    }

    const result = await askMailchimpToAdd(email, env);

    // "Already on the list" looks exactly like a new sign-up, so nobody can use this box
    // to find out who is on the list.
    if (result === 'asked' || result === 'already-here') return reply(200, { success: true }, origin);
    if (result === 'refused') return reply(400, { error: 'That email address could not be added. Please check it and try again.' }, origin);
    return reply(502, { error: 'Something went wrong. Please try again later.' }, origin);
  },
};
