/*
 * better Hofmann MenueLounge — background service worker.
 *
 * UNOFFICIAL extension. NOT developed by or affiliated with the operators of
 * MenueLounge / Hofmann Menü-Manufaktur GmbH.
 *
 * Wires browser events to the three background features:
 *   - background/reminder.js: "already ordered?" check + OS notifications
 *   - background/sync.js:     ratings and settings in all browsers of the user
 *   - background/vault.js:    encrypted storage of the optional auto-login data
 */

'use strict';
// In Firefox, this is no service worker, and the manifest lists these files (scripts/build.mjs).
if (globalThis.importScripts) {
  importScripts(
    'shared.js',
    'data.js',
    'background/migrate.js',
    'background/vault.js',
    'background/reminder.js',
    'background/sync.js',
  );
}

/** The version of this file; scripts/sync-version.mjs keeps it equal to the manifest's. */
const VERSION = '3.10.0';

const ALARM = 'bhml-check';
const CHECK_EVERY_MIN = 10;
const FIRST_CHECK_DELAY_MS = 4000;

const report = (error) => console.warn('[bHML]', error);

// ---- set-up -----------------------------------------------------------------------

/** (Re)creates the periodic alarm; alarms can be dropped by the browser. */
async function ensureAlarm() {
  if (await chrome.alarms.get(ALARM)) return;
  await chrome.alarms.create(ALARM, {
    periodInMinutes: CHECK_EVERY_MIN,
    when: Date.now() + FIRST_CHECK_DELAY_MS,
  });
}

/**
 * Makes way for a newer copy of this worker.
 *
 * When the files of an unpacked extension are replaced and Chrome is then only
 * restarted, it uses the new pages and content scripts but keeps running the
 * worker it has cached. The manifest is always the new one, which gives that
 * away. Once per version at most, so that this can never turn into a loop.
 */
async function reloadIfOutdated() {
  const installed = chrome.runtime.getManifest().version;
  if (installed === VERSION) return;
  if ((await BHML.getOne(BHML.KEYS.reloadedFor)) === installed) return;
  await BHML.set({ [BHML.KEYS.reloadedFor]: installed });
  chrome.runtime.reload();
}

// ---- messages from the popup and the content script --------------------------------------

/** The URL of the sender if it is a page of the site itself (top frame of a tab), else null. */
function sitePageUrl(sender) {
  if (!sender.tab || sender.frameId !== 0 || !sender.url) return null;
  const url = new URL(sender.url);
  return url.origin === BHML.ORIGIN ? url : null;
}

/** Only the site's own login page may read or write credentials. */
function isLoginPage(sender) {
  const url = sitePageUrl(sender);
  return url !== null && BHML.PAGE.isLogin(url.pathname);
}

/** One of the extension's own pages (the popup, also when it is open in a tab). */
const isExtensionPage = (sender) => sender.url?.startsWith(chrome.runtime.getURL('')) === true;

const MESSAGE_HANDLERS = {
  [BHML.MSG.checkNow]: () => BHML.reminder.check(),
  [BHML.MSG.testNotification]: () => BHML.reminder.sendTest(),
  [BHML.MSG.signedIn]: async (_message, sender) => {
    if (!sitePageUrl(sender)) throw new Error('not allowed');
    await BHML.reminder.onSignedIn();
  },
  [BHML.MSG.loadCredentials]: (_message, sender) => {
    if (!isLoginPage(sender)) throw new Error('not allowed');
    return BHML.vault.load();
  },
  [BHML.MSG.saveCredentials]: async (message, sender) => {
    if (!isLoginPage(sender)) throw new Error('not allowed');
    await BHML.vault.save(message.user, message.pass);
  },
  [BHML.MSG.clearCredentials]: async (_message, sender) => {
    if (!isLoginPage(sender) && !isExtensionPage(sender)) throw new Error('not allowed');
    await BHML.vault.clear();
  },
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = MESSAGE_HANDLERS[message?.type];
  if (!handler || sender.id !== chrome.runtime.id) return false;
  Promise.resolve()
    .then(() => handler(message, sender))
    .then(
      (result) => sendResponse({ ok: true, result: result ?? null }),
      (error) => sendResponse({ ok: false, error: String(error?.message ?? error) }),
    );
  return true; // answer asynchronously
});

// ---- browser events (listeners must be registered synchronously) -----------------------------

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm().catch(report);
});
chrome.runtime.onStartup.addListener(() => {
  ensureAlarm().catch(report);
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) BHML.reminder.check().catch(report);
});
chrome.notifications.onButtonClicked.addListener((id, buttonIndex) => {
  BHML.reminder.onButtonClicked(id, buttonIndex).catch(report);
});
chrome.notifications.onClicked.addListener((id) => {
  BHML.reminder.onClicked(id).catch(report);
});
chrome.storage.onChanged.addListener((changes, area) => {
  upToDate.then(() => BHML.sync.onChanged(changes, area));
});

ensureAlarm().catch(report);
reloadIfOutdated().catch(report);
/** Data of earlier versions have to be brought up to date before anything is synced. */
const upToDate = BHML.migrate.run().catch(report);
// What came from other browsers while this worker was not running has not always been
// announced by an event.
upToDate.then(BHML.sync.run);
