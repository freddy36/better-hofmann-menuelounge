/*
 * better Hofmann MenueLounge — sync through the browser (service worker only).
 *
 * Keeps ratings and settings the same in all browsers of the user. The browser
 * does the transport: whatever is in chrome.storage.sync travels with the
 * account the user is signed in to (Chrome: Google, Edge: Microsoft), provided
 * that extensions are synced there; if not, it just stays on this device. There
 * is no server of the extension, and no way to tell which of the two it is.
 *
 * chrome.storage.local remains the complete copy this browser works with. One
 * run reads both, merges them (data.js: the later change counts, entry by
 * entry) and writes to each side what is new to it. So a run is right at any
 * time and any number of times, and it repairs what the browser's sync does by
 * itself: it knows nothing but whole items, the last one written wins, and when
 * the extension is uninstalled in one browser, the data disappear from all.
 */

BHML.sync = (() => {
  'use strict';

  const K = BHML.KEYS;
  const { data } = BHML;

  // ---- the data in chrome.storage.sync ------------------------------------------------
  // An item there may have 8 KB, all of them together 100 KB, and there may be 512. So
  // many ratings share an item, and they are spread evenly over a fixed number of them:
  //   "format"                     see below
  //   "settings"                   { [storage key]: [value, time] }
  //   "ratings.0" … "ratings.31"   { [product ID]: [rating, time] }
  // See data.js for the values and docs/sync-example.json for an example.

  /**
   * The user's browsers do not all get a new version of the extension at the same time.
   * New items and new settings are no problem: a version leaves alone what it does not know.
   * For any other change, such as a new kind of rating, raise this number. A version that
   * finds a higher number than its own stops syncing until it has been updated. Also give
   * new names to items whose meaning changes, because items may arrive one by one.
   */
  const FORMAT = 1;
  const FORMAT_ITEM = 'format';

  const SETTINGS_ITEM = 'settings';
  const RATINGS_ITEM = 'ratings.';
  const RATINGS_ITEMS = 32;

  /**
   * The item a rating belongs in. (When reading, it may be in any.) The factor spreads product
   * IDs that differ only in the last digits well; with the usual 31, some items get 2.5 times
   * as many as others, which is about what an item can take when all of them are full.
   */
  const itemFor = (productId) => {
    let hash = 0;
    for (const digit of productId) hash = (hash * 1009 + digit.charCodeAt(0)) % 1_000_003;
    return `${RATINGS_ITEM}${hash % RATINGS_ITEMS}`;
  };

  /** The copy (see data.js) that these items hold. */
  const fromItems = (items) =>
    data.merge(
      data.cleanCopy({ settings: items[SETTINGS_ITEM] }),
      ...Object.keys(items)
        .filter((item) => item.startsWith(RATINGS_ITEM))
        .map((item) => data.cleanCopy({ ratings: items[item] })),
    );

  /** The items to write so that they hold `news` as well; everything else in them stays. */
  const toItems = (news, items) => {
    const changed = {};
    const put = (item, key, entry) => {
      changed[item] ??= { ...items[item] };
      changed[item][key] = entry;
    };
    for (const [key, entry] of Object.entries(news.settings)) put(SETTINGS_ITEM, key, entry);
    for (const [productId, entry] of Object.entries(news.ratings)) {
      put(itemFor(productId), productId, entry);
    }
    if (items[FORMAT_ITEM] === undefined) changed[FORMAT_ITEM] = FORMAT;
    return changed;
  };

  // ---- one run ------------------------------------------------------------------------------

  const LOCAL_KEYS = [K.ratings, K.settingsChanged, ...data.SETTINGS];

  /** Copies seen in change events since the last run, see onChanged(). */
  let seen = [];

  const bringTogether = async () => {
    const alsoSeen = seen;
    seen = [];
    const stored = await BHML.get([...LOCAL_KEYS, K.syncEnabled, K.syncError]);
    if (stored[K.syncEnabled] === false) return;

    const items = await chrome.storage.sync.get(null);
    if (items[FORMAT_ITEM] > FORMAT) {
      await BHML.set({ [K.syncError]: BHML.SYNC_PAUSED });
      return;
    }
    const here = data.fromStorage(stored);
    const there = fromItems(items);
    const merged = data.merge(here, there, ...alsoSeen);

    const newHere = data.newsFor(here, merged);
    if (data.hasNews(newHere)) await BHML.set(data.toStorage(newHere, stored));
    const changedItems = toItems(data.newsFor(there, merged), items);
    if (Object.keys(changedItems).length > 0) await chrome.storage.sync.set(changedItems);

    if (stored[K.syncError] !== undefined) await BHML.remove(K.syncError);
  };

  // ---- when to run -----------------------------------------------------------------------------

  let last = Promise.resolve();
  let waiting = null;

  /** Runs once the previous run is through. Whoever asks in the meantime shares that run. */
  const run = () => {
    if (!waiting) {
      waiting = last.then(() => {
        waiting = null;
        return bringTogether();
      });
      last = waiting.catch(async (error) => {
        // Nothing is lost (this browser has everything), and the next run tries again.
        console.warn('[bHML] sync', error);
        await BHML.set({ [K.syncError]: String(error?.message ?? error) }).catch(() => {});
      });
    }
    return last;
  };

  /**
   * For chrome.storage.onChanged: something changed here or came from another browser.
   *
   * Neither storage can be locked between reading and writing, so two writers
   * (a tab and this worker, or this worker and the browser's sync) can overwrite
   * each other. What they wrote is in the events, though, before and after; with
   * that merged in, nothing gets lost.
   */
  const onChanged = (changes, area) => {
    const isSync = area === 'sync';
    const isLocal =
      area === 'local' && [...LOCAL_KEYS, K.syncEnabled].some((key) => Object.hasOwn(changes, key));
    if (!isSync && !isLocal) return;
    const toCopy = isSync ? fromItems : data.fromStorage;
    for (const side of ['oldValue', 'newValue']) {
      const values = Object.entries(changes).map(([key, change]) => [key, change[side]]);
      seen.push(toCopy(Object.fromEntries(values)));
    }
    run();
  };

  return { run, onChanged };
})();
