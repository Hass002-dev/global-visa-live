/*
 * Is this a safe blog address (slug)?
 *
 * A slug becomes a file name, blog/{slug}.html, so it may only contain lower-case letters,
 * numbers and single hyphens between them, for example  visa-fees-2026.
 * Anything else (../../index, a/b, spaces, empty) could write a file in the wrong place.
 *
 * The same rule is in the Cloudflare blog bot and in admin.html: keep all three in step.
 */
'use strict';

const MAX_LENGTH = 120;
const SAFE_SLUG  = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isSafeSlug(slug) {
    return typeof slug === 'string' && slug.length <= MAX_LENGTH && SAFE_SLUG.test(slug);
}

module.exports = { isSafeSlug };
