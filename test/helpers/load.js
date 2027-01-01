/*
 * Loads the extension's classic scripts the way the browser does: one after the
 * other into a shared global scope, here a `vm` context with test doubles.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const EXTENSION_DIR = fileURLToPath(new URL('../../extension/', import.meta.url));

export const readSource = (relativePath) => readFileSync(EXTENSION_DIR + relativePath, 'utf8');

/**
 * @param {object} globals what the scripts should see as globals
 * @param {string[]} files paths relative to extension/
 * @param {{importScripts?: boolean}} [options] whether the scripts can load others, as in Chrome
 * @returns {object} the global object of the context (with `BHML` once shared.js ran)
 */
export const loadScripts = (globals, files, { importScripts = true } = {}) => {
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    AbortSignal,
    crypto: globalThis.crypto,
    btoa,
    atob,
    structuredClone,
    ...globals,
  });
  const load = (...paths) => {
    for (const path of paths) vm.runInContext(readSource(path), context, { filename: path });
  };
  if (importScripts) context.importScripts = load;
  load(...files);
  return context;
};

/** Values created inside a `vm` context have foreign prototypes; this makes them comparable. */
export const plain = (value) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));

/** A fetch double: `routes` maps a URL (or path suffix) to a body, status or function. */
export const fakeFetch = (routes) => {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({
      url: href,
      method: init.method ?? 'GET',
      body: init.body ? String(init.body) : null,
    });
    const key = Object.keys(routes).find((route) => href === route || href.endsWith(route));
    if (key === undefined) throw new TypeError(`fakeFetch: no route for ${href}`);
    let answer = routes[key];
    if (typeof answer === 'function') answer = await answer(href, init);
    if (answer instanceof Error) throw answer;
    const { status = 200, body = '' } = typeof answer === 'string' ? { body: answer } : answer;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => body,
      json: async () => JSON.parse(body),
    };
  };
  return { fetch, calls };
};
