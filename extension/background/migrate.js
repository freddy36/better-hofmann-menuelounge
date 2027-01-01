/*
 * better Hofmann MenueLounge — data of earlier versions (service worker only).
 *
 * TO BE REMOVED after February 1, 2027, when every browser should have the update.
 * Nothing else in the extension knows about old data. What has to go:
 *   - this file, test/unit/migrate.test.js and the line about it in README.md
 *   - in background.js: the import, and everything about `upToDate`, which leaves
 *     `chrome.storage.onChanged.addListener(BHML.sync.onChanged)` and `BHML.sync.run()`
 */

BHML.migrate = (() => {
  'use strict';

  const K = BHML.KEYS;
  const { data } = BHML;

  /** Storage keys that only earlier versions used. */
  const OLD = Object.freeze({
    user: 'user', // login in plain text, up to 3.5.4
    pass: 'pass',
    doneDate: 'doneDate',
    lastNotifPersistent: 'lastNotifPersistent',
    enabled: 'enabled', // now reminderEnabled
    nameToId: 'nameToId', // both languages in one table; now productIds, which fills up by itself
  });

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /**
   * Up to 3.9.0, a rating was { r: 'good'|'neutral'|'bad', name: of the dish }, stored under
   * the product ID or, if that was not known, even under the name. The latter go to the ID that
   * the old table of names has for them. The few it does not know are dropped.
   */
  const ratings = (stored) => {
    const ids = new Map(Object.entries(stored[OLD.nameToId] ?? {}));
    const entries = Object.entries(stored[K.ratings] ?? {}).map(([key, entry]) => [
      key,
      Array.isArray(entry) ? entry : [data.RATING[entry.r], 0],
    ]);
    const byName = entries
      .filter(([key]) => ids.has(key))
      .map(([name, entry]) => [ids.get(name), entry]);
    const byId = entries.filter(([key]) => data.isProductId(key));
    const updated = Object.fromEntries([...byName, ...byId]); // of two, the one by ID counts
    return same(updated, stored[K.ratings] ?? {}) ? {} : { [K.ratings]: updated };
  };

  /**
   * Up to 3.9.0, settings had no time, and the defaults were stored like settings the user had
   * chosen. A value that differs from the default must have been chosen, some time ago.
   */
  const settings = (stored) => {
    const values = { [K.reminderEnabled]: stored[OLD.enabled], ...stored };
    const chosen = data.SETTINGS.filter(
      (key) =>
        values[key] !== undefined &&
        !Object.hasOwn(stored[K.settingsChanged] ?? {}, key) &&
        !same(values[key], BHML.DEFAULTS[key]),
    );
    if (chosen.length === 0) return {};
    return {
      ...Object.fromEntries(chosen.map((key) => [key, values[key]])),
      [K.settingsChanged]: {
        ...Object.fromEntries(chosen.map((key) => [key, 0])),
        ...stored[K.settingsChanged],
      },
    };
  };

  /** Encrypts a login that was stored in plain text. */
  const login = async ({ [OLD.user]: user, [OLD.pass]: pass }) => {
    const isText = (value) => typeof value === 'string' && value !== '';
    if (isText(user) && isText(pass)) await BHML.vault.save(user, pass);
  };

  /** Brings everything up to date. */
  const run = async () => {
    const oldKeys = Object.values(OLD);
    const stored = await BHML.get([...oldKeys, K.ratings, K.settingsChanged, ...data.SETTINGS]);
    const update = { ...ratings(stored), ...settings(stored) };
    if (Object.keys(update).length > 0) await BHML.set(update);
    await login(stored);
    if (oldKeys.some((key) => Object.hasOwn(stored, key))) await BHML.remove(oldKeys);
  };

  return { run };
})();
