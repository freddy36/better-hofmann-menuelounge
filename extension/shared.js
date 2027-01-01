/*
 * better Hofmann MenueLounge — shared module.
 *
 * UNOFFICIAL extension. NOT developed by or affiliated with the operators of
 * MenueLounge / Hofmann Menü-Manufaktur GmbH.
 *
 * Loaded by every extension context (service worker, content scripts, popup)
 * and exposes one global namespace, `BHML`: constants, date/time helpers,
 * storage accessors and the DOM-free parsing of the two site pages the
 * extension reads (order history and cart).
 */

globalThis.BHML = (() => {
  'use strict';

  const ORIGIN = 'https://menuelounge.com';

  /**
   * The site's two languages: the prefix of their paths and the translated name
   * of the catalog category.
   */
  const SITES = Object.freeze({
    de: Object.freeze({ prefix: '/de_DE', catalog: 'Betriebsverpflegung' }),
    en: Object.freeze({ prefix: '/en_DE', catalog: 'Business-Catering' }),
  });

  /** 'de' or 'en' for one of the site's language codes ("de_DE", "en_DE"), else null. */
  const languageOf = (code) => /^(de|en)(?:[_-][A-Za-z]{2})?$/.exec(code ?? '')?.[1] ?? null;

  /** Site paths, relative to ORIGIN, in one language (German when unknown). */
  const sitePaths = (language) => {
    const { prefix, catalog } = Object.hasOwn(SITES, language) ? SITES[language] : SITES.de;
    return Object.freeze({
      login: `${prefix}/login`,
      logout: `${prefix}/logout`,
      cart: `${prefix}/cart`,
      cartAdd: `${prefix}/cart/add`,
      cartRemove: `${prefix}/cart/entry/execute/REMOVE`,
      orders: `${prefix}/my-account/orders`,
      catalog: `${prefix}/${catalog}/c/10000`,
    });
  };

  /** Absolute URLs for the same paths. */
  const siteUrls = (language) =>
    Object.freeze(
      Object.fromEntries(
        Object.entries(sitePaths(language)).map(([name, path]) => [name, ORIGIN + path]),
      ),
    );

  /**
   * The German paths: what the background checks read, because the parsing
   * below relies on the German wording of the cart page.
   */
  const PATHS = sitePaths('de');
  const URLS = siteUrls('de');

  /** Which page is this? These look at the part of the path behind the language prefix. */
  const PAGE = Object.freeze({
    isLogin: (pathname) => /\/login(\/|$)/.test(pathname),
    isOrders: (pathname) => /\/my-account\/orders(\/|$)/.test(pathname),
    isCatalog: (pathname) => pathname.endsWith('/c/10000'),
  });

  /** Every chrome.storage.local key the extension uses, in one typo-proof place. */
  const KEYS = Object.freeze({
    // --- auto-login ---
    credentials: 'credsEnc', // { v, iv, data }: AES-GCM ciphertext of { user, pass }
    credsConsent: 'credsConsent', // 'ask' | 'granted' | 'declined'
    // --- personal ratings ---
    ratings: 'ratings', // { [product ID]: [rating, time] }, see data.js
    productIds: 'productIds', // { [language]: { [normalized name]: product ID } }, never synced
    siteLanguage: 'siteLanguage', // 'de' | 'en': last used on the site; the extension speaks it
    // --- reminder settings (data.js knows their valid values) ---
    reminderEnabled: 'reminderEnabled',
    reminderDays: 'reminderDays', // weekdays to remind on, as Date#getDay() numbers (0 = Sunday)
    notifyAfter: 'notifyAfter', // "HH:MM"
    snoozeMin: 'snoozeMin',
    fallbackDeadline: 'fallbackDeadline', // "HH:MM"
    settingsChanged: 'settingsChanged', // { [key of a setting]: seconds since 1970 }
    // --- sync through the browser ---
    syncEnabled: 'syncEnabled', // false if the user has switched it off in this browser
    syncError: 'syncError', // why the last attempt failed, or SYNC_PAUSED; missing if all is well
    // --- reminder state ---
    skipDate: 'skipDate', // YYYY-MM-DD the user skipped
    snoozeUntil: 'snoozeUntil', // epoch ms
    ignoredCount: 'ignoredCount', // reminders shown on `ignoredDate` without an order following
    ignoredDate: 'ignoredDate', // YYYY-MM-DD
    orderedDate: 'orderedDate', // YYYY-MM-DD: the last day an order for that day was seen
    // --- housekeeping ---
    reloadedFor: 'reloadedFor', // version an outdated service worker has made way for
  });

  const DEFAULTS = Object.freeze({
    [KEYS.reminderEnabled]: true,
    [KEYS.reminderDays]: Object.freeze([1, 2, 3, 4, 5]), // Monday to Friday
    [KEYS.notifyAfter]: '09:00',
    [KEYS.snoozeMin]: 30,
    [KEYS.fallbackDeadline]: '12:30',
  });

  /** In KEYS.syncError: another browser has a newer version, whose data this one cannot read. */
  const SYNC_PAUSED = 'paused';

  const SNOOZE_MIN_RANGE = Object.freeze({ min: 1, max: 240 });

  /**
   * The weekdays to remind on, as sorted Date#getDay() numbers. Takes the stored
   * setting; anything that is not a list falls back to the default.
   */
  const reminderDays = (stored) =>
    Array.isArray(stored)
      ? [...new Set(stored)]
          .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
          .sort((a, b) => a - b)
      : [...DEFAULTS[KEYS.reminderDays]];

  /** Message types understood by the service worker. */
  const MSG = Object.freeze({
    checkNow: 'reminder:check',
    testNotification: 'reminder:test',
    signedIn: 'session:signed-in', // a site page noticed that the user has signed in
    saveCredentials: 'credentials:save',
    loadCredentials: 'credentials:load',
    clearCredentials: 'credentials:clear',
  });

  /** Outcomes of one reminder check (also shown in the popup). */
  const CHECK = Object.freeze({
    disabled: 'disabled',
    dayOff: 'dayOff',
    skipped: 'skipped',
    snoozed: 'snoozed',
    tooEarly: 'tooEarly',
    loggedOut: 'loggedOut',
    noSlot: 'noSlot',
    deadlinePassed: 'deadlinePassed',
    ordered: 'ordered',
    unknown: 'unknown',
    reminded: 'reminded',
    remindedPersistent: 'remindedPersistent',
  });

  // ---- i18n -----------------------------------------------------------------
  // chrome.i18n always answers in the browser's language. The extension follows
  // the language of the site instead, so it can put the other table in its place.

  /** A _locales table that overrides the browser's language, or null. */
  let messages = null;

  const useMessages = (table) => {
    messages = table ?? null;
  };

  /** Fills the $NAME$ placeholders of one _locales entry, the way chrome.i18n does. */
  const formatMessage = ({ message, placeholders = {} }, substitutions) => {
    const contents = new Map(
      Object.entries(placeholders).map(([name, { content }]) => [name.toLowerCase(), content]),
    );
    return message.replace(/\$\$|\$([A-Za-z0-9_@]+)\$/g, (match, name) => {
      if (!name) return '$';
      const content = contents.get(name.toLowerCase()) ?? '';
      return content.replace(/\$(\d)/g, (_, n) => String(substitutions[n - 1] ?? ''));
    });
  };

  /** Localized UI string from _locales (falls back to the key so gaps are visible). */
  const t = (key, ...substitutions) => {
    if (messages && Object.hasOwn(messages, key)) {
      return formatMessage(messages[key], substitutions);
    }
    return chrome.i18n.getMessage(key, substitutions.map(String)) || key;
  };

  /** Reads one _locales table (for the site's pages, the manifest makes them accessible). */
  const readMessages = async (language) => {
    if (!Object.hasOwn(SITES, language)) return null;
    try {
      const response = await fetch(chrome.runtime.getURL(`_locales/${language}/messages.json`));
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  };

  /**
   * Makes t() answer in `language` ('de', 'en', or anything else for the
   * browser's own). Nothing is loaded when the browser already speaks it.
   *
   * @param {string|null|undefined} language
   */
  const useLanguage = async (language) => {
    const needed =
      Object.hasOwn(SITES, language) && chrome.i18n.getMessage('uiLanguage') !== language;
    useMessages(needed ? await readMessages(language) : null);
  };

  // ---- date / time helpers ----------------------------------------------------

  const pad2 = (n) => String(n).padStart(2, '0');

  /** ISO day key, e.g. "2026-12-23". */
  const ymd = (d = new Date()) =>
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

  /** German display date as the site prints it, e.g. "23.12.2026". */
  const deDate = (d = new Date()) =>
    `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;

  /** "HH:MM" → [hours, minutes], or null when the text is not a valid time. */
  const parseHm = (text) => {
    const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(text ?? '').trim());
    if (!m) return null;
    const hours = Number(m[1]);
    const minutes = Number(m[2]);
    return hours < 24 && minutes < 60 ? [hours, minutes] : null;
  };

  /** "HH:MM" → minutes since midnight (0 on bad input). */
  const hmToMinutes = (text) => {
    const hm = parseHm(text);
    return hm ? hm[0] * 60 + hm[1] : 0;
  };

  const minutesOfDay = (d = new Date()) => d.getHours() * 60 + d.getMinutes();

  /** Epoch ms of "HH:MM" on the day of `base` (midnight on bad input). */
  const atTimeMs = (text, base = new Date()) => {
    const [hours, minutes] = parseHm(text) ?? [0, 0];
    const d = new Date(base);
    d.setHours(hours, minutes, 0, 0);
    return d.getTime();
  };

  /** Epoch ms → "HH:MM". */
  const hhmm = (ms) => {
    const d = new Date(ms);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };

  // ---- storage accessors --------------------------------------------------------

  const get = (keys) => chrome.storage.local.get(keys);
  const set = (items) => chrome.storage.local.set(items);
  const remove = (keys) => chrome.storage.local.remove(keys);
  const getOne = async (key, fallback) => {
    const items = await chrome.storage.local.get(key);
    return Object.hasOwn(items, key) ? items[key] : fallback;
  };

  /** Firefox: its notifications have no buttons and do not stay on screen. */
  const isFirefox = () => chrome.runtime.getURL('').startsWith('moz-extension:');

  // ---- site HTML parsing (no DOM: must also work in the service worker) ------------

  /** Protected pages answer with the login form once the session has expired. */
  const isLoggedOutHtml = (html) => /\bid\s*=\s*["']loginForm["']/.test(html);

  const NAMED_ENTITIES = Object.freeze({
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: '\u00a0',
  });

  /** Decodes the character references that can occur inside an attribute value. */
  const decodeHtmlEntities = (text) =>
    text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      if (entity[0] !== '#') {
        const name = entity.toLowerCase();
        return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : match;
      }
      const isHex = entity[1].toLowerCase() === 'x';
      const codePoint = parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    });

  /** The opening tag that starts at `start`, honouring quoted `>` characters. */
  const openingTagAt = (html, start) => {
    if (start < 0) return null;
    let quote = null;
    for (let i = start; i < html.length; i++) {
      const ch = html[i];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        return html.slice(start, i + 1);
      }
    }
    return null;
  };

  /** Decoded value of attribute `name` in an opening tag, or null when it is absent. */
  const attributeValue = (tag, name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*(?:'([^']*)'|"([^"]*)")`, 'i').exec(tag);
    return m ? decodeHtmlEntities(m[1] ?? m[2]) : null;
  };

  const ORDER_GRID_ID = /\bid\s*=\s*["']orderHistoryListGrid["']/;

  /**
   * Reads the order list the site embeds in the order-history page.
   *
   * The page carries the current month's orders as JSON in
   * `<div id="orderHistoryListGrid" data-json-data='{"orders":[…]}'>`; the visible
   * table is only built from it by the page's own script. The attribute is
   * empty when there are no orders in that month.
   *
   * @param {string} html raw HTML of the order-history page
   * @returns {{status:'ok', orders:object[]} | {status:'loggedout'} | {status:'unknown'}}
   */
  const parseOrderHistory = (html) => {
    if (typeof html !== 'string') return { status: 'unknown' };
    if (isLoggedOutHtml(html)) return { status: 'loggedout' };

    const idAt = html.search(ORDER_GRID_ID);
    if (idAt < 0) return { status: 'unknown' };
    const tag = openingTagAt(html, html.lastIndexOf('<', idAt));
    if (!tag) return { status: 'unknown' };

    const json = attributeValue(tag, 'data-json-data');
    if (json === null || json.trim() === '') return { status: 'ok', orders: [] };
    try {
      const data = JSON.parse(json);
      return Array.isArray(data?.orders)
        ? { status: 'ok', orders: data.orders }
        : { status: 'unknown' };
    } catch {
      return { status: 'unknown' };
    }
  };

  /** Pickup day of one order ("23.12.2026 13:00 Uhr" → "23.12.2026"), or null. */
  const pickupDate = (order) => {
    const m = /^\s*(\d{2}\.\d{2}\.\d{4})(?!\d)/.exec(order?.dateAndShift ?? '');
    return m ? m[1] : null;
  };

  /** Does the text contain the given German date as a whole token? */
  const mentionsDate = (text, germanDate) =>
    new RegExp(`(?<!\\d)${germanDate.replaceAll('.', '\\.')}(?!\\d)`).test(text);

  /**
   * Is there an order to be picked up on `germanDate`?
   *
   * Preferred source is the embedded order list (pickup date of each order).
   * If that cannot be read, the answer falls back to "is the date printed
   * anywhere on the page" and is flagged as not `confident`: good enough to
   * decide about a reminder, not good enough to place an order on.
   *
   * @param {string} html raw HTML of the order-history page
   * @param {string} germanDate e.g. "23.12.2026"
   * @returns {{status:'loggedout'} | {status:'ordered'|'none', confident:boolean}}
   */
  const orderStatusOn = (html, germanDate) => {
    const parsed = parseOrderHistory(html);
    if (parsed.status === 'loggedout') return { status: 'loggedout' };

    const mentioned = typeof html === 'string' && mentionsDate(html, germanDate);
    if (parsed.status === 'ok') {
      const pickups = parsed.orders.map(pickupDate);
      if (pickups.includes(germanDate)) return { status: 'ordered', confident: true };
      if (pickups.length > 0 && pickups.every(Boolean)) return { status: 'none', confident: true };
      if (pickups.length === 0 && !mentioned) return { status: 'none', confident: true };
    }
    return { status: mentioned ? 'ordered' : 'none', confident: false };
  };

  // One pickup time of the cart: a radio button that carries its day, and behind it, before
  // the next one, "Bestellende" and a time: day, hours, minutes.
  const CART_SLOT =
    /\bdata-date=["'](\d{4}-\d{2}-\d{2})["'](?:(?!\bdata-date=)[\s\S])*?Bestellende(?:<(?![^>]*\bdata-date=)[^>]*>|&[^;\s]+;|[^<&\d])*(\d{1,2}):(\d{2})/g;

  /**
   * Finds today's "Bestellende" (order deadline) in the cart page.
   *
   * Note: the site only prints deadlines while the cart has items; with an
   * empty cart it answers with an error page, which callers see as "unknown".
   *
   * @param {string} html raw HTML of the cart page
   * @param {Date} [now]
   * @returns {{status:'date', time:number} | {status:'noslot'|'loggedout'|'unknown'}}
   */
  const parseCartDeadline = (html, now = new Date()) => {
    if (typeof html !== 'string') return { status: 'unknown' };
    if (isLoggedOutHtml(html)) return { status: 'loggedout' };

    const today = ymd(now);
    let latest = null;
    let sawSlot = false;
    for (const [, day, hours, minutes] of html.matchAll(CART_SLOT)) {
      sawSlot = true;
      if (day !== today) continue;
      const deadline = new Date(now);
      deadline.setHours(Number(hours), Number(minutes), 0, 0);
      if (!latest || deadline > latest) latest = deadline;
    }
    if (latest) return { status: 'date', time: latest.getTime() };
    return { status: sawSlot ? 'noslot' : 'unknown' };
  };

  // ---- site requests --------------------------------------------------------------

  const REQUEST_TIMEOUT_MS = 15000;

  /** GET a site page with the user's session; null on any failure (incl. HTTP errors). */
  const fetchHtml = async (url, timeoutMs = REQUEST_TIMEOUT_MS) => {
    try {
      const response = await fetch(url, {
        credentials: 'include',
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      });
      return response.ok ? await response.text() : null;
    } catch {
      return null;
    }
  };

  /**
   * Has an order been placed for `day`? One request, no tab.
   *
   * @param {Date} [day]
   * @returns {Promise<{status:'ordered'|'none', confident:boolean} | {status:'loggedout'|'unknown'}>}
   */
  const fetchOrderStatus = async (day = new Date()) => {
    const html = await fetchHtml(URLS.orders);
    return html === null ? { status: 'unknown' } : orderStatusOn(html, deDate(day));
  };

  // Not frozen: feature modules (BHML.vault, BHML.reminder, BHML.ui, …) attach themselves.
  return {
    ORIGIN,
    SITES,
    languageOf,
    sitePaths,
    siteUrls,
    PATHS,
    PAGE,
    URLS,
    KEYS,
    DEFAULTS,
    SYNC_PAUSED,
    SNOOZE_MIN_RANGE,
    reminderDays,
    MSG,
    CHECK,
    t,
    useMessages,
    readMessages,
    useLanguage,
    pad2,
    ymd,
    deDate,
    parseHm,
    hmToMinutes,
    minutesOfDay,
    atTimeMs,
    hhmm,
    get,
    set,
    remove,
    getOne,
    isFirefox,
    isLoggedOutHtml,
    decodeHtmlEntities,
    parseOrderHistory,
    pickupDate,
    mentionsDate,
    orderStatusOn,
    parseCartDeadline,
    fetchHtml,
    fetchOrderStatus,
  };
})();
