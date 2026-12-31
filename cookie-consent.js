/*!
 * GVJ Cookie Consent — UK PECR compliant
 * Blocks GA4 and Tawk.to until the visitor actively consents.
 * Stores choice in localStorage ('gvj_cookie_consent': 'all' | 'necessary').
 */
(function () {
    'use strict';

    var STORAGE_KEY = 'gvj_cookie_consent';
    var GA_ID       = 'G-Q1EZM399KT';
    var TAWK_SRC    = 'https://embed.tawk.to/69ab4b7560e0031c3443b1b0/1jj2htghu';

    /* ── GA4 stub — defined immediately (synchronously) so inline gtag()
       event handlers in onclick attributes never throw, regardless of whether
       the visitor has consented.  When GA4 actually loads later it will
       replay all queued dataLayer commands. ──────────────────────────────── */
    window.dataLayer = window.dataLayer || [];
    if (!window.gtag) {
        window.gtag = function () { window.dataLayer.push(arguments); };
    }

    /* ── Script loaders ─────────────────────────────────────────────────── */
    function loadGA() {
        window.gtag('js', new Date());
        window.gtag('config', GA_ID);
        var s = document.createElement('script');
        s.async = true;
        s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID;
        document.head.appendChild(s);
    }

    /* Phones get the WhatsApp button only. The live chat bubble is for computers,
       so it is not loaded on screens narrower than 768px (the site's phone layout). */
    function isPhoneScreen() {
        return !!(window.matchMedia && window.matchMedia('(max-width: 767px)').matches);
    }

    function loadTawk() {
        if (window._gvjTawkLoaded) return;
        if (isPhoneScreen()) return;
        window._gvjTawkLoaded = true;
        window.Tawk_API = window.Tawk_API || {};
        window.Tawk_LoadStart = new Date();
        var s1 = document.createElement('script');
        var s0 = document.getElementsByTagName('script')[0];
        s1.async = true;
        s1.src = TAWK_SRC;
        s1.charset = 'UTF-8';
        s1.setAttribute('crossorigin', '*');
        s0.parentNode.insertBefore(s1, s0);
    }

    /* ── Consent actions ────────────────────────────────────────────────── */
    function acceptAll() {
        try { localStorage.setItem(STORAGE_KEY, 'all'); } catch (e) {}
        hideBanner();
        loadGA();
        loadTawk();
    }

    function necessaryOnly() {
        try { localStorage.setItem(STORAGE_KEY, 'necessary'); } catch (e) {}
        hideBanner();
    }

    function showBanner() {
        var el = document.getElementById('gvj-cookie-banner');
        if (el) el.style.display = '';
        document.body.classList.add('gvj-cookie-open');
    }

    function hideBanner() {
        var el = document.getElementById('gvj-cookie-banner');
        if (el) el.style.display = 'none';
        document.body.classList.remove('gvj-cookie-open');
    }

    /* ── Resolve privacy policy href (handles /blog/ subdirectory) ──────── */
    function privacyHref() {
        return (window.location.pathname.indexOf('/blog/') !== -1)
            ? '../privacy-policy.html'
            : 'privacy-policy.html';
    }

    /* ── Banner CSS ─────────────────────────────────────────────────────── */
    /* A slim bar along the bottom edge (approved design, Dec 2026). It never covers the
       headline or the main button, and the page gets matching space at the bottom so
       nothing is hidden behind it. z-index 10000 keeps it above the mobile bottom nav
       (z-index 9998) so the buttons can always be reached. The two choices look the
       same on purpose: saying no is as easy as saying yes. */
    var BANNER_CSS = [
        '#gvj-cookie-banner{',
            'position:fixed;bottom:0;left:0;right:0;z-index:10000;',
            'background:#131920;border-top:1px solid #2b3643;',
            'font-family:"DM Sans",sans-serif;',
        '}',
        '#gvj-cookie-card{',
            'max-width:1100px;margin:0 auto;padding:10px 20px;',
            'display:flex;align-items:center;justify-content:space-between;gap:12px;',
        '}',
        '#gvj-cookie-card p{margin:0;font-size:14px;line-height:1.4;color:#eef2f7;}',
        '#gvj-cookie-card p a{color:#e8c97a;text-decoration:underline;text-underline-offset:2px;}',
        '#gvj-cookie-card p a:hover{color:#f3dc9c;}',
        '.gvj-cc-btns{display:flex;gap:8px;flex-shrink:0;}',
        '#gvj-accept-all,#gvj-necessary-only{',
            'min-height:44px;padding:0 14px;border-radius:8px;border:1px solid #5a6878;',
            'background:transparent;color:#eef2f7;font:600 14px "DM Sans",sans-serif;',
            'cursor:pointer;white-space:nowrap;',
            'transition:background-color .2s,color .2s,border-color .2s,transform .2s;',
        '}',
        '@media (hover:hover){#gvj-accept-all:hover,#gvj-necessary-only:hover{background:#c9a84c;border-color:#c9a84c;color:#080c10;transform:translateY(-2px);}}',
        '#gvj-accept-all:active,#gvj-necessary-only:active{background:#c9a84c;color:#080c10;transform:scale(.98);}',
        '#gvj-accept-all:focus-visible,#gvj-necessary-only:focus-visible,#gvj-cookie-card a:focus-visible{outline:3px solid #ffffff;outline-offset:2px;}',
        '@media (prefers-reduced-motion:reduce){#gvj-accept-all,#gvj-necessary-only{transition:none;transform:none !important;}}',
        /* Very small phones: slightly smaller text so the bar stays on one line. */
        '@media (max-width:359px){#gvj-cookie-card{padding:8px 12px;gap:8px;}#gvj-cookie-card p,#gvj-accept-all,#gvj-necessary-only{font-size:13px;}#gvj-accept-all,#gvj-necessary-only{padding:0 10px;}}',
        'body.gvj-cookie-open{padding-bottom:66px;}',
    ].join('');

    /* ── Inject banner into DOM ─────────────────────────────────────────── */
    function injectBanner() {
        if (document.getElementById('gvj-cookie-banner')) return;

        var style = document.createElement('style');
        style.textContent = BANNER_CSS;
        document.head.appendChild(style);

        var banner = document.createElement('div');
        banner.id = 'gvj-cookie-banner';
        banner.setAttribute('role', 'region');
        banner.setAttribute('aria-label', 'Cookie consent');
        banner.innerHTML =
            '<div id="gvj-cookie-card">' +
                '<p>We use cookies for analytics and chat. <a href="' + privacyHref() + '" aria-label="More about cookies, in our Privacy Policy">More</a></p>' +
                '<div class="gvj-cc-btns">' +
                    '<button id="gvj-necessary-only" type="button">No thanks</button>' +
                    '<button id="gvj-accept-all" type="button">Accept</button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(banner);
        document.body.classList.add('gvj-cookie-open');

        document.getElementById('gvj-accept-all').addEventListener('click', acceptAll);
        document.getElementById('gvj-necessary-only').addEventListener('click', necessaryOnly);
    }

    /* ── Wire "Cookie Settings" footer links ────────────────────────────── */
    function wireSettingsLinks() {
        document.querySelectorAll('.gvj-cookie-settings').forEach(function (el) {
            el.addEventListener('click', function (e) {
                e.preventDefault();
                try { localStorage.removeItem(STORAGE_KEY); } catch (e2) {}
                injectBanner();
                showBanner();
            });
        });
    }

    /* ── Init ───────────────────────────────────────────────────────────── */
    function init() {
        var pref;
        try { pref = localStorage.getItem(STORAGE_KEY); } catch (e) { pref = null; }
        if (pref === 'all') {
            loadGA();
            loadTawk();
        } else if (pref !== 'necessary') {
            injectBanner();
        }
        wireSettingsLinks();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

/* ── VISA CENTRE CHECKER ANNOUNCEMENT ──
   A small card near the top of the page that points visitors to the checker.
   It shows once per visit, stays for a few seconds, then goes away by itself. */
(function () {
    var SHOW_AFTER_MS = 1200;
    var STAY_FOR_MS   = 8000;
    var SEEN_KEY      = 'gvj_checker_popup_seen';

    if (location.pathname.indexOf('routing-checker') !== -1) return; // already there

    // Some browsers block storage. Then the card may simply show again.
    function alreadySeen() {
        try { return sessionStorage.getItem(SEEN_KEY) === 'yes'; } catch (e) { return false; }
    }
    function rememberSeen() {
        try { sessionStorage.setItem(SEEN_KEY, 'yes'); } catch (e) {}
    }

    function showCard() {
        var style = document.createElement('style');
        style.textContent =
            '#gvj-checker-popup{position:fixed;z-index:9000;top:88px;right:16px;width:min(320px,calc(100vw - 32px));box-sizing:border-box;' +
            'background:#131920;border:1px solid #c9a84c;border-radius:14px;padding:14px 40px 14px 16px;box-shadow:0 12px 32px rgba(0,0,0,.45);' +
            "font-family:'DM Sans',sans-serif;line-height:1.45;opacity:0;transform:translateY(-8px);transition:opacity .5s,transform .5s}" +
            '#gvj-checker-popup.is-showing{opacity:1;transform:none}' +
            '#gvj-checker-popup strong{display:block;color:#e8c97a;font-size:14px}' +
            '#gvj-checker-popup span{display:block;color:#eef2f7;font-size:13px;margin:4px 0 8px}' +
            '#gvj-checker-popup a{color:#e8c97a;font-size:13px;font-weight:700;text-decoration:underline}' +
            '#gvj-checker-popup button{position:absolute;top:6px;right:8px;background:none;border:0;color:#adb8c4;font-size:22px;cursor:pointer;padding:2px 6px}';

        var card = document.createElement('div');
        card.id = 'gvj-checker-popup';
        card.setAttribute('role', 'status');
        card.innerHTML =
            '<strong>New: where do you apply?</strong>' +
            '<span>Find your Schengen visa centre with our free checker.</span>' +
            '<a href="/routing-checker.html">Find my visa centre</a>' +
            '<button type="button" aria-label="Close">&times;</button>';

        function close() {
            card.classList.remove('is-showing');
            setTimeout(function () { card.remove(); }, 500);
        }
        card.querySelector('button').addEventListener('click', close);

        document.head.appendChild(style);
        document.body.appendChild(card);
        rememberSeen();
        setTimeout(function () { card.classList.add('is-showing'); }, 50);
        setTimeout(close, STAY_FOR_MS);
    }

    function start() {
        if (!alreadySeen()) setTimeout(showCard, SHOW_AFTER_MS);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
