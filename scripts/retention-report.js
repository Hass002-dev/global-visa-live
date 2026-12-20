#!/usr/bin/env node
'use strict';

/**
 * retention-report.js
 *
 * READ-ONLY. This script never deletes or changes anything.
 * It lists the records in Firestore that are older than your retention limit,
 * so you can review them and delete them yourself (in the Firebase console).
 *
 * Usage:
 *   node scripts/retention-report.js              - records older than 12 months
 *   node scripts/retention-report.js --months=18  - use a different age limit
 *
 * Needs .env.local in the project root with:
 *   GVJ_PASSWORD=your-firebase-password
 *
 * What it checks (these match the promises in the privacy policy):
 *   enquiries, assessments, quiz_leads, automated_checks
 *       Website enquiries and quiz or calculator submissions that never became clients.
 *       Promise: delete after 12 months.
 *   clients
 *       Client files are kept for the engagement plus 6 years, and passport scans and
 *       bank statements are deleted 12 months after the case closes. The database does
 *       not hold a "case closed" date, so this script only lists the client files for
 *       you to review by hand. It does not judge them.
 */

const https = require('https');
const fs = require('fs');
const path = require('path');
const { getAppCheckPass, appCheckHeader } = require('./lib/app-check-pass');
const { requireToolsApiKey } = require('./lib/tools-key');

const PROJECT_ID = 'global-visa-journeys';
const API_KEY = requireToolsApiKey('retention-report'); // the tools' own key, from .env.local
const ADMIN_EMAIL = 'office@globalvisajourneys.com';

// Collections where every record has a date and the 12-month rule applies.
const ENQUIRY_COLLECTIONS = ['enquiries', 'assessments', 'quiz_leads', 'automated_checks'];
// Collection to list for manual review only.
const REVIEW_BY_HAND_COLLECTIONS = ['clients'];

// ---------- small helpers ----------

function readMonthsFromArguments() {
    const flag = process.argv.find((arg) => arg.startsWith('--months='));
    const months = flag ? Number(flag.split('=')[1]) : 12;
    if (!Number.isFinite(months) || months < 1) {
        console.error('Please give a whole number of months, for example --months=12');
        process.exit(1);
    }
    return months;
}

function readPasswordFromEnvFile() {
    const envPath = path.join(__dirname, '..', '.env.local');
    if (!fs.existsSync(envPath)) {
        console.error('Cannot find .env.local in the project root. It needs a line: GVJ_PASSWORD=your-password');
        process.exit(1);
    }
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
        const match = line.match(/^GVJ_PASSWORD\s*=\s*(.+)$/);
        if (match) return match[1].trim().replace(/^["']|["']$/g, '');
    }
    console.error('GVJ_PASSWORD is missing from .env.local');
    process.exit(1);
}

function sendRequest(options, body) {
    return new Promise((resolve, reject) => {
        const request = https.request(options, (response) => {
            let text = '';
            response.on('data', (chunk) => (text += chunk));
            response.on('end', () => {
                try { resolve({ status: response.statusCode, body: JSON.parse(text) }); }
                catch (error) { resolve({ status: response.statusCode, body: text }); }
            });
        });
        request.on('error', reject);
        if (body) request.write(body);
        request.end();
    });
}

async function signIn(password) {
    const body = JSON.stringify({ email: ADMIN_EMAIL, password, returnSecureToken: true });
    const result = await sendRequest({
        hostname: 'identitytoolkit.googleapis.com',
        path: `/v1/accounts:signInWithPassword?key=${API_KEY}`,
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            Referer: 'https://globalvisajourneys.com/',
        },
    }, body);
    if (!result.body.idToken) {
        console.error('Firebase sign-in failed:', (result.body.error && result.body.error.message) || 'unknown error');
        process.exit(1);
    }
    return result.body.idToken;
}

// Reads every record in a collection, page by page (reading only, no changes).
async function readWholeCollection(collectionName, idToken, pass) {
    const records = [];
    let pageToken = '';
    do {
        const query = `pageSize=300${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`;
        const result = await sendRequest({
            hostname: 'firestore.googleapis.com',
            path: `/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collectionName}?${query}`,
            method: 'GET',
            headers: { Authorization: `Bearer ${idToken}`, ...appCheckHeader(pass) },
        });
        if (result.status !== 200) {
            console.error(`Could not read "${collectionName}" (HTTP ${result.status}).`);
            return records;
        }
        (result.body.documents || []).forEach((doc) => records.push(doc));
        pageToken = result.body.nextPageToken || '';
    } while (pageToken);
    return records;
}

// Firestore stores the date either as a real timestamp or as text (an ISO date). Handle both.
function findRecordDate(doc) {
    const fields = doc.fields || {};
    const candidate = fields.timestamp || fields.createdAt || fields.submittedAt;
    const raw = candidate && (candidate.timestampValue || candidate.stringValue);
    const date = raw ? new Date(raw) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
}

// Shows "ab***@example.com" so the list is easy to recognise without printing full email addresses.
function hideMostOfEmail(doc) {
    const email = doc.fields && doc.fields.email && doc.fields.email.stringValue;
    if (!email || !email.includes('@')) return '(no email)';
    const [name, domain] = email.split('@');
    return name.slice(0, 2) + '***@' + domain;
}

function recordId(doc) {
    return doc.name.split('/').pop();
}

function formatDate(date) {
    return date ? date.toISOString().slice(0, 10) : 'no date';
}

// ---------- the report ----------

async function main() {
    const months = readMonthsFromArguments();
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - months);

    const idToken = await signIn(readPasswordFromEnvFile());
    const pass = await getAppCheckPass();

    console.log(`RETENTION REPORT (read-only, nothing is deleted)`);
    console.log(`Today: ${formatDate(new Date())}   Age limit: ${months} months   Older than: ${formatDate(cutoff)}\n`);

    for (const name of ENQUIRY_COLLECTIONS) {
        const records = await readWholeCollection(name, idToken, pass);
        const oldRecords = [];
        const undatedRecords = [];
        records.forEach((doc) => {
            const date = findRecordDate(doc);
            if (!date) undatedRecords.push(doc);
            else if (date < cutoff) oldRecords.push({ doc, date });
        });

        console.log(`== ${name}: ${records.length} records, ${oldRecords.length} older than ${months} months, ${undatedRecords.length} with no date`);
        oldRecords
            .sort((a, b) => a.date - b.date)
            .forEach(({ doc, date }) => console.log(`   ${formatDate(date)}  ${hideMostOfEmail(doc).padEnd(28)} id: ${recordId(doc)}`));
        undatedRecords.forEach((doc) => console.log(`   no date    ${hideMostOfEmail(doc).padEnd(28)} id: ${recordId(doc)}  (check by hand)`));
        console.log('');
    }

    for (const name of REVIEW_BY_HAND_COLLECTIONS) {
        const records = await readWholeCollection(name, idToken, pass);
        console.log(`== ${name}: ${records.length} client files (review by hand)`);
        console.log('   Keep each file for the engagement plus 6 years.');
        console.log('   Delete passport scans and bank statements 12 months after that client\'s case closed.');
        records.forEach((doc) => console.log(`   ${hideMostOfEmail(doc).padEnd(28)} id: ${recordId(doc)}`));
        console.log('');
    }

    console.log('To delete a record: open the Firebase console > Firestore > the collection > find the id > delete.');
    console.log('Then write the date and what you deleted in your clean-up log.');
}

main().catch((error) => {
    console.error('Something went wrong:', error.message);
    process.exit(1);
});
