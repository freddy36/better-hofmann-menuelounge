# Changelog

All notable changes to this project are documented here. Versions follow
[Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- **A package for Firefox** (142 or newer), built from the same source. _Snooze_ and _Skip today_
  are in the popup there, because notifications cannot have buttons in Firefox. Nothing changes
  in Chrome.

### Internal

- New versions are also submitted to addons.mozilla.org, at the same time as to the Chrome Web
  Store, once access is set up. See `docs/PUBLISHING.md`, section 4.2.

## 3.10.0 – 2027-01-01

### Added

- **The same ratings and reminder settings in all your browsers.** They are synced through your
  browser account (Google in Chrome, Microsoft in Edge) if sync for extensions is on there. If
  two browsers disagree, the later change counts, separately for every rating and setting. The
  stored login is never synced. It is on by default; a switch in the popup turns it off.
- **Export and import** of ratings and settings as a file, from the popup: as a backup, or to
  take them to a browser of another brand.
- A copy installed by hand has the same ID as the version from the store, so they sync with each
  other. In a browser that has both, the copy takes the place of the store version and goes on
  with its data.

### Changed

- In the order history, a dish can be rated as soon as its product ID is known, normally after a
  moment. Until now, such ratings could end up under the name of the dish.
- The popup has two columns, so that nothing has to be scrolled.
- The test notification no longer ends with "(Inoffiziell)".
- The German texts say "Erinnerung" instead of "Reminder".

### Fixed

- Saving in the popup no longer overwrites settings that have been changed elsewhere since it was
  opened.

### Internal

- Ratings are stored as `product ID: [rating, time]`, with numbers for the ratings and without
  names. Names are only in the table that leads to the product ID, which now has a part for each
  language. The language of a page is that of its `<html lang>`.
- The setting `enabled` is now called `reminderEnabled`.
- `background/migrate.js` converts the data of earlier versions; it is to be removed after
  February 1, 2027. Ratings that are only stored under a name are dropped if the product ID for
  that name is not known.
- `extension/manifest.json` contains the store's public key; the upload to the store removes it.

## 3.9.0 – 2026-12-28

### Added

- **Choose what to order.** If there is something in the cart already, "Order now" first lists
  all of it, one product per line, and asks: order everything, or only one product? "Order
  only this" removes the others from the cart. A product that is in the cart already is not
  added a second time.

### Fixed

- **"Order now" ordered nothing** and reported that the order could not be confirmed. The
  site keeps its own order button locked until a pickup time is selected, and the cart only
  remembers the one of the previous order. The extension now selects today's pickup time and
  waits until the site has unlocked the button.
- **English texts on the German site** (or the other way round) after an update by replacing
  the files: Chrome went on running the old background part, which could not provide the
  texts. The pages now load them directly, and an outdated background part replaces itself.
- The reminder reads the order deadline from the cart again. It had been looking for it in
  the wrong place and always used the _fallback deadline_.

### Changed

- "Order now" never orders for another day than today. If the site offers no pickup time for
  today, or several, it says so instead.
- If the site refuses an order, its reason is shown.
- The language comes from the page's address, else from the language selection in its footer.

## 3.8.0 – 2026-12-24

### Added

- **English.** Every text of the extension now exists in German and English; before, only
  its name and description were translated.
- **The extension speaks the language of the site.** Buttons, ratings and dialogs follow the
  language of the page, and the popup and notifications follow the one last used on the
  site, whatever the browser's language is.

### Fixed

- On the English site, the "Available items" link, the sign-in trip, one-click orders and
  notification clicks no longer lead to the German pages.
- "Show all orders of the month" also works on the English order history.

### Internal

- `npm run check` fails when a language lacks a text.

### Changed

- **A release for every commit on `main`,** instead of one per pushed version tag. A new
  version becomes `vX.Y.Z` (and goes to the store), other commits become pre-releases.

## 3.7.0 – 2026-12-23

### Added

- **The reminder's weekdays can be chosen.** The popup has one toggle per day; the default
  is Monday to Friday. Up to 3.6.0 the reminder also fired on Saturdays and Sundays. On the
  other days the extension does not contact the site at all.
- **A notification when you are signed out.** Signed out, the extension cannot see whether
  you have ordered, and it used to stay silent. It now asks you to sign in, with the same
  _Snooze_ and _Heute überspringen_ buttons; a click opens the login page (and signs you in
  automatically if a login is stored). Like the order reminder it stays on screen in the last
  30 minutes before the deadline if an earlier one went unanswered, and it disappears as soon
  as you have signed in. Signed out, the deadline is the _Fallback-Bestellende_.
- If today's order has already been seen (by a check or by a one-click order), signing out
  afterwards does not trigger the sign-in notification.
- **Automatic releases.** A version tag now runs all checks, builds the store package,
  attaches it to a GitHub release and, once access is set up, uploads it to the Chrome Web
  Store and submits it for review. See `docs/PUBLISHING.md`, section 3.

### Changed

- When nothing can be ordered today, a reminder that is still showing is taken down.
- `LICENSE` names the copyright holder; privacy policy and store texts link to the repository.

### Internal

- `npm version` keeps `extension/manifest.json` in step with `package.json`.
- CI and the release share one workflow, test the built zip rather than the source folder,
  run on Node 24 and use GitHub Actions pinned to exact commits.

## 3.6.0 – 2026-12-23

A quality release: the features are the same, several of them now work in situations where
they did not, and the code is tested. Existing settings and ratings are kept; a stored
login is converted automatically.

### Fixed

- **Order history shows all orders after switching the month.** The site swaps in a fresh
  ten-per-page list on every month change; the "show everything" setting now follows it,
  until you pick a page size yourself.
- **Ratings in the order history no longer overlap the magnifier or get cut off.** They sat
  on a fixed negative margin that only fitted very wide windows.
- **The red "nicht nochmal" frame surrounds the whole tile on the start page.** Carousel
  tiles have no height of their own, so the frame collapsed into a line.
- **One-click order works for the first order of a month.** With an empty order history the
  safety check waited for a table that never appears and then refused to order.
- **An order placed today for another day no longer counts as today's order** (for the
  reminder and for the one-click safety check). The pickup date is what matters now.
- **The "ignored reminders" counter starts fresh every day.** It was never reset, so from
  the second day on the first reminder near the deadline was already the insistent one.
- **Ratings made in two tabs no longer overwrite each other**, and other open tabs update
  immediately.
- **Product tiles on the start page get a rating whatever the product is called.** Names
  containing "mehr", "wunsch", "merk" or "detail" were skipped there.
- **"Abmelden" signs you out.** With a stored login the extension signed you straight back in.
- **A changed password is not retried forever.** A rejected automatic sign-in now deletes
  the stale login and says so; the next manual sign-in offers to store the new one.
- Popup: status messages stay visible long enough to read; the snooze value is kept
  within 1–240 minutes.

### Changed

- **The stored login is encrypted** (AES-GCM with a non-extractable key) and only decrypted
  in the service worker for the site's login page. Before, e-mail and password were stored
  as plain text and loaded on every page. Existing plain-text entries are converted on update.
- **The consent question is the extension's own dialog** instead of a browser prompt that
  looked like it came from the site. Closing it with Esc asks again next time.
- Messages that used to be `alert()` boxes are now unobtrusive toasts.
- "Jetzt prüfen" in the popup says what the check found (already ordered, signed out, …).
- Rating and order controls are real buttons: reachable by keyboard and labelled for
  screen readers.
- Store readiness: description within the 132-character limit, `minimum_chrome_version`,
  32 px icon, 128 px icon with the recommended padding.

### Removed

- Unreachable code for a "Bestellen" button in the header (the button itself was no longer
  created) and two obsolete storage keys.

### Internal

- Content script split into feature modules; styles moved to a style sheet; all texts
  moved to `_locales`; one shared, DOM-free parser for the order history.
- Added unit tests, end-to-end tests in Chrome against a mock of the site, ESLint,
  Prettier, a consistency check, a reproducible zip build and CI workflows.

## 3.5.4 and earlier

Not recorded.
