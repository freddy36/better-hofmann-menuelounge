/*
 * A minimal in-memory `chrome` for unit tests: storage.local and storage.sync
 * (with onChanged), i18n (reading the real German messages), runtime messaging,
 * alarms, notifications and tabs. Everything it records is exposed for assertions.
 */

import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const table = (language) =>
  JSON.parse(
    readFileSync(
      new URL(`../../extension/_locales/${language}/messages.json`, import.meta.url),
      'utf8',
    ),
  );
export const TABLES = Object.freeze({ de: table('de'), en: table('en') });
const MANIFEST = JSON.parse(
  readFileSync(new URL('../../extension/manifest.json', import.meta.url), 'utf8'),
);
const MESSAGES = TABLES.de;

/** chrome.i18n.getMessage for the default (German) locale. */
export const getMessage = (key, substitutions = []) => {
  const entry = MESSAGES[key];
  if (!entry) return '';
  let text = entry.message;
  for (const [name, { content }] of Object.entries(entry.placeholders ?? {})) {
    const value = content.replace(/\$(\d)/g, (_, n) => [substitutions].flat()[n - 1] ?? '');
    text = text.replace(new RegExp(`\\$${name}\\$`, 'gi'), () => value);
  }
  return text.replaceAll('$$', '$');
};

const event = () => {
  const listeners = [];
  return {
    listeners,
    addListener: (listener) => listeners.push(listener),
    emit: (...args) => listeners.map((listener) => listener(...args)),
  };
};

/** What chrome.storage makes of a value: JSON, in which `undefined` gets lost. */
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** The limits of storage.sync, with the error messages of Chrome. */
const checkSyncQuota = (data) => {
  const sizes = Object.entries(data).map(
    ([key, value]) => key.length + JSON.stringify(value).length,
  );
  if (sizes.some((size) => size > 8192)) {
    throw new Error('Resource::kQuotaBytesPerItem quota exceeded');
  }
  if (sizes.length > 512) throw new Error('Resource::kMaxItems quota exceeded');
  if (sizes.reduce((sum, size) => sum + size, 0) > 102400) {
    throw new Error('Resource::kQuotaBytes quota exceeded');
  }
};

/**
 * One storage area. Like the real one, it writes all or nothing and only reports
 * what has really changed.
 */
const storageArea = ({ name, data, changed, checkQuota, latency }) => {
  let deliveries = Promise.resolve();
  const report = (changes) => {
    if (Object.keys(changes).length === 0) return;
    if (!latency) changed.emit(changes, name);
    else deliveries = deliveries.then(latency).then(() => void changed.emit(changes, name));
  };

  const area = {
    async get(keys) {
      if (keys === null || keys === undefined) return clone(data);
      const wanted =
        typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      const result = Array.isArray(keys) || typeof keys === 'string' ? {} : clone(keys);
      for (const key of wanted) if (Object.hasOwn(data, key)) result[key] = clone(data[key]);
      return result;
    },
    async set(items) {
      const next = clone(items);
      checkQuota?.({ ...data, ...next });
      const changes = {};
      for (const [key, newValue] of Object.entries(next)) {
        if (!Object.hasOwn(data, key)) changes[key] = { newValue };
        else if (!isDeepStrictEqual(data[key], newValue)) {
          changes[key] = { oldValue: data[key], newValue };
        }
        data[key] = newValue;
      }
      report(clone(changes));
    },
    async remove(keys) {
      const changes = {};
      for (const key of [keys].flat()) {
        if (!Object.hasOwn(data, key)) continue;
        changes[key] = { oldValue: data[key] };
        delete data[key];
      }
      report(changes);
    },
  };
  if (!latency) return area;
  return Object.fromEntries(
    Object.entries(area).map(([method, run]) => [
      method,
      async (argument) => {
        await latency();
        const result = await run(argument);
        await latency();
        return result;
      },
    ]),
  );
};

/**
 * @param {object} [options]
 * @param {object} [options.storage] initial content of storage.local
 * @param {object} [options.synced] initial content of storage.sync
 * @param {(message: object) => unknown} [options.onSendMessage]
 * @param {() => Promise<void>} [options.latency] waited for before and after everything storage
 *   does, so that a test can make several writers get in each other's way
 */
export const createChrome = ({ storage = {}, synced = {}, onSendMessage, latency } = {}) => {
  const data = clone(storage);
  const syncData = clone(synced);
  const storageChanged = event();
  const local = storageArea({ name: 'local', data, changed: storageChanged, latency });
  const sync = storageArea({
    name: 'sync',
    data: syncData,
    changed: storageChanged,
    checkQuota: checkSyncQuota,
    latency,
  });

  const notifications = {
    shown: new Map(),
    cleared: [],
    onClicked: event(),
    onButtonClicked: event(),
  };
  notifications.create = (id, options, callback) => {
    notifications.shown.set(id, options);
    callback?.(id);
  };
  notifications.clear = (id, callback) => {
    notifications.cleared.push(id);
    callback?.(notifications.shown.delete(id));
  };

  const alarms = { created: new Map(), onAlarm: event() };
  alarms.get = async (name) => alarms.created.get(name);
  alarms.create = async (name, info) => void alarms.created.set(name, { name, ...info });

  const tabs = { created: [], create: async (properties) => void tabs.created.push(properties) };

  const runtime = {
    id: 'bhml-test-extension-id',
    lastError: undefined,
    getURL: (path) => `chrome-extension://bhml-test-extension-id/${path}`,
    getManifest: () => structuredClone(MANIFEST),
    reloads: 0,
    reload: () => void runtime.reloads++,
    sent: [],
    sendMessage: async (message) => {
      runtime.sent.push(message);
      return onSendMessage ? onSendMessage(message) : undefined;
    },
    onMessage: event(),
    onInstalled: event(),
    onStartup: event(),
  };

  return {
    data,
    syncData,
    chrome: {
      storage: { local, sync, onChanged: storageChanged },
      i18n: { getMessage },
      runtime,
      alarms,
      notifications,
      tabs,
    },
  };
};
