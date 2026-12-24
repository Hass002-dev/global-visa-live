'use strict'

// C13: the homepage enquiry form.
//
// The form now sends each enquiry to our own Google script first (which checks the robot test
// and writes the Enquiries sheet), so Zapier no longer needs any access to the Firebase database.
// A copy is still saved in Firebase afterwards for our records and the 6-monthly clean-up report.
//
// This only READS index.html. Nothing is changed and no server is needed.
//   node tests/static/enquiry-form-test.js

const fs = require('fs')
const path = require('path')

const repo = path.resolve(__dirname, '..', '..')
const page = fs.readFileSync(path.join(repo, 'index.html'), 'utf8')
const calculator = fs.readFileSync(path.join(repo, 'calculator.html'), 'utf8')

let passed = 0
let failed = 0
function check(name, ok, detail) {
  if (ok) { passed++ } else { failed++; console.log('  FAIL ' + name + (detail ? '   -> ' + detail : '')) }
}

// The form itself, and the script that handles it.
const formStart = page.indexOf('<form id="enquiry-form"')
const formEnd = page.indexOf('</form>', formStart)
const form = formStart === -1 ? '' : page.slice(formStart, formEnd)

const handlerStart = page.indexOf("enqForm.addEventListener('submit'")
const handlerEnd = page.indexOf('</script>', handlerStart)
const handler = handlerStart === -1 ? '' : page.slice(handlerStart, handlerEnd)
const urlMatch = page.match(/ENQUIRY_WEBHOOK_URL\s*=\s*['"](https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec)['"]/)

// The robot check widget: same site key as the calculator and flight pages, so the same secret works.
const calculatorKey = (calculator.match(/data-sitekey="([^"]+)"/) || [])[1]
check('the page loads the Turnstile robot-check script', /<script[^>]+src="https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js"/.test(page))
check('the enquiry form contains a Turnstile widget', /class="[^"]*cf-turnstile/.test(form))
check('the widget uses the same site key as the calculator (so the same secret works)', !!calculatorKey && form.includes('data-sitekey="' + calculatorKey + '"'), String(calculatorKey))
check('there is a message that asks the visitor to complete the check', /id="enq-turnstile-error"/.test(form))

// The hidden trap field only robots fill in.
check('the form has a hidden "website" trap field', /id="enq-website"/.test(form) && /name="website"/.test(form))
check('the trap field is out of the keyboard order and hidden from screen readers', /id="enq-website"[^>]*tabindex="-1"/.test(form) && /aria-hidden="true"/.test(form))
check('the trap field switches autofill off', /autocomplete="off"/.test(form))

// The handler.
check('the page knows the address of the enquiry script', !!urlMatch)
check('the handler is there', handler.length > 0)
check('the handler reads the robot-check answer', /cf-turnstile-response/.test(handler))
check('the handler refuses to send without a robot-check answer', /if\s*\(\s*!\s*\w*[tT]oken\w*\s*\)/.test(handler))
check('the handler sends to the enquiry script', /fetch\(\s*ENQUIRY_WEBHOOK_URL/.test(handler))
check('the handler sends the four fields, the trap field and the token',
  ['name', 'email', 'phone', 'message', 'website', 'turnstileToken'].every((field) => new RegExp('\\b' + field + '\\s*:').test(handler)))
check('the handler only says "sent" when the script answered success: true', /\.success/.test(handler) && /throw/.test(handler))
check('the script is called BEFORE the Firebase copy is saved',
  handler.indexOf('fetch(') !== -1 && handler.indexOf('addDoc(') !== -1 && handler.indexOf('fetch(') < handler.indexOf('addDoc('))
check('the Firebase copy is still saved, to the enquiries collection', /addDoc\(\s*collection\(\s*db\s*,\s*["']enquiries["']\s*\)/.test(handler))
check('a failed Firebase copy does not make the visitor think the enquiry failed (own try/catch)',
  /try\s*{\s*await addDoc[\s\S]*?}\s*catch\s*\(\s*\w+\s*\)\s*{[^}]*console/.test(handler))
check('the robot check is reset after each attempt (each answer works only once)', /turnstile\.reset/.test(handler))
check('a visitor is still told to WhatsApp us if the enquiry could not be sent', /WhatsApp us directly/.test(handler))

console.log(`${passed} checks passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
