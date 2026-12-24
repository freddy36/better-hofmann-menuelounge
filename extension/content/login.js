/*
 * better Hofmann MenueLounge — stay signed in (content script).
 *
 * Optional auto-login. Credentials are only ever stored after the user agreed
 * in a dialog; declining leaves every other feature working. The values are
 * kept encrypted by the service worker (background/vault.js) and are requested
 * from it on the login page only.
 *
 * Per-tab flags in sessionStorage keep the automation from looping: one
 * automatic attempt, one automatic trip to the login page, and none at all
 * after the user signed out on purpose.
 *
 * Also tells the service worker when the user has signed in, so that its
 * "please sign in" notification does not outlive the reason for it.
 */

BHML.login = (() => {
  'use strict';

  const K = BHML.KEYS;
  const MSG = BHML.MSG;
  const { t } = BHML;

  const FLAG = Object.freeze({
    openCatalogAfterLogin: 'bhml:open-catalog-after-login',
    autoLoginTried: 'bhml:auto-login-tried',
    sentToLogin: 'bhml:sent-to-login',
    signedOutByUser: 'bhml:signed-out-by-user',
    sawSignedOut: 'bhml:saw-signed-out', // this tab has shown the signed-out state
  });
  const flags = {
    has: (name) => sessionStorage.getItem(name) !== null,
    set: (name) => sessionStorage.setItem(name, '1'),
    clear: (...names) => names.forEach((name) => sessionStorage.removeItem(name)),
  };

  const AUTO_LOGIN_FAILED_TOAST_MS = 12000;

  /** Asks the service worker; resolves to its `{ok, result}` answer (or `{ok: false}`). */
  const request = async (type, payload = {}) => {
    try {
      return (await chrome.runtime.sendMessage({ type, ...payload })) ?? { ok: false };
    } catch {
      return { ok: false }; // service worker unavailable: behave as if nothing is stored
    }
  };

  // ---- any page but the login page ------------------------------------------------------------

  /** The header shows "Abmelden" when signed in and a login link when not. */
  const signInState = () => {
    const links = [...document.querySelectorAll('a[href]')];
    const href = (link) => link.getAttribute('href') ?? '';
    return {
      signedIn: links.some((link) => /logout/i.test(href(link))),
      signedOut: links.some(
        (link) => /\/login(\?|\/|#|$)/.test(href(link)) || link.textContent.trim() === 'Anmelden',
      ),
    };
  };

  /**
   * Reports a sign-in that happened in this tab. The flag is only dropped once
   * the service worker has answered: a page that navigates away first (as the
   * one right after an automatic login does) leaves it for the next page.
   */
  const reportSignIn = async () => {
    if (!flags.has(FLAG.sawSignedOut)) return;
    const { ok } = await request(MSG.signedIn);
    if (ok) flags.clear(FLAG.sawSignedOut);
  };

  const onSitePage = (hasCredentials) => {
    const { signedIn, signedOut } = signInState();

    if (signedIn) {
      reportSignIn();
      flags.clear(FLAG.autoLoginTried, FLAG.sentToLogin, FLAG.signedOutByUser);
      // A deliberate "Abmelden" must stick: don't sign the user straight back in.
      document.addEventListener(
        'click',
        (event) => {
          if (event.target.closest?.('a[href*="/logout"]')) flags.set(FLAG.signedOutByUser);
        },
        true,
      );
    }

    if (signedOut && !signedIn) flags.set(FLAG.sawSignedOut);

    if (flags.has(FLAG.openCatalogAfterLogin) && !signedOut) {
      flags.clear(FLAG.openCatalogAfterLogin);
      if (!BHML.PAGE.isCatalog(location.pathname)) BHML.ui.navigate(BHML.ui.siteUrls().catalog);
      return;
    }

    const mayAutoLogin =
      hasCredentials && !flags.has(FLAG.sentToLogin) && !flags.has(FLAG.signedOutByUser);
    if (signedOut && mayAutoLogin) {
      flags.set(FLAG.sentToLogin);
      BHML.ui.navigate(BHML.ui.siteUrls().login);
    }
  };

  // ---- the login page ------------------------------------------------------------------------------

  const field = (id) => document.getElementById(id);

  /** Sets a form value the way typing would, so the site's scripts notice. */
  const fill = (input, value) => {
    if (!input) return;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  /** Ticks the site's own "remember me" box. */
  const keepSignedIn = () => {
    const remember = field('_spring_security_remember_me');
    if (!remember || remember.checked) return;
    remember.checked = true;
    remember.dispatchEvent(new Event('change', { bubbles: true }));
  };

  /** Did the site just reject a login? */
  const showsLoginError = () =>
    new URLSearchParams(location.search).get('error') === 'true' ||
    document.querySelector('.global-alerts .alert-danger, .alert.alert-danger') !== null;

  const submit = (form, submitter) => {
    const button =
      submitter?.form === form
        ? submitter
        : form.querySelector('button[type="submit"], input[type="submit"]');
    form.requestSubmit(button ?? undefined);
  };

  /** Fills in the stored credentials and submits; false when there was nothing to use. */
  const autoLogin = async (form) => {
    const { result: credentials } = await request(MSG.loadCredentials);
    if (!credentials) return false;
    fill(field('j_username'), credentials.user);
    fill(field('j_password'), credentials.pass);
    keepSignedIn();
    flags.set(FLAG.autoLoginTried);
    flags.set(FLAG.openCatalogAfterLogin);
    submit(form);
    return true;
  };

  /**
   * On the next manual login, asks once whether to store what was typed.
   * "Save" stores it (encrypted), "Don't save" is remembered, closing the
   * dialog any other way asks again next time. The login then proceeds.
   */
  const offerToSaveOnLogin = (form) => {
    let answered = false;
    form.addEventListener(
      'submit',
      async (event) => {
        if (answered) return;
        const user = field('j_username')?.value ?? '';
        const pass = field('j_password')?.value ?? '';
        if (!user || !pass) return; // let the site handle an incomplete form

        event.preventDefault();
        event.stopImmediatePropagation();
        const { submitter } = event;

        const answer = await BHML.ui.confirm({
          title: t('consentTitle'),
          paragraphs: [t('consentQuestion'), t('consentStorage'), t('consentDecline')],
          confirmLabel: t('consentSave'),
          cancelLabel: t('consentDontSave'),
        });
        answered = true;
        if (answer === 'confirm') await request(MSG.saveCredentials, { user, pass });
        else if (answer === 'cancel') await BHML.set({ [K.credsConsent]: 'declined' });
        submit(form, submitter);
      },
      true,
    );
  };

  const onLoginPage = async (hasCredentials, consent) => {
    const form = field('loginForm');
    if (!form) return;
    flags.set(FLAG.sawSignedOut);
    keepSignedIn();

    if (!hasCredentials) {
      if (consent !== 'declined') offerToSaveOnLogin(form);
      return;
    }

    if (flags.has(FLAG.autoLoginTried)) {
      // Back on the login page after an automatic attempt. If the site rejected
      // it, the stored password is stale: drop it instead of retrying it forever.
      if (!showsLoginError()) return;
      await request(MSG.clearCredentials);
      BHML.ui.toast(t('loginAutoFailed'), 'error', AUTO_LOGIN_FAILED_TOAST_MS);
      offerToSaveOnLogin(form);
      return;
    }

    if (flags.has(FLAG.signedOutByUser)) return;
    if (!(await autoLogin(form))) offerToSaveOnLogin(form); // stored data turned out unusable
  };

  /**
   * @param {{hasCredentials: boolean, consent: 'ask'|'granted'|'declined'}} state
   */
  const run = ({ hasCredentials, consent }) => {
    return BHML.PAGE.isLogin(location.pathname)
      ? onLoginPage(hasCredentials, consent)
      : onSitePage(hasCredentials);
  };

  return { run };
})();
