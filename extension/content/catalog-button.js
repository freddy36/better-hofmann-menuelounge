/*
 * better Hofmann MenueLounge — "verfügbare Artikel" header shortcut (content script).
 *
 * One click from any page to the list of products that can be ordered today.
 */

BHML.catalogButton = (() => {
  'use strict';

  const { el } = BHML.ui;

  const RETRY_MS = 300;
  const MAX_RETRIES = 12;
  const LOGO = 'img[alt*="Hofmann" i], img[alt*="Manufactory" i], img[alt*="Manufaktur" i]';

  const isVisible = (element) => element.offsetWidth > 0;

  /** Inserts the button; false while the header is not there (yet). */
  const insert = () => {
    const existing = document.querySelector('a.bhml-catalog-btn');
    if (existing && isVisible(existing)) return true;
    existing?.remove();

    const button = el('a', {
      className: 'bhml-catalog-btn',
      href: BHML.ui.siteUrls().catalog,
      text: BHML.t('catalogButton'),
    });

    // Preferred spot: the left end of the green navigation bar.
    const navigation = document.querySelector('.row.nav-general [class*="col-md-12"]');
    if (navigation) {
      navigation.classList.add('bhml-catalog-anchor');
      if (getComputedStyle(navigation).position === 'static')
        navigation.classList.add('bhml-anchor');
      navigation.prepend(button);
      return isVisible(button);
    }

    // Other layouts: right after the site logo.
    const logos = [...document.querySelectorAll(LOGO)];
    const logo = logos.find((image) => image.offsetWidth > 0 && image.offsetHeight > 0) ?? logos[0];
    const anchor = logo?.closest('.js-site-logo') ?? logo?.closest('a');
    if (anchor) {
      button.classList.add('bhml-catalog-btn--inline');
      anchor.after(button);
      return isVisible(button);
    }
    return false;
  };

  /** Adds the shortcut, retrying for a few seconds while the header is still being built. */
  const ensure = () => {
    if (insert()) return;
    let retries = 0;
    const timer = setInterval(() => {
      if (insert() || ++retries >= MAX_RETRIES) clearInterval(timer);
    }, RETRY_MS);
  };

  return { ensure };
})();
