// The Firestore rules for the three public forms, tested on the PRACTICE database (emulator).
//
//   npm run test:practice      (runs this inside the emulator, with made-up people only)
//
// The practice database cannot hand out App Check passes, so:
//   1. With the real rules, a save with no App Check pass must be refused (App Check is still required).
//   2. Then the same rules are loaded with only "request.app != null" switched off, and every
//      other part of each rule is tested: the exact fields, the types and the length limits.

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { assertPracticeOnly } = require('../helpers/practice-only.js')
assertPracticeOnly({ needs: ['database'] })

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const PROJECT = process.env.GCLOUD_PROJECT
const HOST = 'http://' + process.env.FIRESTORE_EMULATOR_HOST
const DOCS = `${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`

let passed = 0
let failed = 0
function check(name, ok, detail) {
  if (ok) { passed++ } else { failed++; console.log('  FAIL ' + name + (detail ? '   -> ' + detail : '')) }
}

const realRules = fs.readFileSync(path.join(repo, 'firestore.rules'), 'utf8')
async function loadRules(text) {
  const res = await fetch(`${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: text }] } }),
  })
  if (!res.ok) throw new Error('the practice database did not accept the rules: ' + (await res.text()).slice(0, 300))
}

/* Plain values -> Firestore's typed values. A Date becomes a timestamp. */
function typed(value) {
  if (value instanceof Date) return { timestampValue: value.toISOString() }
  if (typeof value === 'number') return { integerValue: String(value) }
  if (typeof value === 'boolean') return { booleanValue: value }
  return { stringValue: value }
}
/* A visitor's save, with no sign-in and no App Check pass. Returns true if the rules allowed it. */
async function save(collection, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typed(v)]))
  const res = await fetch(`${DOCS}/${collection}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) })
  return res.status === 200
}

// ---- The fields the page really sends, read from calculator.html itself ----------------------
const page = fs.readFileSync(path.join(repo, 'calculator.html'), 'utf8')
const payloadBlock = (page.match(/const payload = \{([\s\S]*?)\n\s*\};/) || [])[1] || ''
const pageFields = [...payloadBlock.matchAll(/^\s*(\w+)\s*:/gm)].map((m) => m[1])
const ruleFields = JSON.parse('[' + ((realRules.match(/hasOnly\((\[[^\]]*'fullName'[^\]]*\])\)/) || [])[1] || '[]').slice(1, -1).replace(/'/g, '"').replace(/\s+/g, ' ') + ']')

check('the page sends 21 fields to Firestore', pageFields.length === 21, pageFields.length + ': ' + pageFields.join(','))
check('the robot-check answer is not among them', !pageFields.includes('turnstileToken'))
check('the rule lists exactly the fields the page sends', JSON.stringify([...pageFields].sort()) === JSON.stringify([...ruleFields].sort()),
  'page: ' + pageFields.join(',') + ' | rule: ' + ruleFields.join(','))

// A made-up person, with every field filled in, and the longest text the form allows.
const fullAssessment = {
  fullName: 'Amara Testperson',
  email: 'amara@example.test',
  whatsapp: '+447000000001',
  nationality: 'Sierra Leone',
  countryOfResidence: 'United Kingdom',
  destination: 'Spain',
  purposeOfTravel: 'Tourism',
  travelDateFrom: '2027-03-01',
  travelDateTo: '2027-03-08',
  employmentStatus: 'Employed',
  monthlyIncomeRange: '£2,000–£3,500',
  bankBalanceRange: 'Over £6,000',
  statementHistory: '6 months or more',
  hasSponsor: 'No',
  previousRefusal: 'Yes',
  refusalDetail: 'Spain 2022 '.repeat(45).slice(0, 500),
  travelHistory: 'Europe or USA',
  heardAboutUs: 'Google',
  additionalNotes: 'Practice note. '.repeat(140).slice(0, 2000),
  timestamp: new Date().toISOString(),
  source: 'manual_assessment',
}
const without = (key) => Object.fromEntries(Object.entries(fullAssessment).filter(([k]) => k !== key))

console.log('Testing the Firestore rules for the public forms (practice database)')

// 1. The real rules: App Check is still required.
await loadRules(realRules)
check('real rules: an assessment with no App Check pass is refused', !(await save('assessments', fullAssessment)))
check('real rules: an enquiry with no App Check pass is refused', !(await save('enquiries', { name: 'A', email: 'amara@example.test', phone: '1', message: 'Hi', timestamp: new Date() })))

// 2. Everything else in the rules, with only the App Check line switched off.
const appCheckLines = (realRules.match(/request\.app != null/g) || []).length
check('the App Check line is still in the rules for the forms', appCheckLines >= 4, String(appCheckLines))
await loadRules(realRules.replace(/request\.app != null/g, 'true'))

check('a full assessment, every field filled, is saved', await save('assessments', fullAssessment))
check('a normal assessment with empty notes and no refusal is saved', await save('assessments', { ...fullAssessment, previousRefusal: 'No', refusalDetail: 'N/A', additionalNotes: '' }))
check('with the robot-check answer added (22 fields) it is refused', !(await save('assessments', { ...fullAssessment, turnstileToken: 'pretend' })))
check('with an unknown extra field it is refused', !(await save('assessments', { ...fullAssessment, somethingElse: 'x' })))
check('with a field missing it is refused', !(await save('assessments', without('heardAboutUs'))))
check('with no email it is refused', !(await save('assessments', without('email'))))
check('with a too-short email it is refused', !(await save('assessments', { ...fullAssessment, email: 'a@b.c' })))
check('with an email of 256 characters it is refused', !(await save('assessments', { ...fullAssessment, email: 'a'.repeat(243) + '@example.test' })))
check('with an empty name it is refused', !(await save('assessments', { ...fullAssessment, fullName: '' })))
check('with a name over 120 characters it is refused', !(await save('assessments', { ...fullAssessment, fullName: 'A'.repeat(121) })))
check('with notes over 2000 characters it is refused', !(await save('assessments', { ...fullAssessment, additionalNotes: 'x'.repeat(2001) })))
check('with refusal details over 500 characters it is refused', !(await save('assessments', { ...fullAssessment, refusalDetail: 'x'.repeat(501) })))
check('with a number instead of text it is refused', !(await save('assessments', { ...fullAssessment, whatsapp: 447000000001 })))
check('with a different source it is refused', !(await save('assessments', { ...fullAssessment, source: 'somewhere_else' })))
{
  const res = await fetch(`${DOCS}/assessments`)
  check('a visitor cannot read the assessments back', res.status === 403, 'HTTP ' + res.status)
}

// The other two forms, with exactly what their pages send today.
check('enquiries: what the homepage form sends is saved', await save('enquiries', {
  name: 'Amara Testperson', email: 'amara@example.test', phone: '+44 7000 000001', message: 'How long does a visa take?', timestamp: new Date(),
}))
check('newsletter_subs: an email, source and time would be saved', await save('newsletter_subs', { email: 'amara@example.test', source: 'footer_signup', timestamp: new Date() }))

await loadRules(realRules)
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
