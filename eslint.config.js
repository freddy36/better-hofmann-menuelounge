import js from '@eslint/js';
import globals from 'globals';

const rules = {
  eqeqeq: ['error', 'always'],
  'no-var': 'error',
  'prefer-const': 'error',
  'no-shadow': 'error',
  'no-console': ['error', { allow: ['warn', 'error'] }],
  'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
};

export default [
  { ignores: ['dist/', 'node_modules/'] },
  js.configs.recommended,

  // The extension itself: classic scripts (no modules, no bundler).
  {
    files: ['extension/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, chrome: 'readonly', BHML: 'readonly' },
    },
    rules,
  },
  {
    files: ['extension/background.js', 'extension/background/**/*.js'],
    languageOptions: {
      globals: { ...globals.serviceworker, chrome: 'readonly', BHML: 'readonly' },
    },
  },

  // Tooling and tests run in Node.
  {
    files: ['scripts/**/*.mjs', 'test/**/*.js', 'eslint.config.js'],
    languageOptions: { sourceType: 'module', globals: { ...globals.node } },
    rules: { ...rules, 'no-console': 'off' },
  },
  // Code that the end-to-end tests run inside the browser.
  {
    files: ['test/e2e/**/*.js'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser, chrome: 'readonly', BHML: 'readonly' },
    },
  },
];
