/*
 * A minimal in-memory `chrome` for unit tests: storage.local (with onChanged),
 * i18n (reading the real German messages), runtime messaging, alarms,
 * notifications and tabs. Everything it records is exposed for assertions.
 */

import { readFileSync } from 'node:fs';

const table = (language) =>
  JSON.parse(
    readFileSync(
      new URL(`../../extension/_locales/${language}/messages.json`, import.meta.url),
      'utf8',
    ),
  );
export const TABLES = Object.freeze({ de: table('de'), en: table('en') });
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

/**
 * @param {{storage?: object, onSendMessage?: (message: object) => unknown}} [options]
 */
export const createChrome = ({ storage = {}, onSendMessage } = {}) => {
  const data = structuredClone(storage);
  const storageChanged = event();
  const clone = (value) => (value === undefined ? undefined : structuredClone(value));

  const local = {
    async get(keys) {
      if (keys === null || keys === undefined) return clone(data);
      const wanted =
        typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      const result = Array.isArray(keys) || typeof keys === 'string' ? {} : clone(keys);
      for (const key of wanted) if (Object.hasOwn(data, key)) result[key] = clone(data[key]);
      return result;
    },
    async set(items) {
      const changes = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: clone(data[key]), newValue: clone(value) };
        data[key] = clone(value);
      }
      storageChanged.emit(changes, 'local');
    },
    async remove(keys) {
      const changes = {};
      for (const key of [keys].flat()) {
        if (!Object.hasOwn(data, key)) continue;
        changes[key] = { oldValue: clone(data[key]) };
        delete data[key];
      }
      if (Object.keys(changes).length > 0) storageChanged.emit(changes, 'local');
    },
  };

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
    getManifest: () => ({ version: '0.0.0-test' }),
    sent: [],
    sendMessage: async (message) => {
      runtime.sent.push(message);
      // The one message the mock answers by itself: the worker's language tables.
      if (message.type === 'i18n:messages') return { ok: true, result: TABLES[message.language] };
      return onSendMessage ? onSendMessage(message) : undefined;
    },
    onMessage: event(),
    onInstalled: event(),
    onStartup: event(),
  };

  return {
    data,
    chrome: {
      storage: { local, onChanged: storageChanged },
      i18n: { getMessage },
      runtime,
      alarms,
      notifications,
      tabs,
    },
  };
};
