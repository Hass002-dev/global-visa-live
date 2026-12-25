'use strict'

// Runs the website's tests on PRACTICE servers, with made-up people and made-up files only.
//
//     npm run test:practice
//
// What it does, in order:
//   1. checks the tools it needs are installed (Java, the Firebase tools);
//   2. runs the file checks (they only read the page files, no servers needed);
//   3. runs each browser test inside fresh practice servers (the "emulators"): a practice database,
//      practice sign-in and practice file storage. They start empty and are thrown away afterwards,
//      so nothing can be left behind and nothing real can be touched;
//   4. prints one line per test and a total. It exits with an error if any test fails.

const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const repo = path.resolve(__dirname, '..')
const PRACTICE_PROJECT = 'demo-gvj' // must start with "demo-": that is what makes it a practice project

const TESTS = [
  { name: 'C5  every page carries the protection tags',        file: 'tests/static/security-tags-test.js', emulator: false },
  { name: 'C6/C7 portal and admin: no chat, sign-in box',      file: 'tests/static/portal-admin-static-test.js', emulator: false },
  { name: 'C12 newsletter boxes on the pages (confirm by email)', file: 'tests/static/newsletter-pages-test.js', emulator: false },
  { name: 'C12 newsletter Worker (pretend Mailchimp)',         file: 'tests/worker/newsletter-test.mjs', emulator: false },
  { name: 'C13 homepage enquiry form (page checks)',            file: 'tests/static/enquiry-form-test.js', emulator: false },
  { name: 'C13 homepage enquiry form in a real browser',      file: 'tests/browser/enquiry-form-test.mjs', emulator: false },
  { name: 'Calculator and assessment form in a real browser', file: 'tests/browser/calculator-test.mjs', emulator: false },
  { name: 'Form rules (assessments, enquiries, quizzes, newsletter, blog robot)', file: 'tests/rules/form-rules-test.mjs', emulator: true },
  { name: 'Real forms, blog listing and admin blog table with the live rules', file: 'tests/browser/forms-blog-rules-test.mjs', emulator: true },
  { name: 'C7  "keep me signed in" in a real browser',         file: 'tests/browser/signin-memory-test.mjs', emulator: true },
  { name: 'B5  client file uploads and downloads in a browser', file: 'tests/browser/uploads-test.mjs', emulator: true },
]

function say(text) { console.log(text) }
function stopWith(message) { console.error('\n' + message + '\n'); process.exit(1) }

// Runs one command line from the repo folder. Returns the text it printed and whether it succeeded.
function run(commandLine, env = process.env) {
  const result = spawnSync(commandLine, { cwd: repo, shell: true, encoding: 'utf8', env, maxBuffer: 50 * 1024 * 1024 })
  return { ok: result.status === 0, output: (result.stdout || '') + (result.stderr || '') }
}

// ── 1. Tools ────────────────────────────────────────────────────────────────────
function findJava(env) {
  if (run('java -version', env).ok) return env
  // Java is installed but not on the PATH: look in the usual folder.
  const base = 'C:/Program Files/Eclipse Adoptium'
  if (fs.existsSync(base)) {
    const jdk = fs.readdirSync(base).filter((d) => d.startsWith('jdk')).sort().pop()
    if (jdk) {
      const home = path.join(base, jdk)
      const fixed = { ...env, JAVA_HOME: home, PATH: path.join(home, 'bin') + path.delimiter + env.PATH }
      if (run('java -version', fixed).ok) return fixed
    }
  }
  return null
}

const env = findJava(process.env)
if (!env) stopWith('Java was not found. The practice servers need it (Eclipse Adoptium JDK 21 is fine).')
if (!run('firebase --version', env).ok) stopWith('The Firebase tools were not found. Install them with:  npm install -g firebase-tools')
if (!PRACTICE_PROJECT.startsWith('demo-')) stopWith('Refusing to run: the practice project name must start with "demo-".')

// The Firebase tools only read rules from inside the practice folder, so copy the REAL rules in
// before every run. The tests therefore always check the rules that are in the project today.
// (These copies are for testing only and are ignored by git.)
for (const rulesFile of ['firestore.rules', 'storage.rules']) {
  fs.copyFileSync(path.join(repo, rulesFile), path.join(repo, 'tests', 'practice', rulesFile))
}

// ── 2 and 3. Run the tests ──────────────────────────────────────────────────────
let totalPassed = 0
let totalFailed = 0
let testsThatFailed = 0

for (const test of TESTS) {
  const command = test.emulator
    ? `firebase emulators:exec --config tests/practice/firebase.json --project ${PRACTICE_PROJECT} --only auth,firestore,storage "node ${test.file}"`
    : `node ${test.file}`
  const { ok, output } = run(command, env)

  // each test ends with a line like "17 passed, 0 failed" (the file check says "checks passed")
  const summary = output.split('\n').reverse().find((line) => /\d+ (checks )?passed, \d+ failed/.test(line))
  const match = summary && summary.match(/(\d+) (?:checks )?passed, (\d+) failed/)
  const passed = match ? Number(match[1]) : 0
  const failed = match ? Number(match[2]) : 0
  totalPassed += passed
  totalFailed += failed

  const good = ok && match && failed === 0
  if (!good) testsThatFailed++
  say((good ? 'ok   ' : 'FAIL ') + test.name.padEnd(56) + (match ? `${passed} passed, ${failed} failed` : 'did not finish'))
  if (!good) {
    const interesting = output.split('\n').filter((l) => /^FAIL|REFUSING|Error|TEST CRASHED|not found/i.test(l)).slice(0, 8)
    interesting.forEach((l) => say('       ' + l.slice(0, 220)))
  }
}

// ── 4. Total ────────────────────────────────────────────────────────────────────
if (testsThatFailed === 0) {
  say(`\nALL GOOD: ${TESTS.length} of ${TESTS.length} tests passed (${totalPassed} checks).`)
} else {
  say(`\nNOT OK: ${testsThatFailed} of ${TESTS.length} tests failed or did not finish (${totalPassed} checks passed, ${totalFailed} failed).`)
}
process.exit(testsThatFailed === 0 ? 0 : 1)
