// Makes PRACTICE copies of the website pages for the browser tests.
//
// The real portal.html and admin.html talk to the live Firebase project. A practice copy has two
// changes: the project settings are swapped for made-up "demo-gvj" ones, and the page is told to use
// the practice servers on this computer. The real files are only read, never changed. The copies are
// written to a temporary folder and served from there.
import fs from 'node:fs'
import path from 'node:path'

const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/10.12.0/firebase-'
const PRACTICE_SETTINGS = "const firebaseConfig = { apiKey: 'demo-key', authDomain: 'demo-gvj.firebaseapp.com', projectId: 'demo-gvj', storageBucket: 'demo-gvj.appspot.com', appId: 'demo' };"
const LIVE_PROJECT_ADDRESS = 'global-visa-journeys.firebaseapp.com'

// Every page carries a Content Security Policy (job C5) listing the only addresses it may talk to. The
// practice servers are not on that list, so the real rule correctly blocks them. In the practice COPY
// (never the real file) we add exactly these three addresses and change nothing else about the rule.
const PRACTICE_SERVER_ADDRESSES = 'http://127.0.0.1:9099 http://127.0.0.1:8080 http://127.0.0.1:9199'

// Returns the page's HTML, pointed at the practice servers. Stops if any live setting is left behind.
export function pointAtPracticeServers(html, pageName) {
  let page = html.replace(/\r\n/g, '\n').replace(/const firebaseConfig = \{[\s\S]*?\n\};/, PRACTICE_SETTINGS)
  if (page.includes(LIVE_PROJECT_ADDRESS)) throw new Error('live settings were left in ' + pageName)

  // let the protection rule in this practice copy reach the practice servers
  const rule = page.match(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/)
  if (!rule || (rule[0].match(/connect-src /g) || []).length !== 1) throw new Error('expected exactly one connect-src in the protection rule of ' + pageName)
  page = page.replace(rule[0], rule[0].replace('connect-src ', 'connect-src ' + PRACTICE_SERVER_ADDRESSES + ' '))

  page = page.replace(/import \{ initializeApp \}/,
    `import { connectAuthEmulator } from "${FIREBASE_SDK}auth.js";\n` +
    `import { connectFirestoreEmulator } from "${FIREBASE_SDK}firestore.js";\n` +
    `import { connectStorageEmulator } from "${FIREBASE_SDK}storage.js";\n` +
    'import { initializeApp }')
  page = page.replace('const storage = getStorage(app);',
    'const storage = getStorage(app);\n' +
    "connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });\n" +
    "connectFirestoreEmulator(db, '127.0.0.1', 8080);\n" +
    "connectStorageEmulator(storage, '127.0.0.1', 9199);")

  if (!page.includes('connectFirestoreEmulator(db')) throw new Error('the practice servers were not connected in ' + pageName)
  return page
}

// Copies the portal and admin pages (made safe) plus the files they need into `siteDir`.
export function buildPracticeSite(repo, siteDir) {
  fs.mkdirSync(siteDir, { recursive: true })
  for (const page of ['portal.html', 'admin.html']) {
    const practice = pointAtPracticeServers(fs.readFileSync(path.join(repo, page), 'utf8'), page)
    fs.writeFileSync(path.join(siteDir, page), practice)
  }
  for (const file of ['output.css', 'cookie-consent.js', 'app-check-time-limit.js']) {
    fs.copyFileSync(path.join(repo, file), path.join(siteDir, file))
  }
}

// Chrome is only used to drive the practice pages. Set CHROME_PATH if yours is somewhere unusual.
export function findChrome() {
  const found = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe']
    .filter(Boolean).find((p) => fs.existsSync(p))
  if (!found) { console.error('Chrome was not found. Install Chrome or set CHROME_PATH.'); process.exit(1) }
  return found
}
