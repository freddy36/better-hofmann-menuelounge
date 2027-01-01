/*
 * better Hofmann MenueLounge — the user's own data: ratings and settings.
 *
 * Everything that may leave this browser, through the browser's sync
 * (background/sync.js) or as a file (backup/file.js), is changed, merged and
 * checked here. The login is deliberately not part of it.
 *
 * Loaded by every extension context and free of DOM and chrome.* calls.
 *
 * A rating or setting is an entry [value, time]. The time is that of the user's
 * last change, in seconds since 1970, or 0 if it is older than version 3.10.0,
 * which introduced it. Where two browsers disagree, the later change counts,
 * entry by entry. That is also why a removed rating stays behind as [null, time]:
 * nothing else tells "removed" from "not known here yet".
 *
 * A "copy" is the data in the form all of this works on, wherever it comes from:
 *   ratings   { [product ID]: [one of RATING or null, time] }
 *   settings  { [storage key]: [value, time] }, only those the user has changed
 */

BHML.data = (() => {
  'use strict';

  const K = BHML.KEYS;

  const own = (map, key) => (map && key && Object.hasOwn(map, key) ? map[key] : undefined);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isEmpty = (map) => Object.keys(map).length === 0;
  const pick = (map, test) =>
    Object.fromEntries(Object.entries(map ?? {}).filter(([key, value]) => test(key, value)));

  const inSeconds = (ms) => Math.floor(ms / 1000);
  const timeOf = (entry) => entry?.[1] ?? 0;
  const isTime = (time) => Number.isSafeInteger(time) && time >= 0;
  /**
   * The time of a change: now, but always later than that of the entry it replaces. It matters
   * for two clicks within a second, and if the entry is from a browser whose clock is ahead.
   */
  const timeAfter = (now, time = 0) => Math.max(now, time + 1);

  // ---- ratings ---------------------------------------------------------------------------

  /** The numbers are part of the stored and synced data: never give them another meaning. */
  const RATING = Object.freeze({ good: 1, neutral: 0, bad: -1 });

  const isProductId = (text) => /^\d{3,40}$/.test(text);

  const isRating = (key, entry) =>
    isProductId(key) &&
    Array.isArray(entry) &&
    (entry[0] === null || Object.values(RATING).includes(entry[0])) &&
    isTime(entry[1]);

  /** @returns {number|null} one of RATING, or null if there is none */
  const ratingOf = (ratings, productId) => own(ratings, productId)?.[0] ?? null;

  /**
   * The entry for a click on a rating (or, with `null`, for its removal).
   * @param {object} ratings the ratings as the user saw them when clicking
   */
  const newRating = (ratings, productId, rating, now = inSeconds(Date.now())) => [
    rating,
    timeAfter(now, timeOf(own(ratings, productId))),
  ];

  // ---- settings ------------------------------------------------------------------------------

  const cleanTime = (value) => {
    const time = typeof value === 'string' ? BHML.parseHm(value) : null;
    return time ? time.map(BHML.pad2).join(':') : undefined;
  };

  /** The settings, each with what makes a valid value of it out of any (or undefined). */
  const CLEAN = Object.freeze({
    [K.reminderEnabled]: (value) => (typeof value === 'boolean' ? value : undefined),
    [K.reminderDays]: (value) => {
      const days = Array.isArray(value) ? BHML.reminderDays(value) : [];
      return days.length > 0 ? days : undefined;
    },
    [K.notifyAfter]: cleanTime,
    [K.snoozeMin]: (value) => {
      const { min, max } = BHML.SNOOZE_MIN_RANGE;
      return Number.isInteger(value) && value >= min && value <= max ? value : undefined;
    },
    [K.fallbackDeadline]: cleanTime,
  });
  const SETTINGS = Object.freeze(Object.keys(CLEAN));

  /** The valid ones among these values. */
  const cleanSettings = (values) =>
    pick(
      Object.fromEntries(SETTINGS.map((key) => [key, CLEAN[key](own(values, key))])),
      (key, value) => value !== undefined,
    );

  /** The settings that apply: what is stored, and the defaults for the rest. */
  const currentSettings = (stored) => ({
    ...cleanSettings(BHML.DEFAULTS),
    ...cleanSettings(stored),
  });

  /**
   * What to store when the user changes these settings: the values that are
   * really new, and when that was.
   */
  const changeSettings = (stored, values, now = inSeconds(Date.now())) => {
    const current = currentSettings(stored);
    const changed = pick(values, (key, value) => !same(value, current[key]));
    if (isEmpty(changed)) return {};
    const times = { ...stored[K.settingsChanged] };
    for (const key of Object.keys(changed)) times[key] = timeAfter(now, own(times, key));
    return { ...changed, [K.settingsChanged]: times };
  };

  // ---- copies ------------------------------------------------------------------------------------

  /** Makes a copy out of anything that looks like one; what makes no sense is left out. */
  const cleanCopy = ({ ratings, settings }) => ({
    ratings: pick(ratings, isRating),
    settings: pick(
      Object.fromEntries(
        SETTINGS.map((key) => {
          const entry = own(settings, key);
          return [key, [CLEAN[key](entry?.[0]), entry?.[1]]];
        }),
      ),
      (key, [value, time]) => value !== undefined && isTime(time),
    ),
  });

  /** The copy in chrome.storage.local (or in a part of it). */
  const fromStorage = (stored) =>
    cleanCopy({
      ratings: stored[K.ratings],
      settings: Object.fromEntries(
        SETTINGS.map((key) => [key, [stored[key], own(stored[K.settingsChanged], key)]]),
      ),
    });

  /** What to store in chrome.storage.local so that `news` is added to what is `stored` there. */
  const toStorage = (news, stored) => {
    const settings = Object.entries(news.settings);
    return {
      ...(isEmpty(news.ratings) ? {} : { [K.ratings]: { ...stored[K.ratings], ...news.ratings } }),
      ...Object.fromEntries(settings.map(([key, [value]]) => [key, value])),
      ...(settings.length === 0
        ? {}
        : {
            [K.settingsChanged]: {
              ...stored[K.settingsChanged],
              ...Object.fromEntries(settings.map(([key, [, time]]) => [key, time])),
            },
          }),
    };
  };

  /**
   * Which of two entries counts? The later change. Two of the very same age are told apart by
   * their value: which one wins does not matter, only that all browsers pick the same one.
   * (Except that something beats nothing, that is, a rating its removal.)
   */
  const rank = ([value]) => (value === null ? '' : JSON.stringify(value));
  const counts = (entry, other) =>
    other === undefined ||
    (timeOf(entry) === timeOf(other) ? rank(entry) > rank(other) : timeOf(entry) > timeOf(other));

  /** Adds an entry to a map, unless the map has one that counts more. */
  const addEntry = (map, key, entry) => {
    if (counts(entry, own(map, key))) map[key] = entry;
  };

  const mergeEntries = (maps) => {
    const merged = {};
    for (const map of maps) {
      for (const [key, entry] of Object.entries(map)) addEntry(merged, key, entry);
    }
    return merged;
  };

  /** Brings copies together. The result does not depend on their order, or on repetitions. */
  const merge = (...copies) => ({
    ratings: mergeEntries(copies.map(({ ratings }) => ratings)),
    settings: mergeEntries(copies.map(({ settings }) => settings)),
  });

  /** What of a merged copy is new to `known`, one of the copies that went into it. */
  const newsFor = (known, merged) => ({
    ratings: pick(merged.ratings, (key, entry) => counts(entry, own(known.ratings, key))),
    settings: pick(merged.settings, (key, entry) => counts(entry, own(known.settings, key))),
  });

  const hasNews = ({ ratings, settings }) => !isEmpty(ratings) || !isEmpty(settings);

  return {
    RATING,
    SETTINGS,
    isProductId,
    ratingOf,
    newRating,
    cleanSettings,
    currentSettings,
    changeSettings,
    cleanCopy,
    fromStorage,
    toStorage,
    addEntry,
    merge,
    newsFor,
    hasNews,
  };
})();
