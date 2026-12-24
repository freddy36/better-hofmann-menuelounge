import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createChrome } from '../helpers/chrome-mock.js';
import { createIndexedDB } from '../helpers/fake-indexeddb.js';
import { loadScripts, plain } from '../helpers/load.js';

const USER = 'test.nutzer@example.com';
const PASS = 'correct horse battery staple';

const setUp = (storage = {}) => {
  const mock = createChrome({ storage });
  const indexedDB = createIndexedDB();
  const { BHML } = loadScripts({ chrome: mock.chrome, indexedDB }, [
    'shared.js',
    'background/vault.js',
  ]);
  return { vault: BHML.vault, data: mock.data, indexedDB };
};

describe('credential vault', () => {
  test('stores credentials encrypted and gives them back', async () => {
    const { vault, data } = setUp();
    await vault.save(USER, PASS);

    assert.deepEqual(Object.keys(data.credsEnc).sort(), ['data', 'iv', 'v']);
    assert.equal(data.credsConsent, 'granted');
    const everythingStored = JSON.stringify(data);
    assert.ok(!everythingStored.includes(PASS), 'the password must not be stored in plain text');
    assert.ok(!everythingStored.includes(USER), 'the login must not be stored in plain text');
    assert.ok(!everythingStored.includes(btoa(PASS)), 'nor merely base64-encoded');

    assert.deepEqual(plain(await vault.load()), { user: USER, pass: PASS });
  });

  test('uses a fresh IV for every save', async () => {
    const { vault, data } = setUp();
    await vault.save(USER, PASS);
    const first = { ...data.credsEnc };
    await vault.save(USER, PASS);
    assert.notEqual(data.credsEnc.iv, first.iv);
    assert.notEqual(data.credsEnc.data, first.data);
  });

  test('keeps the key non-extractable', async () => {
    const { vault, indexedDB } = setUp();
    await vault.save(USER, PASS);
    const key = indexedDB.databases.get('bhml').get('keys').get('credentials');
    assert.equal(key.extractable, false);
    assert.equal(key.algorithm.name, 'AES-GCM');
    assert.equal(key.algorithm.length, 256);
  });

  test('rejects incomplete credentials', async () => {
    const { vault, data } = setUp();
    await assert.rejects(vault.save('', PASS), { name: 'TypeError' });
    await assert.rejects(vault.save(USER, undefined), { name: 'TypeError' });
    assert.equal(data.credsEnc, undefined);
  });

  test('clear() removes everything and asks again next time', async () => {
    const { vault, data, indexedDB } = setUp();
    await vault.save(USER, PASS);
    await vault.clear();
    assert.equal(data.credsEnc, undefined);
    assert.equal(data.credsConsent, 'ask');
    assert.equal(indexedDB.databases.get('bhml').get('keys').size, 0);
    assert.equal(await vault.load(), null);
  });

  test('load() is null when nothing is stored', async () => {
    assert.equal(await setUp().vault.load(), null);
  });

  test('migrates plain-text credentials of earlier versions', async () => {
    const { vault, data } = setUp({ user: USER, pass: PASS, credsConsent: 'granted' });
    assert.deepEqual(plain(await vault.load()), { user: USER, pass: PASS });
    assert.equal(data.user, undefined);
    assert.equal(data.pass, undefined);
    assert.ok(data.credsEnc);
    assert.ok(!JSON.stringify(data).includes(PASS));
  });

  test('drops an unusable plain-text leftover', async () => {
    const { vault, data } = setUp({ user: USER });
    assert.equal(await vault.migrateLegacy(), false);
    assert.equal(data.user, undefined);
    assert.equal(data.credsEnc, undefined);
  });

  test('starts over when the key is gone', async () => {
    const { vault, data, indexedDB } = setUp();
    await vault.save(USER, PASS);
    indexedDB.databases.get('bhml').get('keys').clear();
    assert.equal(await vault.load(), null);
    assert.equal(data.credsEnc, undefined);
    assert.equal(data.credsConsent, 'ask');
  });

  test('starts over when the stored data was tampered with', async () => {
    const { vault, data } = setUp();
    await vault.save(USER, PASS);
    const bytes = Buffer.from(data.credsEnc.data, 'base64');
    bytes[0] ^= 0xff;
    data.credsEnc.data = bytes.toString('base64');
    assert.equal(await vault.load(), null);
    assert.equal(data.credsEnc, undefined);
  });
});
