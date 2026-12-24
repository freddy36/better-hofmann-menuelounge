/*
 * better Hofmann MenueLounge — credential vault (service worker only).
 *
 * The optional auto-login needs the user's site credentials. They are kept in
 * chrome.storage.local as AES-GCM ciphertext; the key is a non-extractable
 * CryptoKey that lives in the extension's own IndexedDB and never leaves the
 * browser profile. Only this module (running in the extension origin) can
 * decrypt, so content scripts ask the service worker when they need the values.
 *
 * This keeps the password out of plain-text storage and out of every page the
 * content script runs on. It is not a defence against someone who controls the
 * unlocked browser profile itself.
 */

BHML.vault = (() => {
  'use strict';

  const K = BHML.KEYS;
  const LEGACY = BHML.LEGACY_KEYS;

  const DB_NAME = 'bhml';
  const STORE = 'keys';
  const KEY_ID = 'credentials';
  const ALGORITHM = 'AES-GCM';
  const FORMAT_VERSION = 1;

  // ---- IndexedDB (holds the CryptoKey) -----------------------------------------

  const openDb = () =>
    new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

  /** Runs one request against the key store; resolves with its result once committed. */
  const withStore = async (mode, run) => {
    const db = await openDb();
    try {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error ?? request.error);
      });
      return request.result;
    } finally {
      db.close();
    }
  };

  const readKey = () => withStore('readonly', (store) => store.get(KEY_ID));

  const createKey = async () => {
    const key = await crypto.subtle.generateKey({ name: ALGORITHM, length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await withStore('readwrite', (store) => store.put(key, KEY_ID));
    return key;
  };

  // ---- encoding helpers -------------------------------------------------------------

  const toBase64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
  const fromBase64 = (text) => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));

  // ---- public API ---------------------------------------------------------------------

  /** Encrypts and stores the credentials; also records the user's consent. */
  const save = async (user, pass) => {
    if (typeof user !== 'string' || typeof pass !== 'string' || !user || !pass) {
      throw new TypeError('user and pass must be non-empty strings');
    }
    const key = (await readKey()) ?? (await createKey());
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify({ user, pass }));
    const data = await crypto.subtle.encrypt({ name: ALGORITHM, iv }, key, plaintext);
    await BHML.set({
      [K.credentials]: { v: FORMAT_VERSION, iv: toBase64(iv), data: toBase64(data) },
      [K.credsConsent]: 'granted',
    });
    await BHML.remove([LEGACY.user, LEGACY.pass]);
  };

  /** Deletes the stored credentials and their key; the user is asked again next time. */
  const clear = async () => {
    await BHML.remove([K.credentials, LEGACY.user, LEGACY.pass]);
    await BHML.set({ [K.credsConsent]: 'ask' });
    await withStore('readwrite', (store) => store.delete(KEY_ID)).catch(() => {});
  };

  /** Re-encrypts credentials that versions ≤ 3.5.4 stored as plain text. */
  const migrateLegacy = async () => {
    const legacy = await BHML.get([LEGACY.user, LEGACY.pass]);
    const user = legacy[LEGACY.user];
    const pass = legacy[LEGACY.pass];
    if (user === undefined && pass === undefined) return false;
    if (typeof user === 'string' && typeof pass === 'string' && user && pass) {
      await save(user, pass); // also removes the plain-text keys
      return true;
    }
    await BHML.remove([LEGACY.user, LEGACY.pass]); // incomplete pair: unusable
    return false;
  };

  /**
   * Decrypts the stored credentials.
   * @returns {Promise<{user:string, pass:string} | null>} null when none are stored
   */
  const load = async () => {
    await migrateLegacy();
    const blob = await BHML.getOne(K.credentials, null);
    if (!blob) return null;
    try {
      const key = await readKey();
      if (!key || blob.v !== FORMAT_VERSION) throw new Error('missing key or unknown format');
      const plaintext = await crypto.subtle.decrypt(
        { name: ALGORITHM, iv: fromBase64(blob.iv) },
        key,
        fromBase64(blob.data),
      );
      const { user, pass } = JSON.parse(new TextDecoder().decode(plaintext));
      return { user, pass };
    } catch {
      // Key lost or data damaged: nothing usable is left, so start over cleanly.
      await clear();
      return null;
    }
  };

  return { save, load, clear, migrateLegacy };
})();
