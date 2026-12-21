'use strict'

// SAFETY GUARD. Every website test calls this first.
//
// The tests sign in made-up people and upload made-up files. That is only safe on the PRACTICE
// servers (the "emulators"), which live on this computer and vanish when the test ends. If a test
// ever ran against the real website's database or file storage, it would put fake records and files
// next to real clients. So before doing anything, each test checks:
//   1. the project name starts with "demo-" (a practice project, which cannot be a real one), and
//   2. the practice servers it needs are running (that is how the Google tools know to use the
//      emulators instead of the internet).
// If anything is missing, the test stops straight away and touches nothing.
//
// `firebase emulators:exec --project demo-gvj ...` sets all of this. That is what run-all.js uses.

const SERVERS = {
  database: 'FIRESTORE_EMULATOR_HOST',
  signin: 'FIREBASE_AUTH_EMULATOR_HOST',
  files: 'FIREBASE_STORAGE_EMULATOR_HOST',
}

// `needs` lists which practice servers this test uses, e.g. ['database', 'signin', 'files'].
function assertPracticeOnly({ needs = ['database'] } = {}) {
  const project = process.env.GCLOUD_PROJECT || ''
  const problems = []

  if (!project.startsWith('demo-')) {
    problems.push(`the project name is "${project || 'not set'}", not a practice name starting with "demo-"`)
  }
  for (const server of needs) {
    if (!process.env[SERVERS[server]]) {
      problems.push(`the practice ${server} server is not running (${SERVERS[server]} is not set)`)
    }
  }

  if (problems.length > 0) {
    console.error('\nREFUSING TO RUN. This test could touch the real website, so it stopped.')
    problems.forEach((p) => console.error('  - ' + p))
    console.error('Run the tests with:  npm run test:practice\n')
    process.exit(1)
  }
}

module.exports = { assertPracticeOnly }
