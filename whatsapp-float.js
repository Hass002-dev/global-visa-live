/*
 * On phones, the round WhatsApp button hides while a package card or a payment
 * button is on screen, so it never sits on top of a price or a "Choose" button.
 * Pages without packages are not affected.
 */
(function hideWhatsAppOverPackages() {
    var PHONE = window.matchMedia('(max-width: 767px)');
    var PACKAGE_PARTS = '.gvj-pay-gated, .hp-card, .ds-paid, .ds-linkcard';

    var style = document.createElement('style');
    style.textContent =
        '@media (max-width: 767px) { body.gvj-hide-float .whatsapp-float {' +
        ' opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; } }';
    document.head.appendChild(style);

    function isOnScreen(element) {
        var box = element.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) return false; /* hidden */
        return box.top < window.innerHeight && box.bottom > 0;
    }

    function update() {
        var hide = PHONE.matches && Array.prototype.some.call(document.querySelectorAll(PACKAGE_PARTS), isOnScreen);
        document.body.classList.toggle('gvj-hide-float', hide);
    }

    var waiting = false;
    function updateSoon() {
        if (waiting) return;
        waiting = true;
        window.requestAnimationFrame(function () { waiting = false; update(); });
    }

    window.addEventListener('scroll', updateSoon, { passive: true });
    window.addEventListener('resize', updateSoon);
    /* Some pages draw their packages later, for example the visa checker answer. */
    new MutationObserver(updateSoon).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
    updateSoon();
})();
