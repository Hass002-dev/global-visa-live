// Writes the browser-protection tags (job C5) into every HTML page.
//
//   node scripts/apply-security-tags.js            -> the real site (this repo)
//   node scripts/apply-security-tags.js <folder>   -> a copy of the site (used for testing)
//
// Safe to run again and again: the tags sit between two marker comments, and each run
// replaces whatever is between them. The rules themselves live in scripts/lib/security-policy.js.

const fs = require('fs');
const path = require('path');
const { PUBLIC_POLICY, PRIVATE_POLICY, PRIVATE_PAGES, REFERRER_POLICY, FRAME_BREAKER } = require('./lib/security-policy');

const START = '<!-- security-tags:start (written by scripts/apply-security-tags.js, do not edit by hand) -->';
const END = '<!-- security-tags:end -->';

// Files and folders we never touch.
const SKIP_FOLDERS = new Set(['node_modules', '.git', '_private', '.claude', 'scripts', 'workers']);
const SKIP_FILES = /^(googleab[0-9a-f]+\.html|pw-reset-helper\.html|atlys-tools-study\..*|sherpa-study\..*)$/;

function findHtmlFiles(folder) {
    const found = [];
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) {
            if (!SKIP_FOLDERS.has(entry.name)) found.push(...findHtmlFiles(full));
        } else if (entry.name.endsWith('.html') && !SKIP_FILES.test(entry.name)) {
            found.push(full);
        }
    }
    return found;
}

function buildTagBlock(relativePath) {
    const isPrivate = PRIVATE_PAGES.includes(relativePath);
    const policy = isPrivate ? PRIVATE_POLICY : PUBLIC_POLICY;
    return [
        START,
        `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
        `<meta name="referrer" content="${REFERRER_POLICY}">`,
        `<script>${FRAME_BREAKER}</script>`,
        END,
    ].join('\n');
}

// Where in the page the block goes: right after <meta charset> when that comes before any
// script, otherwise right after <head>. It must come BEFORE the scripts it is meant to govern.
function insertTagBlock(html, block) {
    const markerPattern = new RegExp(`[ \\t]*${escapeForRegex(START)}[\\s\\S]*?${escapeForRegex(END)}\\r?\\n?`);
    html = html.replace(markerPattern, '');

    const charset = /<meta\s+charset=[^>]*>/i.exec(html);
    const firstScript = html.search(/<script[\s>]/i);
    if (charset && (firstScript === -1 || charset.index < firstScript)) {
        const at = charset.index + charset[0].length;
        return html.slice(0, at) + '\n    ' + block.split('\n').join('\n    ') + html.slice(at);
    }
    const head = /<head[^>]*>/i.exec(html);
    if (!head) throw new Error('no <head> found');
    const at = head.index + head[0].length;
    return html.slice(0, at) + '\n    ' + block.split('\n').join('\n    ') + html.slice(at);
}

function escapeForRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function main() {
    const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
    let changed = 0;
    for (const file of findHtmlFiles(root)) {
        const relative = path.relative(root, file).split(path.sep).join('/');
        const original = fs.readFileSync(file, 'utf8');
        const usesWindowsLineEndings = original.includes('\r\n');
        const normalised = original.replace(/\r\n/g, '\n');

        let updated = insertTagBlock(normalised, buildTagBlock(relative));
        if (usesWindowsLineEndings) updated = updated.replace(/\n/g, '\r\n');

        if (updated !== original) {
            fs.writeFileSync(file, updated);
            changed++;
        }
    }
    console.log(`Security tags written. Pages changed: ${changed}`);
}

main();
