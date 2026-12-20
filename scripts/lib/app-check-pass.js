/*
 * Gets a Firebase App Check "pass" for tools that have no browser.
 *
 * Visitors get their pass from Google's bot check. A tool like sync-blog is not a
 * browser, so it uses a debug token instead: a secret code made in the Firebase
 * console (App Check > Apps > GVJ-Website > Manage debug tokens) and kept in
 * .env.local as:  APP_CHECK_DEBUG_TOKEN=the-code
 *
 * The tool swaps the code for a short-lived pass, then sends the pass with every
 * database request. If there is no token, or Google refuses it, the tool carries on
 * without a pass. That works until Enforce is switched on in App Check, after which
 * the database refuses requests that have no pass.
 *
 * The debug token and the pass are never printed.
 */
'use strict';

const https = require('https');
const fs    = require('fs');
const path  = require('path');
const { readToolsApiKey } = require('./tools-key');

const PROJECT_ID = 'global-visa-journeys';
const APP_ID     = '1:381217766164:web:1cb70fbc26332f5a8d6001'; // public: it is also in the website's code
const SECONDS_TO_WAIT = 10;

function say(message) {
    console.error('[app-check] ' + message); // stderr, so a tool's normal output stays clean
}

function readDebugToken() {
    if (process.env.APP_CHECK_DEBUG_TOKEN) return process.env.APP_CHECK_DEBUG_TOKEN.trim();

    const envPath = path.join(__dirname, '..', '..', '.env.local');
    if (!fs.existsSync(envPath)) return '';
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const found = line.match(/^APP_CHECK_DEBUG_TOKEN\s*=\s*(.+)$/);
        if (found) return found[1].trim().replace(/^["']|["']$/g, '');
    }
    return '';
}

// Hands the debug token to Google and returns what Google answers.
function swapForPass(debugToken, apiKey) {
    const body = JSON.stringify({ debugToken });
    return new Promise((resolve, reject) => {
        const request = https.request({
            hostname: 'firebaseappcheck.googleapis.com',
            path:     `/v1/projects/${PROJECT_ID}/apps/${APP_ID}:exchangeDebugToken?key=${apiKey}`,
            method:   'POST',
            headers:  { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
        }, (response) => {
            let text = '';
            response.on('data', (chunk) => { text += chunk; });
            response.on('end', () => {
                let reply = {};
                try { reply = JSON.parse(text); } catch (e) { /* not JSON: treated as a refusal below */ }
                resolve({ status: response.statusCode, reply });
            });
        });
        request.setTimeout(SECONDS_TO_WAIT * 1000, () => request.destroy(new Error('no answer from Google')));
        request.on('error', reject);
        request.end(body);
    });
}

// Returns a pass, or '' if there is none (the tool then carries on without one).
async function getAppCheckPass() {
    const debugToken = readDebugToken();
    if (!debugToken) {
        say('No APP_CHECK_DEBUG_TOKEN in .env.local, carrying on without a pass.');
        return '';
    }
    const apiKey = readToolsApiKey();
    if (!apiKey) {
        say('No GVJ_TOOLS_API_KEY in .env.local, carrying on without a pass.');
        return '';
    }
    try {
        const { status, reply } = await swapForPass(debugToken, apiKey);
        if (status === 200 && reply.token) return reply.token;
        say(`Google refused the debug token (HTTP ${status}), carrying on without a pass.`);
    } catch (error) {
        say(`Could not reach Google to get a pass (${error.message}), carrying on without one.`);
    }
    return '';
}

// The extra header to add to a database request. Empty if there is no pass.
function appCheckHeader(pass) {
    return pass ? { 'X-Firebase-AppCheck': pass } : {};
}

module.exports = { getAppCheckPass, appCheckHeader };
