/*
 * better Hofmann MenueLounge — what the extension's own pages (popup, backup)
 * have in common. The styles are in page.css.
 */

BHML.page = (() => {
  'use strict';

  const { t } = BHML;

  const $ = (id) => document.getElementById(id);

  /** Fills in the version and all texts, in the language last used on the site. */
  const prepare = async () => {
    await BHML.useLanguage(await BHML.getOne(BHML.KEYS.siteLanguage, null));
    document.documentElement.lang = t('uiLanguage');
    for (const node of document.querySelectorAll('[data-i18n]')) {
      node.textContent = t(node.dataset.i18n);
    }
    $('version').textContent = `v${chrome.runtime.getManifest().version}`;
  };

  /** Lets a button do something; it stays disabled meanwhile, so nothing runs twice. */
  const onClick = (id, action) => {
    const button = $(id);
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await action();
      } finally {
        button.disabled = false;
      }
    });
  };

  return { $, prepare, onClick };
})();
