/*
 * The small part of IndexedDB that background/vault.js uses, in memory.
 * (The real thing is exercised by the end-to-end tests.)
 */

export const createIndexedDB = () => {
  /** @type {Map<string, Map<string, Map<unknown, unknown>>>} database → store → records */
  const databases = new Map();

  const transaction = (stores, storeName) => {
    const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
    const records = stores.get(storeName);
    const operation = (run) => {
      const request = { result: undefined, error: null };
      queueMicrotask(() => {
        request.result = run();
        setTimeout(() => tx.oncomplete?.({ target: tx }), 0);
      });
      return request;
    };
    tx.objectStore = () => ({
      get: (key) => operation(() => records.get(key)),
      put: (value, key) => operation(() => void records.set(key, value)),
      delete: (key) => operation(() => void records.delete(key)),
    });
    return tx;
  };

  return {
    databases,
    open(name) {
      const request = { result: undefined, error: null };
      queueMicrotask(() => {
        const isNew = !databases.has(name);
        if (isNew) databases.set(name, new Map());
        const stores = databases.get(name);
        request.result = {
          createObjectStore: (storeName) => void stores.set(storeName, new Map()),
          transaction: (storeName) => transaction(stores, storeName),
          close() {},
        };
        if (isNew) request.onupgradeneeded?.({ target: request });
        request.onsuccess?.({ target: request });
      });
      return request;
    },
  };
};
