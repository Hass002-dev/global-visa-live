'use strict'

// C12: the newsletter boxes on the website pages.
//
// The newsletter Worker now uses DOUBLE OPT-IN: a person is only added to the list after they click
// the confirm button in an email from Mailchimp. So the pages must:
//   1. never tell people they are already "subscribed" or "on the list";
//   2. tell them to check their inbox and confirm;
//   3. only show that message if the Worker really said yes (the answer is checked), so a refused or
//      slowed-down sign-up never looks like it worked.
//
// This only READS the page files. Nothing is changed and no server is needed.
//   node tests/static/newsletter-pages-test.js

const fs = require('fs')
const path = require('path')

const repo = path.resolve(__dirname, '..', '..')
const SKIP_FOLDERS = new Set(['node_modules', '.git', '_private', 'tests', 'workers', 'dist', 'scripts'])
const NEW_MESSAGE = 'Almost done! Check your inbox and click the confirm button.'

let passed = 0
let failed = 0
function check(name, ok, detail) {
  if (ok) { passed++ } else { failed++; console.log('  FAIL ' + name + (detail ? '   -> ' + detail : '')) }
}

function findPages(folder, found = []) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (SKIP_FOLDERS.has(entry.name)) continue
    const full = path.join(folder, entry.name)
    if (entry.isDirectory()) findPages(full, found)
    else if (entry.name.endsWith('.html')) found.push(full)
  }
  return found
}

// The pages that really have a sign-up box (some only list the Worker in their security settings).
const pages = findPages(repo).filter((file) => {
  const text = fs.readFileSync(file, 'utf8')
  return text.includes('id="newsletter-success"') && text.includes("workers.dev/'")
})
const label = (file) => path.relative(repo, file).replace(/\\/g, '/')

check('found the sign-up pages', pages.length >= 55, 'only found ' + pages.length)

for (const file of pages) {
  const text = fs.readFileSync(file, 'utf8')
  const name = label(file)

  // 1 + 2: the words people see
  const successBox = text.match(/id="newsletter-success"[^>]*>([\s\S]*?)<\/p>/)
  const successWords = successBox ? successBox[1].replace(/<[^>]+>/g, '').trim() : ''
  check(name + ': the success box asks them to confirm by email', successWords === NEW_MESSAGE, JSON.stringify(successWords))
  check(name + ': nothing says "on the list" or "Subscribed"', !/you(?:'|’| a)re? on the list|Subscribed!/i.test(text), '')

  // 3: the answer is checked. Look at the code right after the call to the Worker.
  const callAt = text.indexOf("workers.dev/'")
  const afterCall = text.slice(callAt, callAt + 700)
  check(name + ': success is only shown when the Worker answered yes', /\.ok\b/.test(afterCall), '')
}

console.log(`${passed} checks passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
