import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import { closeAllPages, openPage, sleep } from '../helpers/dom.js';
import { catalogPage, homePage, loginPage } from '../helpers/site.js';

afterEach(closeAllPages);

const SITE = 'https://menuelounge.com';
const URLS = {
  home: `${SITE}/de_DE/`,
  catalog: `${SITE}/de_DE/Betriebsverpflegung/c/10000`,
  login: `${SITE}/de_DE/login`,
  loginError: `${SITE}/de_DE/login?error=true`,
};
const CREDENTIALS = { user: 'test.nutzer@example.com', pass: 'geheim-123' };
const STORED = { credsEnc: { v: 1, iv: 'aXY=', data: 'ZGF0YQ==' }, credsConsent: 'granted' };

const FLAG = {
  openCatalog: 'bhml:open-catalog-after-login',
  tried: 'bhml:auto-login-tried',
  sentToLogin: 'bhml:sent-to-login',
  signedOut: 'bhml:signed-out-by-user',
  sawSignedOut: 'bhml:saw-signed-out',
};

/** Plays the service worker's side of the credential messages. */
const serviceWorker =
  (credentials = CREDENTIALS) =>
  (message) => {
    if (message.type === 'credentials:load') return { ok: true, result: credentials };
    return { ok: true, result: null };
  };

/**
 * Opens the login page and counts the submits the site itself gets to see.
 * `answer` is what the user chooses in the consent dialog.
 */
const openLogin = async ({ answer, url = URLS.login, error = false, ...options } = {}) => {
  const dialogs = [];
  const view = await openPage({
    html: loginPage({ error }),
    url,
    onSendMessage: serviceWorker(),
    ...options,
    beforeMain: (BHML, window) => {
      BHML.ui.confirm = async (dialog) => {
        dialogs.push(dialog);
        return answer;
      };
      window.siteSubmits = 0;
      window.document.getElementById('loginForm').addEventListener('submit', (event) => {
        window.siteSubmits++;
        event.preventDefault(); // jsdom cannot navigate
      });
    },
  });
  const type = (user, pass) => {
    view.$('#j_username').value = user;
    view.$('#j_password').value = pass;
  };
  const submit = async () => {
    view.$('#loginForm').requestSubmit(view.$('#loginForm button[type="submit"]'));
    await sleep(30);
  };
  return { ...view, dialogs, type, submit, siteSubmits: () => view.window.siteSubmits };
};

describe('away from the login page', () => {
  test('signed out with stored credentials: goes to the login page, once per tab', async () => {
    const first = await openPage({
      html: homePage({ loggedIn: false }),
      url: URLS.home,
      storage: STORED,
    });
    assert.deepEqual(first.navigations, [URLS.login]);
    assert.equal(first.session()[FLAG.sentToLogin], '1');

    const second = await openPage({
      html: homePage({ loggedIn: false }),
      url: URLS.home,
      storage: STORED,
      session: first.session(),
    });
    assert.deepEqual(second.navigations, [], 'no redirect loop when the login did not work');
  });

  test('also with credentials an earlier version stored as plain text', async () => {
    const view = await openPage({
      html: homePage({ loggedIn: false }),
      url: URLS.home,
      storage: { user: CREDENTIALS.user, pass: CREDENTIALS.pass },
    });
    assert.deepEqual(view.navigations, [URLS.login]);
  });

  test('signed out without stored credentials: stays put', async () => {
    const view = await openPage({ html: homePage({ loggedIn: false }), url: URLS.home });
    assert.deepEqual(view.navigations, []);
  });

  test('signed in: clears the per-tab flags', async () => {
    const view = await openPage({
      html: homePage(),
      url: URLS.home,
      storage: STORED,
      session: { [FLAG.tried]: '1', [FLAG.sentToLogin]: '1', [FLAG.signedOut]: '1' },
    });
    assert.deepEqual(view.session(), {});
    assert.deepEqual(view.navigations, []);
  });

  test('after an automatic login: opens the catalog', async () => {
    const view = await openPage({
      html: homePage(),
      url: URLS.home,
      storage: STORED,
      session: { [FLAG.openCatalog]: '1', [FLAG.tried]: '1' },
    });
    assert.deepEqual(view.navigations, [URLS.catalog]);
    assert.deepEqual(view.session(), {});
  });

  test('…unless that is where the login led', async () => {
    const view = await openPage({
      html: catalogPage(),
      url: URLS.catalog,
      storage: STORED,
      session: { [FLAG.openCatalog]: '1' },
    });
    assert.deepEqual(view.navigations, []);
    assert.deepEqual(view.session(), {});
  });

  test('a deliberate "Abmelden" is respected: no automatic login afterwards', async () => {
    const signedIn = await openPage({ html: homePage(), url: URLS.home, storage: STORED });
    signedIn.click(signedIn.$('a[href="/de_DE/logout"]'));
    assert.equal(signedIn.session()[FLAG.signedOut], '1');

    const afterLogout = await openPage({
      html: homePage({ loggedIn: false }),
      url: URLS.home,
      storage: STORED,
      session: signedIn.session(),
    });
    assert.deepEqual(afterLogout.navigations, [], 'not sent to the login page');

    const loginPageVisit = await openLogin({ storage: STORED, session: afterLogout.session() });
    assert.equal(loginPageVisit.siteSubmits(), 0, 'not signed in automatically');
    assert.deepEqual(loginPageVisit.sent(), [], 'credentials are not even requested');
  });
});

describe('telling the service worker about a sign-in', () => {
  const SIGNED_IN = { type: 'session:signed-in' };

  test('a signed-out page and the login page are remembered for the tab', async () => {
    const home = await openPage({ html: homePage({ loggedIn: false }), url: URLS.home });
    assert.equal(home.session()[FLAG.sawSignedOut], '1');
    assert.deepEqual(home.sent(), []);

    const login = await openLogin();
    assert.equal(login.session()[FLAG.sawSignedOut], '1');
    assert.deepEqual(login.sent(), []);
  });

  test('the first signed-in page afterwards reports it, once', async () => {
    const first = await openPage({
      html: homePage(),
      url: URLS.home,
      session: { [FLAG.sawSignedOut]: '1' },
      onSendMessage: serviceWorker(),
    });
    assert.deepEqual(first.sent(), [SIGNED_IN]);
    assert.deepEqual(first.session(), {});

    const next = await openPage({
      html: catalogPage(),
      url: URLS.catalog,
      session: first.session(),
      onSendMessage: serviceWorker(),
    });
    assert.deepEqual(next.sent(), []);
  });

  test('a tab that was signed in all along reports nothing', async () => {
    const view = await openPage({ html: homePage(), url: URLS.home });
    assert.deepEqual(view.sent(), []);
  });

  test('without an answer the next page tries again', async () => {
    // E.g. the page right after an automatic login, which moves on to the catalog at once.
    const unanswered = await openPage({
      html: homePage(),
      url: URLS.home,
      session: { [FLAG.sawSignedOut]: '1' },
      onSendMessage: () => undefined,
    });
    assert.deepEqual(unanswered.sent(), [SIGNED_IN]);
    assert.equal(unanswered.session()[FLAG.sawSignedOut], '1');
    assert.deepEqual(unanswered.errors, []);
  });

  test('after an automatic login the report is sent before moving on to the catalog', async () => {
    const view = await openPage({
      html: homePage(),
      url: URLS.home,
      storage: STORED,
      session: { [FLAG.openCatalog]: '1', [FLAG.tried]: '1', [FLAG.sawSignedOut]: '1' },
      onSendMessage: serviceWorker(),
    });
    assert.deepEqual(view.sent(), [SIGNED_IN]);
    assert.deepEqual(view.navigations, [URLS.catalog]);
  });
});

describe('on the login page with stored credentials', () => {
  test('fills in the form and submits it once', async () => {
    const view = await openLogin({ storage: STORED });
    assert.deepEqual(view.sent(), [{ type: 'credentials:load' }]);
    assert.equal(view.$('#j_username').value, CREDENTIALS.user);
    assert.equal(view.$('#j_password').value, CREDENTIALS.pass);
    assert.equal(view.$('#_spring_security_remember_me').checked, true);
    assert.equal(view.siteSubmits(), 1);
    assert.equal(view.session()[FLAG.tried], '1');
    assert.equal(view.session()[FLAG.openCatalog], '1');
    assert.equal(view.dialogs.length, 0);
  });

  test('does not try a second time in the same tab', async () => {
    const view = await openLogin({ storage: STORED, session: { [FLAG.tried]: '1' } });
    assert.equal(view.siteSubmits(), 0);
    assert.deepEqual(view.sent(), []);
  });

  test('a rejected automatic login deletes the stale credentials and says so', async () => {
    // Up to 3.5.4 a changed password was retried silently in every new tab, forever.
    for (const variant of [{ url: URLS.loginError }, { error: true }]) {
      const view = await openLogin({
        storage: STORED,
        session: { [FLAG.tried]: '1' },
        answer: 'confirm',
        ...variant,
      });
      assert.deepEqual(view.sent(), [{ type: 'credentials:clear' }]);
      assert.match(view.toasts()[0], /Automatische Anmeldung fehlgeschlagen/);
      assert.equal(view.siteSubmits(), 0);

      // …and the next manual login offers to store the new password.
      view.type(CREDENTIALS.user, 'neues-kennwort');
      await view.submit();
      assert.equal(view.dialogs.length, 1);
      assert.deepEqual(view.sent()[1], {
        type: 'credentials:save',
        user: CREDENTIALS.user,
        pass: 'neues-kennwort',
      });
    }
  });

  test('unusable stored data: no submit, offers to save again', async () => {
    const view = await openLogin({
      storage: STORED,
      onSendMessage: serviceWorker(null),
      answer: 'dismiss',
    });
    assert.equal(view.siteSubmits(), 0);
    assert.equal(view.session()[FLAG.tried], undefined);
    view.type(CREDENTIALS.user, CREDENTIALS.pass);
    await view.submit();
    assert.equal(view.dialogs.length, 1);
  });

  test('service worker unreachable: behaves like nothing is stored', async () => {
    const view = await openLogin({
      storage: STORED,
      onSendMessage: () => {
        throw new Error('Extension context invalidated.');
      },
    });
    assert.equal(view.siteSubmits(), 0);
    assert.deepEqual(view.errors, []);
  });
});

describe('asking for consent on a manual login', () => {
  test('"save": stores what was typed, then lets the login through exactly once', async () => {
    const view = await openLogin({ answer: 'confirm' });
    assert.equal(view.$('#_spring_security_remember_me').checked, true);
    view.type(CREDENTIALS.user, CREDENTIALS.pass);
    await view.submit();

    assert.equal(view.dialogs.length, 1);
    assert.match(view.dialogs[0].title, /inoffizielle Erweiterung/);
    assert.match(view.dialogs[0].paragraphs.join(' '), /verschlüsselt auf diesem Gerät/);
    assert.deepEqual(view.sent(), [{ type: 'credentials:save', ...CREDENTIALS }]);
    assert.equal(view.siteSubmits(), 1);
    assert.equal(JSON.stringify(view.data).includes(CREDENTIALS.pass), false);

    await view.submit(); // e.g. after a typo: no second question
    assert.equal(view.dialogs.length, 1);
    assert.equal(view.siteSubmits(), 2);
  });

  test('"don\'t save": remembers the refusal and stores nothing', async () => {
    const view = await openLogin({ answer: 'cancel' });
    view.type(CREDENTIALS.user, CREDENTIALS.pass);
    await view.submit();
    assert.deepEqual(view.sent(), []);
    assert.deepEqual(view.data, { siteLanguage: 'de', credsConsent: 'declined' });
    assert.equal(view.siteSubmits(), 1);
  });

  test('dialog closed without an answer: stores nothing and asks again next time', async () => {
    const view = await openLogin({ answer: 'dismiss' });
    view.type(CREDENTIALS.user, CREDENTIALS.pass);
    await view.submit();
    assert.deepEqual(view.sent(), []);
    assert.deepEqual(view.data, { siteLanguage: 'de' });
    assert.equal(view.siteSubmits(), 1);
  });

  test('after a refusal: never asks, never touches the login', async () => {
    const view = await openLogin({ storage: { credsConsent: 'declined' }, answer: 'confirm' });
    view.type(CREDENTIALS.user, CREDENTIALS.pass);
    await view.submit();
    assert.equal(view.dialogs.length, 0);
    assert.deepEqual(view.sent(), []);
    assert.equal(view.siteSubmits(), 1);
  });

  test('an incomplete form is left to the site', async () => {
    const view = await openLogin({ answer: 'confirm' });
    view.type(CREDENTIALS.user, '');
    await view.submit();
    assert.equal(view.dialogs.length, 0);
    assert.equal(view.siteSubmits(), 1);
  });

  test('nothing happens on a page without the login form', async () => {
    const view = await openPage({
      html: homePage({ loggedIn: false }),
      url: URLS.login,
      storage: STORED,
    });
    assert.deepEqual(view.sent(), []);
    assert.deepEqual(view.errors, []);
  });
});
