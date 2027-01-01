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
  into the cart, selects today's pickup time, submits the cart and opens the order history as
  confirmation. If there is something in the cart already, it first lists all of it and lets you
  choose: order everything, or only one product and have the others removed from the cart. It
  never orders twice for the same day or for any other day than today.
- **Personal ratings.** 👍 good / – neutral / 👎 not again on every product tile and
  every line of the order history. Menus you marked 👎 get a red frame in the listings.
  Ratings are your private notes.
- **The same in all your browsers.** Ratings and reminder settings are synced through your
  browser account (Google in Chrome, Microsoft in Edge, Mozilla in Firefox) if sync for
  extensions is on there. The stored login never is. A switch in the popup turns it off.
- **Export and import** of ratings and settings as a file: as a backup, or to take them to a
  browser of another brand.
- **"Available items"** shortcut in the header, and the order history shows **all**
  orders of the month instead of ten per page.
- **Stay signed in (optional).** After you agree in a dialog, your login is stored
  encrypted and used to sign you in automatically. Say no and everything else still
  works. Signing out on the site is respected; the popup deletes the stored login.

## Install

**From the Chrome Web Store:**
[better Hofmann MenueLounge](https://chromewebstore.google.com/detail/better-hofmann-menueloung/mpipmnkegcflcloghegikkalpeobnbpl)

**From source (unpacked):**

1. Download or clone this repository.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and choose the [`extension/`](extension) folder.
4. Open menuelounge.com and sign in. Open the extension's popup to set your reminder time.

To update such a copy, replace the files in that folder and press the extension's reload
button on `chrome://extensions`.

An unpacked copy has the same ID as the version from the store (`key` in `manifest.json`), so
they sync with each other. A browser can only have one of the two: the copy takes the place of
the store version and goes on with its data. To go back, export your data, remove the copy,
install the extension from the store and import the file.

**In Firefox:** it only installs what Mozilla has signed, and the extension is not on
addons.mozilla.org yet. To try it, download `better-hofmann-menuelounge-firefox-v….zip` from the
newest [release or pre-release](https://github.com/freddy36/better-hofmann-menuelounge/releases),
open `about:debugging`, click **This Firefox** and **Load Temporary Add-on** and choose the zip. It
stays until Firefox is restarted.

Works in Chrome 111+ and other Chromium browsers (Edge, Brave, …) and in Firefox 142+. Allow
notifications for the browser in your operating system, otherwise reminders cannot appear.

## Privacy in one paragraph

The extension talks to menuelounge.com only, with your own session, and sends nothing to its
author: no server, no analytics, no remote code. Your data stays in your browser, except that
the browser syncs ratings and reminder settings through your own browser account unless you
switch that off. Details, including what is stored and how to delete it, are in
[PRIVACY.md](PRIVACY.md).

## How it works

| Part            | File(s)                                   | Role                                                                                                                                         |
| --------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Service worker  | `background.js`, `background/reminder.js` | Every 10 minutes on the chosen weekdays: read the cart deadline and the order history with plain requests (no tab is opened), decide, notify |
|                 | `background/vault.js`                     | AES-GCM encryption of the optional login; the key is a non-extractable `CryptoKey` in the extension's IndexedDB                              |
|                 | `background/sync.js`                      | Keeps `chrome.storage.local` and `chrome.storage.sync` in step                                                                               |
|                 | `background/migrate.js`                   | Converts data of versions before 3.10.0; to be removed after February 1, 2027                                                                |
| Content scripts | `content/*.js`, `content/content.css`     | Ratings, "Order now" buttons, header shortcut, sign-in help on menuelounge.com pages                                                         |
|                 | `content/page-main.js`                    | Runs in the page's own JS world to tell the site's order grid to show all rows                                                               |
| Popup           | `popup/`                                  | Reminder settings, manual check, sync, stored-login status                                                                                   |
| Backup page     | `backup/`                                 | Export and import as a file                                                                                                                  |
| Shared          | `shared.js`                               | Constants, storage keys, date helpers and the DOM-free parsing of the order history and cart pages                                           |
|                 | `data.js`                                 | Ratings and settings: valid values, times of changes, and how to merge them                                                                  |
|                 | `page.js`, `page.css`                     | What the popup and the backup page have in common                                                                                            |

Things worth knowing:

- **One source for all browsers.** `extension/` is the extension for Chrome. The package for
  Firefox has the same files and another manifest (`scripts/lib/firefox-manifest.mjs`). What has
  to work differently there asks for `BHML.isFirefox()`: notifications cannot have buttons or stay
  on screen in Firefox, so _Snooze_ and _Skip today_ are in the popup, and the cart page needs
  another way to select a pickup time.
- **Languages.** `chrome.i18n` only answers in the browser's language, so when the site's
  differs, the matching `_locales` table is loaded. The site's language is taken from the
  page's `<html lang="de_DE">`. Links, one-click orders and notification clicks stay in the
  site's language; the background checks always read the German pages, whose wording the
  parsing relies on.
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
- **One-click order** works the site's own controls in a hidden same-origin frame: it
  selects today's pickup time and presses the order button once the site has unlocked it, so
  the site's own checks stay in force. The site always orders the whole cart, so the content
  is compared with what the user has agreed to right before that. To order only one product,
  the others are removed with the request the site's own remove buttons send, one at a time;
  the cart is read again after each, and if anything else has changed, nothing is ordered.
- **Ratings belong to product IDs.** Product tiles carry the ID, the order history only names
  the dish. Until its ID is known (from a tile seen before, else from the order's details), a
  dish cannot be rated there. Names are stored in one place only, the table that leads to the
  ID. It has a part for each language, because the German and English names differ.
- **Sync** uses `chrome.storage.sync`, which the browser carries from device to device. It works
  where the browser syncs extensions: Chrome with a Google account, Edge with a Microsoft
  account, Firefox with a Mozilla account. Others, such as plain Chromium, keep the data on the
  device, and nothing ever gets from one brand of browser to another; that is what the file is
  for. Every rating and every setting has the time of its last change, and where two browsers
  disagree, the later change counts, one by one. Each browser keeps a complete copy, so nothing is lost when one of them
  was offline, or when the extension is uninstalled in one (Chrome then deletes the synced
  data, and the others put them back). [docs/sync-example.json](docs/sync-example.json) shows
  all that gets synced.
- **Updates of an unpacked copy.** If its files are replaced and Chrome is only restarted,
  Chrome goes on running the old service worker from its cache. `background.js` notices that
  its version differs from the manifest's and reloads the extension.
- **Permissions:** `alarms` (periodic check), `notifications` (reminders), `storage`
  (settings, ratings, encrypted login, sync) and access to `https://menuelounge.com/*` only.

## Development

Requires Node.js 22+. There is no build step for the extension itself: `extension/` is
plain JavaScript that Chrome loads as it is.

```sh
npm install
npm run lint        # ESLint + Prettier
npm run check       # manifest, files, message keys, store limits
npm test            # unit tests (Node test runner, jsdom)
npm run test:e2e    # the real extension in Chrome or Firefox against a mock of the site
npm run build       # dist/better-hofmann-menuelounge-{extension,firefox}-v<version>.zip
npm run verify      # lint + check + unit tests + build
npm run store:status   # what the Chrome Web Store has published / in review (needs access)
```

The end-to-end tests need a Chrome that can load unpacked extensions from the command
line, i.e. _Chrome for Testing_ or Chromium:

```sh
npx @puppeteer/browsers install chrome@stable   # prints the path of the binary
CHROME_PATH=/path/printed/above npm run test:e2e
```

They run in Firefox when they are given its package:

```sh
npx @puppeteer/browsers install firefox@stable
unzip dist/better-hofmann-menuelounge-firefox-v*.zip -d /tmp/for-firefox
FIREFOX_PATH=/path/printed/above BHML_EXTENSION_DIR=/tmp/for-firefox npm run test:e2e
```

### Project layout

```
extension/        the extension (load this folder unpacked; this is what gets zipped)
test/unit/        unit tests: parsing, reminder logic, vault, content scripts in jsdom
test/e2e/         end-to-end tests and the mock site they run against
test/helpers/     test doubles (chrome API, IndexedDB, DOM) and the mock site's pages
scripts/          check-extension.mjs, build.mjs, publish-chrome-web-store.mjs,
                  publish-firefox-add-ons.mjs, sync-version.mjs, release-notes.mjs,
                  make-images.py (icons, promo tile) and lib/, e.g. the manifest for Firefox
docs/             publishing guide, store listing material, example of the synced data
.github/          CI, the release workflow and Dependabot settings
```

### What is and isn't verified

The tests run against a stand-in for the site (`test/helpers/site.js`). Its product tiles,
order history, order-details popup, header, login form and cart are modelled on the live
site's markup (December 2026), and the content scripts were also tried on the live pages.

The cart is where the site's own scripts matter: they keep the order button locked until a
pickup time is selected, and selecting one reloads the page. `test/e2e/cart-scripts.js`
imitates what they were seen doing on the live site on 2026-12-28.

Also checked on the live site: requests without a session to the cart and to the order
history are both answered with the login form, which is what makes the reminder ask for a
sign-in.

Not exercised by these tests against the live site, because that would place real orders or
needs a password: removing products from the cart, selecting a pickup time, pressing the
order button, and the login flow.
For what the site answers there, the mock encodes what the extension expects. If the site
changes its markup, expect to adjust `shared.js` (parsing) and the selectors at the top of
the `content/` modules.

The sync is tested with two browsers and Chrome's own sync engine, which writes to a file
instead of a Google account there. In Firefox, the tests only see that the data gets into the
browser's sync storage. Version 3.10.0 was also tried by hand in Chrome, Brave and Firefox, but not
in Edge.

The uploads to the Chrome Web Store and addons.mozilla.org are tested against stand-ins for
their APIs that follow the reference documentation; the real APIs are only ever called by the
release workflow.

### Releasing

1. `npm version minor --no-git-tag-version` (or `patch`, `major`, `4.0.0`): raises the
   version in `package.json` and in the extension.
2. Describe the release in `CHANGELOG.md`, commit, and open a pull request.
3. Merge it. Every commit on `main` runs all checks and attaches both packages to a GitHub
   release: a new version becomes `vX.Y.Z` and is sent to the Chrome Web Store and
   addons.mozilla.org for review, any other commit becomes a pre-release `vX.Y.Z-build.N`.
   Google refuses a manifest with a `key`, so the upload there leaves it out.

Both stores need a one-time set-up, and the very first submission to each is done by hand.
This is described in [docs/PUBLISHING.md](docs/PUBLISHING.md).

## License

[MIT](LICENSE)
