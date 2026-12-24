/*
 * better Hofmann MenueLounge — personal menu ratings (content script).
 *
 * Adds a good / neutral / "not again" control to every product tile and to
 * every line of the order history. Ratings are the user's private notes and
 * only ever stored in chrome.storage.local.
 *
 * Ratings are keyed by product ID. The order history only shows product names
 * (and spells some differently from the catalog), so names are mapped to IDs:
 * from catalog tiles as they are seen, and otherwise from the "Bestelldetails"
 * popup of an order. Until an ID is known a rating is kept under the
 * normalized name and moved to the ID later.
 */

BHML.ratings = (() => {
  'use strict';

  const K = BHML.KEYS;
  const { t } = BHML;
  const { el } = BHML.ui;

  const OPTIONS = Object.freeze([
    { value: 'good', icon: 'glyphicon-thumbs-up', label: 'ratingGood' },
    { value: 'neutral', icon: 'glyphicon-minus', label: 'ratingNeutral' },
    { value: 'bad', icon: 'glyphicon-thumbs-down', label: 'ratingBad' },
  ]);

  const TILE = '.product__item, .carousel__item';
  const WIDGET = '.bhml-rate';
  const DETAILS_LINK = '.js-display-details-order, [data-link*="searchOrderPopup" i]';
  const PRODUCT_LINK = /\/p\/(\d{3,})/;
  const LOOKUP_PAUSE_MS = 150; // be gentle with the server
  const SAVE_DELAY_MS = 250;

  /** @type {Record<string, {r: string, name: string}>} keyed by product ID or name key */
  let ratings = {};
  /** @type {Record<string, string>} name key → product ID */
  let productIds = {};

  // ---- model ---------------------------------------------------------------------------

  const nameKey = (name) => (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const own = (map, key) => (key && Object.hasOwn(map, key) ? map[key] : undefined);

  const productIdFor = (name) => own(productIds, nameKey(name)) ?? '';

  /** Current rating: by product ID when known, else by a name-keyed entry. */
  const ratingOf = (code, name) => (own(ratings, code) ?? own(ratings, nameKey(name)))?.r ?? null;

  /** Sets (or with `null` clears) a rating in `map`, preferring the product ID as key. */
  const applyRating = (map, code, name, value) => {
    const byName = nameKey(name);
    const key = code || byName;
    if (!key) return;
    if (value === null) delete map[key];
    else map[key] = { r: value, name: name.trim() };
    if (code) delete map[byName]; // a name-keyed leftover is now redundant
  };

  /** Moves a name-keyed rating in `map` to the product ID. Returns whether it changed. */
  const adoptProductId = (map, name, code) => {
    const byName = nameKey(name);
    if (!Object.hasOwn(map, byName) || Object.hasOwn(map, code)) return false;
    map[code] = { r: map[byName].r, name: name.trim() };
    delete map[byName];
    return true;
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

  /** @type {Map<string, {name: string, code: string}>} mappings learned but not yet saved */
  const unsaved = new Map();
  let saveTimer = null;

  const saveLearnedIds = () => {
    const batch = [...unsaved.values()];
    unsaved.clear();
    if (batch.length === 0) return;
    updateStored(K.nameToId, (stored) => {
      for (const { name, code } of batch) stored[nameKey(name)] = code;
    });
    updateStored(K.ratings, (stored) =>
      batch.map(({ name, code }) => adoptProductId(stored, name, code)).some(Boolean),
    );
  };

  /** Remembers which product ID a name belongs to and upgrades what depends on it. */
  const learnProductId = (name, code) => {
    const key = nameKey(name);
    if (!key || !code || own(productIds, key) === code) return;
    productIds[key] = code;
    adoptProductId(ratings, name, code);
    for (const widget of document.querySelectorAll(WIDGET)) {
      if (widget.dataset.nameKey === key) widget.dataset.code = code;
    }
    unsaved.set(key, { name, code });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveLearnedIds, SAVE_DELAY_MS);
  };

  const setRating = (code, name, value) => {
    applyRating(ratings, code, name, value);
    repaint();
    return updateStored(K.ratings, (stored) => applyRating(stored, code, name, value));
  };

  // ---- the control ---------------------------------------------------------------------------

  const paint = (widget) => {
    const rating = ratingOf(widget.dataset.code, widget.dataset.name);
    for (const button of widget.querySelectorAll('.bhml-rate__btn')) {
      button.setAttribute('aria-pressed', String(button.dataset.value === rating));
    }
    return rating;
  };

  /** Repaints every control and (un)marks disliked product tiles. */
  const repaint = () => {
    for (const widget of document.querySelectorAll(WIDGET)) {
      const rating = paint(widget);
      widget.closest(TILE)?.classList.toggle('bhml-tile--disliked', rating === 'bad');
    }
  };

  /** A three-button control bound to a product ID (and its name as fallback). */
  const buildWidget = (code, name) => {
    const widget = el(
      'span',
      {
        className: 'bhml-rate',
        role: 'group',
        dataset: { code: code || '', name: name.trim(), nameKey: nameKey(name) },
        aria: { label: t('ratingGroupLabel', name.trim()) },
      },
      OPTIONS.map(({ value, icon, label }) =>
        el('button', {
          className: `bhml-rate__btn glyphicon ${icon}`,
          type: 'button',
          title: t(label),
          dataset: { value },
          aria: { label: t(label), pressed: 'false' },
        }),
      ),
    );
    widget.addEventListener('click', (event) => {
      const button = event.target.closest('.bhml-rate__btn');
      if (!button) return;
      event.preventDefault();
      event.stopPropagation(); // tiles are clickable themselves
      const { code: currentCode, name: currentName } = widget.dataset;
      const { value } = button.dataset;
      setRating(
        currentCode,
        currentName,
        ratingOf(currentCode, currentName) === value ? null : value,
      );
    });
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
    if (fromForm) return fromForm;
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
      if (code) learnProductId(name, code);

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

  /** @type {Map<string, string>} details URL → article name still lacking a product ID */
  const lookups = new Map();
  let lookingUp = false;

  /** Reads product IDs from an order's "Bestelldetails" popup. */
  const lookUpProductId = async (name, link) => {
    const url = new URL(link, location.href);
    if (url.origin !== location.origin) return;
    const html = await BHML.fetchHtml(url.href);
    if (html === null) return; // stays unresolved; retried on the next visit
    const found = [];
    for (const anchor of new DOMParser()
      .parseFromString(html, 'text/html')
      .querySelectorAll('a[href*="/p/"]')) {
      const match = PRODUCT_LINK.exec(anchor.getAttribute('href') ?? '');
      if (match) found.push({ code: match[1], linkText: anchor.textContent.trim() });
    }
    for (const { code, linkText } of found) if (linkText) learnProductId(linkText, code);
    // The history may spell the name differently; with a single product it is unambiguous.
    const codes = new Set(found.map(({ code }) => code));
    if (!productIdFor(name) && codes.size === 1) learnProductId(name, [...codes][0]);
  };

  const runLookups = async () => {
    if (lookingUp) return;
    lookingUp = true;
    try {
      while (lookups.size > 0) {
        const [link, name] = lookups.entries().next().value;
        lookups.delete(link);
        if (productIdFor(name)) continue;
        await lookUpProductId(name, link).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, LOOKUP_PAUSE_MS));
      }
    } finally {
      lookingUp = false;
    }
    repaint();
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
      if (!code && link) lookups.set(link, name);
    }
    runLookups();
  };

  // ---- start-up ----------------------------------------------------------------------------------------

  /** @param {object} [storedRatings] @param {object} [storedProductIds] */
  const init = (storedRatings, storedProductIds) => {
    ratings = storedRatings ?? {};
    productIds = storedProductIds ?? {};

    // Keep this tab in step with changes made in other tabs.
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[K.nameToId]) {
        productIds = { ...changes[K.nameToId].newValue };
        for (const [key, { code }] of unsaved) productIds[key] = code;
      }
      if (changes[K.ratings]) {
        ratings = changes[K.ratings].newValue ?? {};
        repaint();
      }
    });
  };

  return { init, annotateCatalog, annotateOrders, ratingOf };
})();
