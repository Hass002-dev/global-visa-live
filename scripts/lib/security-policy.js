// The browser-protection rules for the GVJ website (job C5).
//
// GitHub Pages cannot send security headers, so we put the same rules inside every
// page as <meta> tags (scripts/apply-security-tags.js does that).
//
// A "Content Security Policy" is a list of rules saying where a page may load things from.
// If an attacker ever manages to inject a script tag that points at their own server,
// or tries to send data to their own address, the browser refuses.
//
// TWO policies:
//   PUBLIC  - marketing pages, blog, calculators, referral pages (chat + analytics allowed)
//   PRIVATE - portal.html and admin.html, where passports and client files are handled.
//             No chat, no analytics, no bot-check widget: nothing from those places may run.
//
// When you add a new outside service to a page, add its address here, then run
//   node scripts/apply-security-tags.js
// and the change reaches every page.

// Addresses the Firebase code talks to (sign-in, database, files, bot check).
const FIREBASE = [
    'https://firestore.googleapis.com',
    'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com',
    'https://firebaseappcheck.googleapis.com',
    'https://content-firebaseappcheck.googleapis.com',   // swaps the reCAPTCHA result for an App Check pass
    'https://firebasestorage.googleapis.com',
    'https://www.google.com',                    // reCAPTCHA (the App Check bot check)
    'https://recaptchaenterprise.googleapis.com',
];

// Our own tools that pages send data to.
const OUR_SERVICES = [
    'https://gvj-mailchimp.office-c5d.workers.dev',          // newsletter sign-up
    'https://script.google.com',                             // Google Sheets forms
    'https://script.googleusercontent.com',                  // where Google Apps Script answers from
    'https://us-central1-gvj-case-tracker.cloudfunctions.net',
    'https://lookupreferral-prnjtzi5da-uc.a.run.app',
    'https://generatereferralcode-prnjtzi5da-uc.a.run.app',
];

// Analytics (Google Analytics 4). Only runs after the visitor accepts cookies.
const ANALYTICS = [
    'https://www.googletagmanager.com',
    'https://www.google-analytics.com',
    'https://*.google-analytics.com',
    'https://*.analytics.google.com',
    'https://*.doubleclick.net',                 // Google's ad-conversion measurement (paid-ad landing page)
];

// Live chat (Tawk.to). Only runs after the visitor accepts cookies.
const CHAT = ['https://embed.tawk.to', 'https://*.tawk.to'];
const CHAT_SOCKETS = ['wss://*.tawk.to'];

// Bot check widget used on the calculator and flight pages.
const BOT_CHECK = ['https://challenges.cloudflare.com'];

const PAGE_STYLE_HOSTS = ['https://fonts.googleapis.com', 'https://cdnjs.cloudflare.com'];
const FONT_HOSTS = ['https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com'];

// Turn { 'script-src': [...] } into the single line the browser reads.
function toPolicyText(rules) {
    return Object.entries(rules)
        .map(([name, values]) => (values.length ? `${name} ${values.join(' ')}` : name))
        .join('; ');
}

const PUBLIC_POLICY = toPolicyText({
    'default-src': ["'self'"],
    // 'unsafe-inline' is needed because every page keeps its own inline <script>.
    'script-src': ["'self'", "'unsafe-inline'", 'https://www.gstatic.com', 'https://www.google.com', ...ANALYTICS, ...CHAT, ...BOT_CHECK],
    'style-src': ["'self'", "'unsafe-inline'", ...PAGE_STYLE_HOSTS, ...CHAT],
    'font-src': ["'self'", 'data:', ...FONT_HOSTS, ...CHAT],
    // Pictures may come from any https address (blog hero images are chosen in the admin page).
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'media-src': ["'self'", ...CHAT],
    'connect-src': ["'self'", ...FIREBASE, ...OUR_SERVICES, ...ANALYTICS, ...CHAT, ...CHAT_SOCKETS, ...BOT_CHECK],
    'frame-src': ['https://www.google.com', ...CHAT, ...BOT_CHECK],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
});

const PRIVATE_POLICY = toPolicyText({
    'default-src': ["'self'"],
    // admin.html also needs the two libraries it loads from jsdelivr and cdnjs.
    'script-src': ["'self'", "'unsafe-inline'", 'https://www.gstatic.com', 'https://www.google.com', 'https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com'],
    'style-src': ["'self'", "'unsafe-inline'", ...PAGE_STYLE_HOSTS],
    'font-src': ["'self'", 'data:', ...FONT_HOSTS],
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'connect-src': ["'self'", ...FIREBASE, 'https://gvj-mailchimp.office-c5d.workers.dev'],
    'frame-src': ['https://www.google.com'],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
});

// Pages that handle passports and client files get the strict policy.
const PRIVATE_PAGES = ['portal.html', 'admin.html'];

// Tells the browser to send only our web address (not the full page address) to other sites.
const REFERRER_POLICY = 'strict-origin-when-cross-origin';

// The "no framing" rule normally travels as a header, which GitHub Pages cannot send.
// This small script is the next best thing: if another website has put our page inside
// its own frame (a fake copy), it breaks out of the frame, or hides the page if it cannot.
const FRAME_BREAKER = `if (window.top !== window.self) { try { window.top.location = window.self.location.href; } catch (e) { document.documentElement.style.display = 'none'; } }`;

module.exports = { PUBLIC_POLICY, PRIVATE_POLICY, PRIVATE_PAGES, REFERRER_POLICY, FRAME_BREAKER };
