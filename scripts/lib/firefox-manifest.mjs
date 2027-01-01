/*
 * The only difference between the packages for Chrome and Firefox: the manifest.
 */

/**
 * @param {object} manifest the one in extension/, which is for Chrome
 * @param {string} backgroundScript the content of its service worker
 */
export const firefoxManifest = (manifest, backgroundScript) => {
  // Firefox has no service worker for extensions. It loads the same files one after the other.
  const [, imports] = /importScripts\(([^)]*)\)/.exec(backgroundScript);
  const scripts = [...imports.matchAll(/'([^']+)'/g)].map(([, file]) => file);
  const adapted = {
    ...manifest,
    background: { scripts: [...scripts, manifest.background.service_worker] },
    browser_specific_settings: {
      gecko: {
        id: 'better-hofmann-menuelounge@kriewitz.eu', // can never change once it is published
        strict_min_version: '142.0', // the first one that knows the next line on all devices
        data_collection_permissions: { required: ['none'] },
      },
    },
  };
  delete adapted.key;
  delete adapted.minimum_chrome_version;
  return adapted;
};
