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
check('the App Check line is still in the rules for the three open forms', appCheckLines >= 3, String(appCheckLines))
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

// ---- Enquiries: exactly the five fields the homepage form sends --------------------------------
const homepage = fs.readFileSync(path.join(repo, 'index.html'), 'utf8')
const enquiryBlock = (homepage.match(/addDoc\(collection\(db, "enquiries"\), \{([\s\S]*?)\}\);/) || [])[1] || ''
const enquiryPageFields = [...enquiryBlock.matchAll(/^\s*(\w+)\s*:/gm)].map((m) => m[1]).sort()
check('enquiries: the page sends exactly name, email, phone, message and timestamp', JSON.stringify(enquiryPageFields) === JSON.stringify(['email', 'message', 'name', 'phone', 'timestamp']), enquiryPageFields.join(','))

const enquiry = { name: 'Amara Testperson', email: 'amara@example.test', phone: '+44 7000 000001', message: 'How long does a visa take?', timestamp: new Date() }
check('enquiries: what the homepage form sends is saved', await save('enquiries', enquiry))
check('enquiries: with an empty phone it is saved (phone is optional)', await save('enquiries', { ...enquiry, phone: '' }))
check('enquiries: with the longest allowed text it is saved', await save('enquiries', { ...enquiry, name: 'N'.repeat(200), phone: '1'.repeat(40), message: 'm'.repeat(2000) }))
check('enquiries: with an extra field it is refused', !(await save('enquiries', { ...enquiry, website: 'spam' })))
check('enquiries: with a field missing it is refused', !(await save('enquiries', { name: enquiry.name, email: enquiry.email, message: enquiry.message, timestamp: enquiry.timestamp })))
check('enquiries: with a name over 200 characters it is refused', !(await save('enquiries', { ...enquiry, name: 'N'.repeat(201) })))
check('enquiries: with a phone over 40 characters it is refused', !(await save('enquiries', { ...enquiry, phone: '1'.repeat(41) })))
check('enquiries: with a message over 2000 characters it is refused', !(await save('enquiries', { ...enquiry, message: 'm'.repeat(2001) })))
check('enquiries: a huge 900 KB message is refused', !(await save('enquiries', { ...enquiry, message: 'm'.repeat(900000) })))
check('enquiries: with the time as text instead of a date it is refused', !(await save('enquiries', { ...enquiry, timestamp: new Date().toISOString() })))
check('enquiries: with a too-short email it is refused', !(await save('enquiries', { ...enquiry, email: 'a@b.c' })))

// ---- Newsletter: closed -------------------------------------------------------------------------
check('newsletter_subs: closed, even a normal-looking entry is refused', !(await save('newsletter_subs', { email: 'amara@example.test', source: 'footer_signup', timestamp: new Date() })))

// ---- Quiz leads: exactly what the student and work quizzes send ----------------------------------
/* Plain values -> Firestore's typed values, with maps and lists too. */
function deep(value) {
  if (Array.isArray(value)) return { arrayValue: { values: value.map(deep) } }
  if (value && typeof value === 'object' && !(value instanceof Date)) return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v)])) } }
  return typed(value)
}
async function saveDeep(collection, data) {
  const res = await fetch(`${DOCS}/${collection}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: deep(data).mapValue.fields }) })
  return res.status === 200
}
// Every question asked by the two quizzes must be one the rule knows.
const ruleQuestions = ((realRules.match(/answers\.keys\(\)\.hasOnly\(\[([^\]]*)\]\)/) || [])[1] || '').match(/'(\w+)'/g)?.map((q) => q.slice(1, -1)) || []
for (const quizPage of ['student.html', 'work.html']) {
  const questions = [...new Set([...fs.readFileSync(path.join(repo, quizPage), 'utf8').matchAll(/data-q="(\w+)"/g)].map((m) => m[1]))]
  check(`quiz_leads: the rule knows every question in ${quizPage}`, questions.length > 0 && questions.every((q) => ruleQuestions.includes(q)), questions.join(',') + ' | rule: ' + ruleQuestions.join(','))
}
const studentLead = {
  quizType: 'student', email: 'amara@example.test', page: 'student.html', timestamp: new Date().toISOString(), source: 'quiz_lead',
  answers: { budget: 'under10', english: 'ielts_high', grades: 'excellent', subject: 'medicine' },
  result: { intro: 'Hungary offers world-class Medicine programmes in English at significantly lower cost than most alternatives. Based on your subject and budget, this is your strongest route.',
    cost: 'Estimated annual cost: £8,000 to £12,000 including living costs.', universities: ['University of Pécs (Hungary)', 'University of Debrecen (Hungary)', 'Semmelweis University (Hungary)'] },
}
const workLead = {
  quizType: 'work', email: 'kofi@example.test', page: 'work.html', timestamp: new Date().toISOString(), source: 'quiz_lead',
  answers: { trade: 'electrical', quals: 'formal', english: 'good', funds: 'ready', timeline: 'asap' }, result: { outcome: 'ready' },
}
check('quiz_leads: a student quiz lead is saved', await saveDeep('quiz_leads', studentLead))
check('quiz_leads: a work quiz lead is saved', await saveDeep('quiz_leads', workLead))
check('quiz_leads: a lead saved before any result (empty result) is saved', await saveDeep('quiz_leads', { ...workLead, answers: {}, result: {} }))
check('quiz_leads: with an extra field it is refused', !(await saveDeep('quiz_leads', { ...workLead, extra: 'x' })))
const workLeadWithoutSource = Object.fromEntries(Object.entries(workLead).filter(([key]) => key !== 'source'))
check('quiz_leads: with a field missing it is refused', !(await saveDeep('quiz_leads', workLeadWithoutSource)))
check('quiz_leads: with an unknown quiz type it is refused', !(await saveDeep('quiz_leads', { ...workLead, quizType: 'other', page: 'other.html' })))
check('quiz_leads: with a page that does not match the quiz it is refused', !(await saveDeep('quiz_leads', { ...workLead, page: 'student.html' })))
check('quiz_leads: with an unknown question it is refused', !(await saveDeep('quiz_leads', { ...workLead, answers: { ...workLead.answers, salary: 'high' } })))
check('quiz_leads: with an answer over 30 characters it is refused', !(await saveDeep('quiz_leads', { ...workLead, answers: { ...workLead.answers, trade: 't'.repeat(31) } })))
check('quiz_leads: with an intro over 400 characters it is refused', !(await saveDeep('quiz_leads', { ...studentLead, result: { ...studentLead.result, intro: 'i'.repeat(401) } })))
check('quiz_leads: with 6 universities it is refused', !(await saveDeep('quiz_leads', { ...studentLead, result: { ...studentLead.result, universities: ['a', 'b', 'c', 'd', 'e', 'f'] } })))
check('quiz_leads: with a university line over 100 characters it is refused', !(await saveDeep('quiz_leads', { ...studentLead, result: { ...studentLead.result, universities: ['u'.repeat(101)] } })))
check('quiz_leads: with an unknown work outcome it is refused', !(await saveDeep('quiz_leads', { ...workLead, result: { outcome: 'hired' } })))
check('quiz_leads: a huge 900 KB lead is refused', !(await saveDeep('quiz_leads', { ...studentLead, result: { ...studentLead.result, cost: 'c'.repeat(900000) } })))
{
  const res = await fetch(`${DOCS}/quiz_leads`)
  check('quiz_leads: a visitor cannot read the leads back', res.status === 403, 'HTTP ' + res.status)
}

// ---- Blog robot: automatic IDs only --------------------------------------------------------------
/* A practice sign-in pass for the practice database (it accepts unsigned passes). */
function practicePass(email, uid) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ iss: 'https://securetoken.google.com/' + PROJECT, aud: PROJECT, auth_time: now, iat: now, exp: now + 3600,
    sub: uid, user_id: uid, email, email_verified: true, firebase: { sign_in_provider: 'password', identities: { email: [email] } } }) + '.'
}
const botPass = practicePass('blog-bot@globalvisajourneys.com', 'blogbot-practice-uid')
const botPost = { title: 'Practice robot post', slug: 'practice-robot-post', category: 'General Visa Strategy', author: 'GVJ Team', excerpt: 'Made-up.',
  body: 'Made-up.', bodyHtml: '<p>Made-up.</p>', ctaType: 'quickscan', status: 'published', live: false, createdAt: new Date(), updatedAt: new Date() }
async function botSave(documentId) {
  const url = `${DOCS}/blog_posts` + (documentId === null ? '' : '?documentId=' + encodeURIComponent(documentId))
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + botPass }, body: JSON.stringify({ fields: deep(botPost).mapValue.fields }) })
  return res.status === 200
}
check('blog robot: a post with an automatic ID is saved', await botSave(null))
check('blog robot: a post with a chosen 20-letter ID is saved too (same shape as automatic)', await botSave('Ab3dE5gH7jK9mN1pQ2rS'))
check("blog robot: an ID that tries to carry code is refused", !(await botSave("x');alert(1);('")))
check('blog robot: an ID with quotes and spaces is refused', !(await botSave('y" onmouseover="alert(2)')))
check('blog robot: a readable ID (the slug) is refused', !(await botSave('practice-robot-post')))
check('blog robot: a 21-letter ID is refused', !(await botSave('Ab3dE5gH7jK9mN1pQ2rSx')))
check('blog robot: a live post is still refused', !(await (async () => {
  const res = await fetch(`${DOCS}/blog_posts`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + botPass }, body: JSON.stringify({ fields: deep({ ...botPost, live: true }).mapValue.fields }) })
  return res.status === 200
})()))

await loadRules(realRules)
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
