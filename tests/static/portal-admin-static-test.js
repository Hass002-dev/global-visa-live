// C6 + C7 static checks on the real page files (no network, no real data).
const fs = require('fs')
const REPO = require('path').resolve(__dirname, '../..')
const read = f => fs.readFileSync(`${REPO}/${f}`, 'utf8').replace(/\r\n/g, '\n')
let ok = 0, bad = 0
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : '  -> ' + extra)) }

const portal = read('portal.html'), admin = read('admin.html')

// ---------- C6: the portal (where passports are uploaded) runs no chat or tracking
const found = (portal.match(/tawk|gtag|googletagmanager|google-analytics|cookie-consent|clarity|hotjar|fbq\(/gi) || [])
check('C6 portal mentions no chat or tracking at all', found.length === 0, 'found: ' + [...new Set(found)].join(', '))
const scriptSrc = [...portal.matchAll(/<script[^>]*\ssrc=["']([^"']+)["']/gi)].map(m => m[1])
check('C6 portal loads no outside <script src>', scriptSrc.length === 0, scriptSrc.join(', '))
const importHosts = [...portal.matchAll(/from\s+["'](https?:\/\/[^"']+)["']/g)].map(m => m[1])
check('C6 portal imports code only from Firebase (gstatic.com/firebasejs)', importHosts.length > 0 && importHosts.every(u => u.startsWith('https://www.gstatic.com/firebasejs/')), importHosts.filter(u => !u.startsWith('https://www.gstatic.com/firebasejs/')).join(', '))
check('C6 portal has no iframe', !/<iframe/i.test(portal))

// ---------- C7: "keep me signed in" box, off by default, on both pages
for (const [name, html, loginFn, boxId] of [['portal', portal, 'doLogin', 'keep-signed-in'], ['admin', admin, 'doAdminLogin', 'keep-signed-in']]) {
  const box = html.match(/<input[^>]*id=["']keep-signed-in["'][^>]*>/i)
  check(`C7 ${name} has a "keep me signed in" box`, !!box)
  check(`C7 ${name} box is NOT ticked by default`, !!box && !/\schecked(\s|=|>|\/)/i.test(box[0]), box && box[0])
  check(`C7 ${name} imports session memory`, /browserSessionPersistence/.test(html))
  check(`C7 ${name} no longer forces long-term memory on every page load`, !/^\s*await setPersistence\(auth, browserLocalPersistence\);/m.test(html))
  const fn = html.split(new RegExp(`window\\.${loginFn}\\s*=`))[1] || ''
  const body = fn.slice(0, 2500)
  const iSet = body.search(/setPersistence\(/), iSign = body.search(/signInWithEmailAndPassword\(/)
  check(`C7 ${name} sets the memory type BEFORE signing in`, iSet > -1 && iSign > -1 && iSet < iSign, `setPersistence@${iSet} signIn@${iSign}`)
  check(`C7 ${name} reads the box when signing in`, /keep-signed-in/.test(body))
}
console.log(`${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
