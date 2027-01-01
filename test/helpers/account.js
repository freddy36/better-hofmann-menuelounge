/*
 * Plays the account through which the browsers of a user sync chrome.storage.sync,
 * as observed with Chrome's own sync engine (see test/e2e/sync.test.js): it
 * knows nothing but whole items. Where an item was changed both here and there,
 * one of the two is dropped; and what a browser has written before its very
 * first exchange is thrown away if the account has data already.
 */

import { isDeepStrictEqual } from 'node:util';

/**
 * @param {{keepsLocal?: () => boolean}} [options] who wins a conflict (default: the account)
 */
export const createAccount = ({ keepsLocal = () => false } = {}) => {
  const items = {};

  /** Connects the sync storage of one browser. */
  const connect = (chrome) => {
    /** The items as they were after the last exchange; null before the first. */
    let known = null;

    const exchange = async () => {
      const local = await chrome.storage.sync.get(null);
      const isFirst = known === null && Object.keys(items).length > 0;
      const before = known ?? {};
      const write = {};
      const remove = [];
      for (const key of new Set([...Object.keys(local), ...Object.keys(items)])) {
        if (isDeepStrictEqual(local[key], items[key])) continue;
        const changedHere = !isFirst && !isDeepStrictEqual(local[key], before[key]);
        const changedThere = isFirst || !isDeepStrictEqual(items[key], before[key]);
        if (changedHere && (!changedThere || keepsLocal())) {
          if (local[key] === undefined) delete items[key];
          else items[key] = local[key];
        } else if (items[key] === undefined) remove.push(key);
        else write[key] = items[key];
      }
      known = structuredClone(items);
      if (Object.keys(write).length > 0) await chrome.storage.sync.set(write);
      if (remove.length > 0) await chrome.storage.sync.remove(remove);
    };

    return { exchange };
  };

  return { items, connect };
};
