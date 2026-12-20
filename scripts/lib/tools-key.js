/*
 * The Google API key that our own tools use (sync-blog, create-post, retention-report).
 *
 * The website has its own key, which is printed in the page code for anyone to see and
 * will soon only work from our website. These tools are not a website, so they have a
 * separate key. It is limited to two Google services (sign-in and App Check) and is
 * kept only in .env.local, never in the repo:
 *
 *     GVJ_TOOLS_API_KEY=the-key
 *
 * The key is never printed.
 */
'use strict';

const fs   = require('fs');
const path = require('path');

// Returns the tools key, or '' if there is none.
function readToolsApiKey() {
    if (process.env.GVJ_TOOLS_API_KEY) return process.env.GVJ_TOOLS_API_KEY.trim();

    const envPath = path.join(__dirname, '..', '..', '.env.local');
    if (!fs.existsSync(envPath)) return '';
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const found = line.match(/^GVJ_TOOLS_API_KEY\s*=\s*(.+)$/);
        if (found) return found[1].trim().replace(/^["']|["']$/g, '');
    }
    return '';
}

// For a tool that cannot work without the key: returns it, or stops with a clear message.
// There is deliberately no fallback to the website key: a fallback would work today and
// then break, with no warning, on the day the website key is limited to our website.
function requireToolsApiKey(toolName) {
    const key = readToolsApiKey();
    if (!key) {
        console.error(`[${toolName}] ERROR: GVJ_TOOLS_API_KEY not found in .env.local.\n` +
                      'Add a line to .env.local in the project root:\n  GVJ_TOOLS_API_KEY=the-tools-key');
        process.exit(1);
    }
    return key;
}

module.exports = { readToolsApiKey, requireToolsApiKey };
