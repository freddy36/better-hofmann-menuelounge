/*
 * better Hofmann MenueLounge — personal menu ratings (content script).
 *
 * Adds a small thumbs-up / neutral / thumbs-down control to product tiles and to
 * every line of the order history. Ratings are the user's private notes; how
 * they are stored is described in data.js.
 *
 * A rating belongs to a product ID. Product tiles carry it, the order history
 * only has names: there, the control is switched off until the ID is known. It
 * comes from a table of names seen on tiles before, else from the order's
 * details popup, which links to the product. The site calls a dish differently
 * in German and in English, so each language has its own table. Names are
 * stored nowhere else.
 */

BHML.ratings = (() => {
  'use strict';

  const K = BHML.KEYS;
  const { data, t } = BHML;
  const { RATING } = BHML.data;
  const { el, pageLanguage } = BHML.ui;

  const OPTIONS = Object.freeze([
    { rating: RATING.good, icon: 'glyphicon-thumbs-up', label: 'ratingGood' },
    { rating: RATING.neutral, icon: 'glyphicon-minus', label: 'ratingNeutral' },
    { rating: RATING.bad, icon: 'glyphicon-thumbs-down', label: 'ratingBad' },
  ]);

  const TILE = '.product__item, .carousel__item';
  const WIDGET = '.bhml-rate';
  const DETAILS_LINK = '.js-display-details-order, [data-link*="searchOrderPopup" i]';
  const PRODUCT_LINK = /\/p\/(\d{3,})/;
  const LOOKUP_ATTEMPTS = 3;
  const LOOKUP_PAUSE_MS = 150; // be gentle with the server
  const SAVE_DELAY_MS = 250;

  /** @type {Record<string, [number|null, number]>} product ID → [rating, time], see data.js */
  let ratings = {};
  /** Which table this page belongs to (German when unknown, like the paths in shared.js). */
  const language = pageLanguage ?? 'de';
  /** @type {Record<string, string>} that table: normalized name → product ID */
  let productIds = {};

  const nameKey = (name) => name.trim().toLowerCase().replace(/\s+/g, ' ');
  const lettersOf = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

  const productIdFor = (name) => {
    const key = nameKey(name);
    return Object.hasOwn(productIds, key) ? productIds[key] : '';
  };

  // ---- persistence -------------------------------------------------------------------------

  let writes = Promise.resolve();

  /**
   * Read-modify-write of one stored map. Always starts from the stored value so
   * that changes made in other tabs are not overwritten by this tab's copy.
   * `mutate` may return false to skip the write.
   */
  const updateStored = (key, mutate) => {
    writes = writes
      .then(async () => {
        const stored = (await BHML.getOne(key)) ?? {};
        if (mutate(stored) !== false) await BHML.set({ [key]: stored });
      })
      .catch((error) => console.warn('[bHML] could not save', key, error));
    return writes;
  };

  /** @type {Map<string, string>} what has been added to `productIds` but is not stored yet */
  const unsaved = new Map();
  let saveTimer = null;

  const saveLearnedIds = () => {
    const learned = Object.fromEntries(unsaved);
    unsaved.clear();
    updateStored(K.productIds, (stored) => {
      stored[language] = { ...stored[language], ...learned };
    });
  };

  /** Remembers which product ID a name on this page (or in one of its popups) belongs to. */
  const learnProductId = (name, productId) => {
    if (!productId || productIdFor(name) === productId) return;
    const key = nameKey(name);
    productIds[key] = productId;
    unsaved.set(key, productId);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveLearnedIds, SAVE_DELAY_MS);
  };

  const setRating = (productId, rating) => {
    const entry = data.newRating(ratings, productId, rating);
    ratings[productId] = entry;
    repaint();
    // By now, a later one may have arrived from another tab or browser.
    updateStored(K.ratings, (stored) => data.addEntry(stored, productId, entry));
  };

  // ---- the control ---------------------------------------------------------------------------

  /** @type {WeakMap<Element, string>} control without a product ID → name of its dish */
  const unidentified = new WeakMap();

  const paint = (widget) => {
    widget.dataset.code ||= productIdFor(unidentified.get(widget));
    const { code } = widget.dataset;
    const rating = data.ratingOf(ratings, code);
    for (const button of widget.querySelectorAll('.bhml-rate__btn')) {
      button.disabled = !code;
      button.title = code ? button.getAttribute('aria-label') : t('ratingUnknownProduct');
      button.setAttribute('aria-pressed', String(Number(button.dataset.rating) === rating));
    }
    return rating;
  };

  /** Repaints every control and (un)marks disliked product tiles. */
  const repaint = () => {
    for (const widget of document.querySelectorAll(WIDGET)) {
      const rating = paint(widget);
      widget.closest(TILE)?.classList.toggle('bhml-tile--disliked', rating === RATING.bad);
    }
  };

  /** A three-button control bound to a product ID, or to a name until the ID is known. */
  const buildWidget = (productId, name) => {
    const widget = el(
      'span',
      {
        className: 'bhml-rate',
        role: 'group',
        dataset: { code: productId },
        aria: { label: t('ratingGroupLabel', name) },
      },
      OPTIONS.map(({ rating, icon, label }) =>
        el('button', {
          className: `bhml-rate__btn glyphicon ${icon}`,
          type: 'button',
          dataset: { rating },
          aria: { label: t(label) },
        }),
      ),
    );
    widget.addEventListener('click', (event) => {
      const button = event.target.closest('.bhml-rate__btn');
      if (!button) return;
      event.preventDefault();
      event.stopPropagation(); // tiles are clickable themselves
      const { code } = widget.dataset;
      const rating = Number(button.dataset.rating);
      setRating(code, data.ratingOf(ratings, code) === rating ? null : rating);
    });
    if (!productId) unidentified.set(widget, name);
    paint(widget);
    return widget;
  };

  // ---- product tiles (catalog, carousels) ------------------------------------------------------

  const NAME_SELECTORS = [
    '.product__item--name',
    '.carousel__item--name',
    '[class*="item__name" i]',
    '[class*="product-name" i]',
    '[class*="productname" i]',
    '[class*="product__name" i]',
    'h2',
    'h3',
    'h4',
  ];
  const NOT_A_PRODUCT_NAME =
    /warenkorb|bestellen|merk|wunsch|detail|mehr|to cart|wishlist|order now|read more/i;

  const productName = (tile) => {
    for (const selector of NAME_SELECTORS) {
      const text = tile.querySelector(selector)?.textContent.trim();
      if (text) return text;
    }
    // Unknown tile layout: the first link that reads like a name.
    return (
      [...tile.querySelectorAll('a')]
        .map((link) => link.textContent.trim())
        .find((text) => text.length > 2 && !NOT_A_PRODUCT_NAME.test(text)) ?? ''
    );
  };

  /** Product ID from the add-to-cart form, else from a ".../p/<id>" link. */
  const productCode = (tile) => {
    const fromForm = tile.querySelector('form.add_to_cart_form [name="productCodePost"]')?.value;
    if (data.isProductId(fromForm)) return fromForm;
    for (const link of tile.querySelectorAll('a[href*="/p/"]')) {
      const match = PRODUCT_LINK.exec(link.getAttribute('href') ?? '');
      if (match) return match[1];
    }
    return '';
  };

  /** Adds a control to every product tile, including unavailable products. */
  const annotateCatalog = () => {
    for (const tile of document.querySelectorAll(TILE)) {
      if (tile.querySelector(WIDGET)) continue;
      const name = productName(tile);
      if (!name) continue;
      const code = productCode(tile);
      learnProductId(name, code);

      tile.classList.add('bhml-tile');
      if (getComputedStyle(tile).position === 'static') tile.classList.add('bhml-anchor');
      const hasFavourite = tile.querySelector('.add-favorite-product') !== null;
      tile.append(
        el(
          'div',
          { className: `bhml-rate-holder${hasFavourite ? '' : ' bhml-rate-holder--edge'}` },
          [buildWidget(code, name)],
        ),
      );
    }
    repaint();
  };

  // ---- order history -------------------------------------------------------------------------------

  /** @type {{link: string, name: string, attempt: number}[]} names still lacking a product ID */
  const lookups = [];
  let lookingUp = false;

  /**
   * Reads product IDs from an order's "Bestelldetails" popup.
   * @returns {Promise<boolean>} whether the popup could be read
   */
  const lookUpProductId = async (name, link) => {
    const url = new URL(link, location.href);
    if (url.origin !== location.origin) return true;
    const html = await BHML.fetchHtml(url.href);
    if (html === null) return false;
    const found = [];
    for (const anchor of new DOMParser()
      .parseFromString(html, 'text/html')
      .querySelectorAll('a[href*="/p/"]')) {
      const match = PRODUCT_LINK.exec(anchor.getAttribute('href') ?? '');
      if (match) found.push({ code: match[1], linkText: anchor.textContent.trim() });
    }
    for (const { code, linkText } of found) if (linkText) learnProductId(linkText, code);
    // The history may spell the name differently, for example without its quotation marks.
    const sameName = found.find(({ linkText }) => lettersOf(linkText) === lettersOf(name));
    const isOnlyOne = new Set(found.map(({ code }) => code)).size === 1;
    learnProductId(name, sameName?.code ?? (isOnlyOne ? found[0].code : ''));
    return true;
  };

  const runLookups = async () => {
    if (lookingUp) return;
    lookingUp = true;
    try {
      while (lookups.length > 0) {
        const { link, name, attempt } = lookups.shift();
        if (productIdFor(name)) continue;
        const done = await lookUpProductId(name, link).catch(() => true);
        if (!done && attempt < LOOKUP_ATTEMPTS) lookups.push({ link, name, attempt: attempt + 1 });
        repaint();
        await new Promise((resolve) => setTimeout(resolve, LOOKUP_PAUSE_MS * attempt));
      }
    } finally {
      lookingUp = false;
    }
  };

  /** Index of the article column in the order grid, or -1. */
  const articleColumn = (table) => {
    const headers = [...table.querySelectorAll('thead th, thead td')];
    const byField = headers.findIndex((header) => header.dataset.field === 'product');
    return byField >= 0
      ? byField
      : headers.findIndex((header) => /ARTIKEL|ARTICLE|PRODUCT/i.test(header.textContent));
  };

  /** Shows (and allows changing) the rating next to each order's article name. */
  const annotateOrders = () => {
    if (!BHML.PAGE.isOrders(location.pathname)) return;
    const table =
      document.querySelector('#orderHistoryListGrid table') ?? document.querySelector('table');
    const column = table ? articleColumn(table) : -1;
    if (column < 0) return;

    for (const row of table.querySelectorAll('tbody tr')) {
      const cell = row.children[column];
      if (!cell || cell.querySelector(WIDGET)) continue;

      // The cell holds a Bootstrap .row: a narrow column with the details link
      // (magnifier) and a wide one with the article name.
      const line = cell.querySelector('.row');
      const nameColumn =
        line &&
        [...line.children].find(
          (part) => !part.querySelector(DETAILS_LINK) && part.textContent.trim(),
        );
      const name = (nameColumn ?? cell).textContent.trim();
      if (!name) continue;

      const code = productIdFor(name);
      const widget = buildWidget(code, name);
      if (nameColumn) {
        line.classList.add('bhml-order-item');
        line.insertBefore(widget, nameColumn);
      } else {
        widget.classList.add('bhml-rate--inline');
        cell.prepend(widget);
      }

      const link = row.querySelector(DETAILS_LINK)?.getAttribute('data-link');
      if (!code && link) lookups.push({ link, name, attempt: 1 });
    }
    runLookups();
  };

  // ---- start-up ----------------------------------------------------------------------------------------

  /** @param {object} [storedRatings] @param {object} [storedProductIds] of all languages */
  const init = (storedRatings, storedProductIds) => {
    ratings = storedRatings ?? {};
    productIds = { ...storedProductIds?.[language] };

    // Keep this tab in step with changes made in other tabs and, through sync, other browsers.
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[K.productIds]) {
        productIds = {
          ...changes[K.productIds].newValue?.[language],
          ...Object.fromEntries(unsaved),
        };
      }
      if (changes[K.ratings]) ratings = changes[K.ratings].newValue ?? {};
      if (changes[K.productIds] || changes[K.ratings]) repaint();
    });
  };

  return { init, annotateCatalog, annotateOrders };
})();
