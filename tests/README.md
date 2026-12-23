# Testing the website safely

**One command runs every test, on practice servers, with made-up people and made-up files only:**

```
npm run test:practice
```

It takes about four minutes. The last line should say `ALL GOOD`.

## Why this is safe

- The browser tests run on **emulators**: a pretend database, pretend sign-in and pretend file storage
  that live only on this computer. They start empty and are thrown away when the test ends.
- Every test that uses them starts with a **safety guard** (`helpers/practice-only.js`). It stops the
  test unless the project name starts with `demo-` and the practice servers are running. If you run
  a test file by hand, outside `npm run test:practice`, it refuses and touches nothing.
- The browser tests use **copies** of `portal.html` and `admin.html` made by
  `helpers/practice-pages.mjs`. In the copy the live project settings are swapped for made-up ones
  and the page is pointed at the practice servers. The only change to the page's protection rule
  (its Content Security Policy) is adding the three practice server addresses. The real files are
  only read.
- The real `firestore.rules` and `storage.rules` are copied into `tests/practice/` before every run, so
  the tests always check the rules that are in the project today. Those copies are ignored by git.
- The people in the tests are made up: `amara@example.test`, and so on. The only real-looking address
  is `office@globalvisajourneys.com`, created inside the practice sign-in, which holds no real account.

## What each test checks

| Test | In plain English |
|---|---|
| `static/security-tags-test.js` | Every page carries the protection tags (C5), and they come before any script. |
| `static/portal-admin-static-test.js` | The portal runs no chat or tracking, and both sign-in pages have the "keep me signed in" box, off by default. |
| `static/newsletter-pages-test.js` | Every newsletter box on every page tells people to check their inbox and confirm (double opt-in), never says "subscribed", and only shows that message when the Worker really answered yes. |
| `worker/newsletter-test.mjs` | The newsletter Worker (`workers/newsletter/`): only our own website may use it, bad emails are turned away, people are added as "pending" so Mailchimp sends a confirm email (double opt-in), visitors never see Mailchimp's own error text or the key, and a visitor sending too many requests is slowed down. Mailchimp is a pretend one inside the test, and the test refuses to reach any real address. |
| `browser/signin-memory-test.mjs` | The "keep me signed in" box works in a real browser: unticked, closing the browser signs you out; ticked, it does not; signing out really signs out. |
| `browser/uploads-test.mjs` | Clients can upload documents, the admin can download them, and the file rules hold. |

## What you need installed

Java (Eclipse Adoptium JDK 21), the Firebase tools (`npm install -g firebase-tools`) and Google
Chrome. If Chrome is somewhere unusual, set `CHROME_PATH`.

## If a test fails

The runner prints the failing line under the test name. A test that cannot finish counts as a
failure, never as a pass. Do not push while any test is failing.

## One thing to remember

Adding a new protection rule to a page can block the practice servers. If a browser test suddenly
times out waiting for the dashboard, check that the rule in the practice copy still allows the three
practice server addresses (see `practice-pages.mjs`).
