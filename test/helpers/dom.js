/*
 * Runs the content scripts against a page in jsdom, the way the browser
 * injects them: all files of the manifest entry, in order, into one scope.
 *
 * jsdom has no layout and no navigation, so both are stood in for here; the
 * end-to-end tests cover the real thing.
 */

import { readFileSync } from 'node:fs';

import { JSDOM, VirtualConsole } from 'jsdom';

import { TABLES, createChrome } from './chrome-mock.js';
import { EXTENSION_DIR, readSource } from './load.js';

const manifest = JSON.parse(readFileSync(`${EXTENSION_DIR}manifest.json`, 'utf8'));
/** The isolated-world content scripts, in manifest order. */
export const CONTENT_SCRIPTS = manifest.content_scripts.find((entry) => !entry.world).js;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const openWindows = new Set();

/** Closes every page opened so far (stops their timers); use as an `afterEach` hook. */
export const closeAllPages = () => {
  for (const window of openWindows) window.close();
  openWindows.clear();
};

/** Stand-ins for the layout properties the scripts read. */
const fakeLayout = (window) => {
  const hidden = '[hidden], .display-none, [style*="display:none"], [style*="display: none"]';
  const rendered = (element) => element.isConnected && !element.closest(hidden);
  Object.defineProperties(window.HTMLElement.prototype, {
    offsetParent: {
      get() {
        return rendered(this) ? this.parentElement : null;
      },
    },
    offsetWidth: {
      get() {
        return rendered(this) ? 100 : 0;
      },
    },
    offsetHeight: {
      get() {
        return rendered(this) ? 20 : 0;
      },
    },
  });
};

/**
 * @param {object} options
 * @param {string} options.html
 * @param {string} options.url
 * @param {object} [options.storage] initial chrome.storage.local content
 * @param {object} [options.chromeMock] reuse the mock of an earlier page ("same browser")
 * @param {Record<string, string>} [options.session] initial sessionStorage ("same tab")
 * @param {Function} [options.fetch]
 * @param {Function} [options.onSendMessage] plays the service worker
 * @param {(BHML: object, window: object) => void} [options.beforeMain] hook to install doubles
 */
export const openPage = async ({
  html,
  url,
  storage = {},
  chromeMock,
  session = {},
  fetch,
  onSendMessage,
  beforeMain,
}) => {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error));

  const dom = new JSDOM(html, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  openWindows.add(window);
  const mock = chromeMock ?? createChrome({ storage, onSendMessage });

  window.chrome = mock.chrome;
  window.fetch = async (target, init) => {
    // The extension's own texts are always there; everything else is up to the test.
    const [, language] = /^chrome-extension:.*\/_locales\/(\w+)\//.exec(target) ?? [];
    if (language) return { ok: true, json: async () => structuredClone(TABLES[language]) };
    if (fetch) return fetch(target, init);
    throw new TypeError(`unexpected request to ${target}`);
  };
  for (const [key, value] of Object.entries(session)) window.sessionStorage.setItem(key, value);
  fakeLayout(window);

  const scripts = CONTENT_SCRIPTS.filter((file) => file !== 'content/main.js');
  for (const file of scripts) window.eval(readSource(file));

  const navigations = [];
  window.BHML.ui.navigate = (target) => navigations.push(target);
  beforeMain?.(window.BHML, window);

  window.eval(readSource('content/main.js'));
  await sleep(30);

  const { document } = window;
  return {
    window,
    document,
    BHML: window.BHML,
    chromeMock: mock,
    data: mock.data,
    /** Messages sent to the service worker so far (as plain data). */
    sent: () => JSON.parse(JSON.stringify(mock.chrome.runtime.sent)),
    navigations,
    errors,
    session: () => Object.fromEntries(Object.entries(window.sessionStorage)),
    $: (selector) => document.querySelector(selector),
    $$: (selector) => [...document.querySelectorAll(selector)],
    click: (element) =>
      element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })),
    toasts: () => [...document.querySelectorAll('.bhml-toast')].map((node) => node.textContent),
  };
};
