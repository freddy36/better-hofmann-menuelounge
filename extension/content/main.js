/*
 * better Hofmann MenueLounge — content script entry point.
 *
 * UNOFFICIAL extension. NOT developed by or affiliated with the operators of
 * MenueLounge / Hofmann Menü-Manufaktur GmbH.
 *
 * Runs on every menuelounge.com page (top frame) after the feature modules:
 *   ui.js → ratings.js → order.js → catalog-button.js → login.js → main.js
 * The background order reminder lives in the service worker.
 */

(async () => {
  'use strict';

  const K = BHML.KEYS;
  const LEGACY = BHML.LEGACY_KEYS;
  const RESCAN_DELAY_MS = 400;

  const stored = await BHML.get([
    K.ratings,
    K.nameToId,
    K.credentials,
    K.credsConsent,
    K.siteLanguage,
    LEGACY.pass,
  ]);

  // The texts follow the language of the site, which may not be the browser's.
  const pageLanguage = BHML.languageOfPath(location.pathname);
  if (pageLanguage && pageLanguage !== stored[K.siteLanguage]) {
    BHML.set({ [K.siteLanguage]: pageLanguage });
  }
  await BHML.useLanguage(pageLanguage ?? stored[K.siteLanguage], async (language) => {
    try {
      const response = await chrome.runtime.sendMessage({ type: BHML.MSG.messages, language });
      return response?.ok ? response.result : null;
    } catch {
      return null; // service worker unavailable: the browser's language will do
    }
  });

  BHML.ratings.init(stored[K.ratings], stored[K.nameToId]);
  BHML.catalogButton.ensure();

  /** (Re)applies every in-page enhancement; safe to call any number of times. */
  const enhance = () => {
    BHML.order.addProductButtons();
    BHML.ratings.annotateCatalog();
    BHML.ratings.annotateOrders();
  };
  enhance();

  // Carousels and the order grid are rendered (and re-rendered) by the page's scripts.
  let rescan = null;
  new MutationObserver(() => {
    clearTimeout(rescan);
    rescan = setTimeout(enhance, RESCAN_DELAY_MS);
  }).observe(document.body, { childList: true, subtree: true });

  BHML.order.showPendingOutcome();

  await BHML.login.run({
    hasCredentials: Boolean(stored[K.credentials] || stored[LEGACY.pass]),
    consent: stored[K.credsConsent] ?? 'ask',
  });
})().catch((error) => console.warn('[bHML]', error));
