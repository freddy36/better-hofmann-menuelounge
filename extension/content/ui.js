/*
 * better Hofmann MenueLounge — in-page UI helpers (content script).
 *
 * Small building blocks shared by the page features: an element factory, a
 * toast and a modal dialog. All styling lives in content.css.
 */

BHML.ui = (() => {
  'use strict';

  const TOAST_MS = 7000;

  /**
   * Creates an element.
   * @param {string} tag
   * @param {{className?: string, text?: string, role?: string,
   *          dataset?: Record<string, string>, aria?: Record<string, string>,
   *          [property: string]: unknown}} [props] anything else is set as a DOM property
   * @param {(Node|string)[]} [children]
   */
  const el = (tag, props = {}, children = []) => {
    const { className, text, role, dataset, aria, ...properties } = props;
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    if (role) node.setAttribute('role', role);
    Object.assign(node, properties);
    Object.assign(node.dataset, dataset);
    for (const [name, value] of Object.entries(aria ?? {}))
      node.setAttribute(`aria-${name}`, value);
    node.append(...children);
    return node;
  };

  /** Is the element rendered (i.e. not inside a `display: none` subtree)? */
  const isShown = (element) => element.offsetParent !== null;

  /** Leaves the current page. (A function of its own so tests can observe it.) */
  const navigate = (url) => {
    location.href = url;
  };

  /**
   * The language the site shows this page in ('de' or 'en'): from its address,
   * else from the language selection in its footer, else from the page itself.
   */
  const pageLanguage = () =>
    BHML.languageOfPath(location.pathname) ??
    BHML.languageOf(document.querySelector('#lang-form [name="code"]')?.value) ??
    BHML.languageOf(document.documentElement.lang);

  /** The site's paths and URLs in the language of the current page. */
  const sitePaths = () => BHML.sitePaths(pageLanguage());
  const siteUrls = () => BHML.siteUrls(pageLanguage());

  /**
   * Shows a short message at the top of the page.
   * @param {string} message
   * @param {'ok'|'error'} [kind]
   * @param {number} [durationMs]
   */
  const toast = (message, kind = 'ok', durationMs = TOAST_MS) => {
    const node = el('div', {
      className: `bhml-toast bhml-toast--${kind}`,
      text: message,
      role: kind === 'error' ? 'alert' : 'status',
    });
    document.body.append(node);
    setTimeout(() => node.remove(), durationMs);
    return node;
  };

  /**
   * Asks a question in a modal dialog that is clearly the extension's own.
   * @param {object} options
   * @param {string} options.title
   * @param {(string|Node)[]} options.content texts become paragraphs, elements are shown as they
   *   are; a button in them with the class "bhml-dialog__btn" is one more answer: its value
   * @param {string} options.confirmLabel
   * @param {string} options.cancelLabel has the focus at first, so that a stray Enter does no harm
   * @returns {Promise<string>} 'confirm', 'cancel', the value of a button in the content, or
   *   'dismiss' when it was closed without choosing (Esc)
   */
  const confirm = ({ title, content, confirmLabel, cancelLabel }) =>
    new Promise((resolve) => {
      const button = (label, value, properties = {}) =>
        el('button', {
          className: 'bhml-dialog__btn',
          type: 'button',
          text: label,
          value,
          ...properties,
        });
      const dialog = el('dialog', { className: 'bhml-dialog' }, [
        el('div', { className: 'bhml-dialog__title', text: title }),
        el(
          'div',
          { className: 'bhml-dialog__body' },
          content.map((part) => (typeof part === 'string' ? el('p', { text: part }) : part)),
        ),
        el('div', { className: 'bhml-dialog__actions' }, [
          button(cancelLabel, 'cancel', { autofocus: true }),
          button(confirmLabel, 'confirm', {
            className: 'bhml-dialog__btn bhml-dialog__btn--primary',
          }),
        ]),
      ]);

      let answer = 'dismiss';
      dialog.addEventListener('click', (event) => {
        const chosen = event.target.closest('.bhml-dialog__btn');
        if (!chosen || !event.isTrusted) return; // only a real click counts as an answer
        answer = chosen.value;
        dialog.close();
      });
      dialog.addEventListener('close', () => {
        dialog.remove();
        resolve(answer);
      });

      document.body.append(dialog);
      dialog.showModal();
    });

  return { el, isShown, navigate, pageLanguage, sitePaths, siteUrls, toast, confirm };
})();
