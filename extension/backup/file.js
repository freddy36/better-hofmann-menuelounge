/*
 * better Hofmann MenueLounge — the file that ratings and settings are exported to:
 *
 *   { app, format, exported, settings: { [storage key]: value },
 *     ratings: [{ product, rating: one of RATING in data.js, changed? }] }
 *
 * People may look into it, so times are dates.
 */

BHML.file = (() => {
  'use strict';

  const { data } = BHML;

  const APP = 'better Hofmann MenueLounge';
  const FORMAT = 1; // to be raised when earlier versions could no longer read the file

  /**
   * @param {object} stored from chrome.storage.local: ratings and settings
   * @param {Date} [now]
   * @returns {object} what goes into the file; ratings that have been removed do not
   */
  const write = (stored, now = new Date()) => ({
    app: APP,
    format: FORMAT,
    exported: now.toISOString(),
    settings: data.currentSettings(stored),
    ratings: Object.entries(data.fromStorage(stored).ratings)
      .filter(([, [rating]]) => rating !== null)
      .map(([product, [rating, time]]) => ({
        product,
        rating,
        // JSON leaves out what is undefined.
        changed: time > 0 ? new Date(time * 1000).toISOString() : undefined,
      })),
  });

  /**
   * Reads a file. Anyone may have edited it, so nothing in it is taken for granted.
   * @param {string} text
   * @param {number} [now] epoch ms
   * @returns {{ratings: object, settings: object, unreadable: number} | {error: 'notOurs'|'newer'}}
   */
  const read = (text, now = Date.now()) => {
    let file = null;
    try {
      file = JSON.parse(text);
    } catch {
      // not ours, see below
    }
    if (file?.app !== APP || !Number.isInteger(file.format) || !Array.isArray(file.ratings)) {
      return { error: 'notOurs' };
    }
    if (file.format > FORMAT) return { error: 'newer' };

    const textOf = (value) => (typeof value === 'string' ? value : '');
    const entries = file.ratings.map((line) => {
      const changed = Math.min(Date.parse(textOf(line?.changed)), now);
      const time = changed > 0 ? Math.floor(changed / 1000) : 0;
      // `null` would stand for a removed rating, but those are not in the file.
      return [textOf(line?.product), [line?.rating ?? undefined, time]];
    });
    const { ratings } = data.cleanCopy({ ratings: Object.fromEntries(entries) });
    return {
      ratings,
      settings: data.cleanSettings(file.settings),
      unreadable: entries.length - Object.keys(ratings).length,
    };
  };

  /**
   * Adds the ratings of a file. None is ever removed by that; if a product has been rated here
   * and in the file, the later rating counts. One that was removed here comes back: that is
   * what a backup is for.
   * @param {object} ratings changed in place
   * @param {object} fromFile the ratings from read()
   * @returns {{added: number, changed: number, unchanged: number}}
   */
  const addRatings = (ratings, fromFile) => {
    const result = { added: 0, changed: 0, unchanged: 0 };
    for (const [productId, [rating, time]] of Object.entries(fromFile)) {
      const current = data.ratingOf(ratings, productId);
      if (current === null) {
        ratings[productId] = data.newRating(ratings, productId, rating, time);
        result.added++;
      } else if (current !== rating && time > ratings[productId][1]) {
        ratings[productId] = [rating, time];
        result.changed++;
      } else {
        result.unchanged++;
      }
    }
    return result;
  };

  return { write, read, addRatings };
})();
