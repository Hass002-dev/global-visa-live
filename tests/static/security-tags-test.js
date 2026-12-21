// C5 file check on the REAL pages: every page carries the right protection tags, placed before any script.
const fs = require('fs')
const { execSync } = require('child_process')
const REPO = require('path').resolve(__dirname, '../..')
process.chdir(REPO)
const { PUBLIC_POLICY, PRIVATE_POLICY, PRIVATE_PAGES } = require(REPO + '/scripts/lib/security-policy.js')
let ok = 0, bad = 0
const check = (n, c, x = '') => { c ? ok++ : bad++; if (!c) console.log('FAIL ' + n + '  -> ' + x) }

const pages = execSync('git ls-files "*.html"', { encoding: 'utf8' }).split('\n').filter(f => f && !/^googleab/.test(f))
for (const f of pages) {
  const html = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
  const starts = (html.match(/security-tags:start/g) || []).length
  check(`${f}: exactly one tag block`, starts === 1, String(starts))
  const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/)
  const want = PRIVATE_PAGES.includes(f) ? PRIVATE_POLICY : PUBLIC_POLICY
  check(`${f}: has the ${PRIVATE_PAGES.includes(f) ? 'strict' : 'public'} policy`, !!meta && meta[1] === want)
  check(`${f}: referrer rule present`, /<meta name="referrer" content="strict-origin-when-cross-origin">/.test(html))
  const iBlock = html.indexOf('security-tags:start')
  const firstOtherScript = html.replace(/<script>if \(window\.top[^<]*<\/script>/, '').search(/<script[\s>]/i)
  const blockEnd = html.indexOf('security-tags:end')
  const firstScriptAfterRemoval = html.slice(0, iBlock).replace(/<!--[\s\S]*?-->/g, '').search(/<script[\s>]/i)  // ignore words inside comments
  check(`${f}: tags come before every other script`, iBlock > -1 && firstScriptAfterRemoval === -1, `script found at ${firstScriptAfterRemoval} before the tags`)
  const first = html.indexOf('<!--', 0)
  check(`${f}: tags are inside <head>`, /<head[^>]*>/i.test(html) && html.search(/<head[^>]*>/i) < iBlock && iBlock < html.search(/<\/head>/i))
}
// strict pages must not mention chat, analytics or bot-check hosts
for (const f of PRIVATE_PAGES) {
  const m = fs.readFileSync(f, 'utf8').match(/Content-Security-Policy" content="([^"]*)"/)[1]
  check(`${f}: strict policy has no chat/analytics/bot-check`, !/tawk|googletagmanager|google-analytics|doubleclick|challenges\.cloudflare/.test(m), m)
}
// the files we must never touch
for (const f of ['googleab538d2cdf698372.html']) check(`${f}: left alone`, !/security-tags/.test(fs.readFileSync(f, 'utf8')))
console.log(`${pages.length} pages checked. ${ok} checks passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
