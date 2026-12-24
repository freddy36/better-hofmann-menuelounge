# better Hofmann MenueLounge

An **unofficial** browser extension for [menuelounge.com](https://menuelounge.com), the
canteen ordering site. It reminds you to order lunch, lets you order with one click and
remembers which menus you liked.

> Not developed by, affiliated with or endorsed by the operators of MenueLounge /
> Hofmann Menü-Manufaktur GmbH. All product and company names belong to their owners.

The extension speaks **German and English**. It follows the language you use on
menuelounge.com (switch at the bottom of the page), and so do its popup and notifications.
Before your first visit they use the browser's language.

## What it does

- **Order reminder.** A background check looks at your order history and shows a system
  notification while nothing is ordered for today, with _Snooze_ and _Skip today_. If a
  reminder has gone unanswered, the one in the last 30 minutes before the deadline stays
  on screen until you choose (_Order now_ / _Skip today_). You pick the
  weekdays (Monday to Friday by default) and the time of day in the popup. If you are
  signed out, the notification asks you to sign in instead, because your orders cannot be
  read then.
- **One-click ordering.** _Order now_, next to every "Add to cart" button, puts the product
  into the cart, submits the cart and opens the order history as confirmation. No further prompt,
  but never a second order for the same day.
- **Personal ratings.** 👍 good / – neutral / 👎 not again on every product tile and
  every line of the order history. Menus you marked 👎 get a red frame in the listings.
  Ratings are your private notes; they never leave your browser.
- **"Available items"** shortcut in the header, and the order history shows **all**
  orders of the month instead of ten per page.
- **Stay signed in (optional).** After you agree in a dialog, your login is stored
  encrypted and used to sign you in automatically. Say no and everything else still
  works. Signing out on the site is respected; the popup deletes the stored login.

## Install

**From the Chrome Web Store:** _link to be added once published._

**From source (unpacked):**

1. Download or clone this repository.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and choose the [`extension/`](extension) folder.
4. Open menuelounge.com and sign in. Open the extension's popup to set your reminder time.

Works in Chrome 111+ and other Chromium browsers (Edge, Brave, …). Allow notifications for
the browser in your operating system, otherwise reminders cannot appear.

## Privacy in one paragraph

Everything stays on your device. The extension talks to menuelounge.com only, with your own
session, and sends nothing to its author or anyone else: no analytics, no remote code.
Details, including what is stored and how to delete it, are in [PRIVACY.md](PRIVACY.md).

## How it works

| Part            | File(s)                                   | Role                                                                                                                                         |
| --------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Service worker  | `background.js`, `background/reminder.js` | Every 10 minutes on the chosen weekdays: read the cart deadline and the order history with plain requests (no tab is opened), decide, notify |
|                 | `background/vault.js`                     | AES-GCM encryption of the optional login; the key is a non-extractable `CryptoKey` in the extension's IndexedDB                              |
| Content scripts | `content/*.js`, `content/content.css`     | Ratings, "Order now" buttons, header shortcut, sign-in help on menuelounge.com pages                                                         |
|                 | `content/page-main.js`                    | Runs in the page's own JS world to tell the site's order grid to show all rows                                                               |
| Popup           | `popup/`                                  | Reminder settings, manual check, stored-login status                                                                                         |
| Shared          | `shared.js`                               | Constants, storage keys, date helpers and the DOM-free parsing of the order history and cart pages                                           |

Things worth knowing:

- **Languages.** `chrome.i18n` only answers in the browser's language, so when the site's
  differs, the matching `_locales` table is loaded (page scripts get it from the service
  worker). Links, one-click orders and notification clicks stay in the site's language; the
  background checks always read the German pages, whose wording the parsing relies on.
- **"Ordered today?"** is answered from the order list the site embeds in its order-history
  page (pickup date of each order). The same function backs the reminder and the safety
  check before a one-click order. If the list cannot be read, the reminder falls back to
  "is today's date printed on the page", while a one-click order is refused rather than
  risked.
- **The deadline** is read from the cart page ("Bestellende"). The site only shows it
  while the cart has items; with an empty cart it answers with an error page, and the
  _Fallback-Bestellende_ from the popup is used instead.
- **Signed out**, neither page can be read. The reminder then asks for a sign-in until the
  _Fallback-Bestellende_, unless it has already seen today's order. A content script tells
  the service worker when you have signed in, so the notification does not linger.
- **One-click order** submits the cart by pressing the site's own order button in a hidden
  same-origin frame, so the site's own checks stay in force. It orders everything that is
  in the cart at that moment.
- **Permissions:** `alarms` (periodic check), `notifications` (reminders), `storage`
  (settings, ratings, encrypted login) and access to `https://menuelounge.com/*` only.

## Development

Requires Node.js 22+. There is no build step for the extension itself: `extension/` is
plain JavaScript that Chrome loads as it is.

```sh
npm install
npm run lint        # ESLint + Prettier
npm run check       # manifest, files, message keys, store limits
npm test            # unit tests (Node test runner, jsdom)
npm run test:e2e    # the real extension in Chrome against a mock of the site
npm run build       # dist/better-hofmann-menuelounge-extension-v<version>.zip for the store
npm run verify      # lint + check + unit tests + build
npm run store:status   # what the Chrome Web Store has published / in review (needs access)
```

The end-to-end tests need a Chrome that can load unpacked extensions from the command
line, i.e. _Chrome for Testing_ or Chromium:

```sh
npx @puppeteer/browsers install chrome@stable   # prints the path of the binary
CHROME_PATH=/path/printed/above npm run test:e2e
```

### Project layout

```
extension/        the extension (load this folder unpacked; this is what gets zipped)
test/unit/        unit tests: parsing, reminder logic, vault, content scripts in jsdom
test/e2e/         end-to-end tests and the mock site they run against
test/helpers/     test doubles (chrome API, IndexedDB, DOM) and the mock site's pages
scripts/          check-extension.mjs, build.mjs, publish-chrome-web-store.mjs,
                  sync-version.mjs, release-notes.mjs, make-images.py (icons, promo tile)
docs/             publishing guide and store listing material
.github/          CI, the release workflow and Dependabot settings
```

### What is and isn't verified

The tests run against a stand-in for the site (`test/helpers/site.js`). Its product tiles,
order history, order-details popup, header and login form are modelled on the live site's
markup (December 2026), and the new content scripts were also tried on the live pages.

Also checked on the live site: requests without a session to the cart and to the order
history are both answered with the login form, which is what makes the reminder ask for a
sign-in.

On the English site, the header, catalog and order history were looked at; ordering there
has only been tested against the mock.

Not exercised against the live site, because that would place real orders or needs a
password: placing an order (and with it the cart page, its "Bestellende" line and order
button) and the login flow. For those the mock encodes what the extension expects. If the
site changes its markup, expect to adjust `shared.js` (parsing) and the selectors at the
top of the `content/` modules.

The upload to the Chrome Web Store is tested against a stand-in for Google's API that
follows its reference documentation; the real API is only ever called by the release
workflow.

### Releasing

1. `npm version minor --no-git-tag-version` (or `patch`, `major`, `3.9.0`): raises the
   version in `package.json` and `extension/manifest.json`.
2. Describe the release in `CHANGELOG.md`, commit, and open a pull request.
3. Merge it. Every commit on `main` runs all checks and attaches the zip to a GitHub
   release: a new version becomes `vX.Y.Z` and is sent to the Chrome Web Store for review,
   any other commit becomes a pre-release `vX.Y.Z-build.N`.

The store step needs a one-time set-up, and the very first store submission is done by
hand. Both are described in [docs/PUBLISHING.md](docs/PUBLISHING.md).

## License

[MIT](LICENSE)
