/*
 * better Hofmann MenueLounge — popup: reminder settings, credential status,
 * manual check. (Unofficial extension.)
 */

(() => {
  'use strict';

  const K = BHML.KEYS;
  const LEGACY = BHML.LEGACY_KEYS;
  const { t } = BHML;
  const $ = (id) => document.getElementById(id);

  const STATUS_BASE_MS = 2500;
  const STATUS_MS_PER_CHAR = 60;

  let statusTimer = null;
  /** Shows a status line long enough to be read. */
  const showStatus = (message, isError = false) => {
    const status = $('status');
    status.textContent = message;
    status.classList.toggle('error', isError);
    clearTimeout(statusTimer);
    statusTimer = setTimeout(
      () => {
        status.textContent = '';
      },
      STATUS_BASE_MS + message.length * STATUS_MS_PER_CHAR,
    );
  };

  /** Sends a request to the service worker; null when it failed. */
  const request = async (type) => {
    try {
      const response = await chrome.runtime.sendMessage({ type });
      return response?.ok ? response : null;
    } catch {
      return null;
    }
  };

  /** Disables a button while its action runs, so it cannot be triggered twice. */
  const whileBusy = (button, action) => async () => {
    button.disabled = true;
    try {
      await action();
    } finally {
      button.disabled = false;
    }
  };

  /** Weekdays in the order they are shown (Monday first), as Date#getDay() numbers. */
  const WEEK = [1, 2, 3, 4, 5, 6, 0];

  const dayBoxes = () => [...$('days').querySelectorAll('input')];

  /** Builds one toggle per weekday. */
  const renderDays = () => {
    const short = t('weekdaysShort').split(',');
    const long = t('weekdaysLong').split(',');
    for (const day of WEEK) {
      const box = Object.assign(document.createElement('input'), {
        type: 'checkbox',
        value: String(day),
        title: long[day],
      });
      box.setAttribute('aria-label', long[day]);
      const text = Object.assign(document.createElement('span'), { textContent: short[day] });
      text.setAttribute('aria-hidden', 'true');
      const label = Object.assign(document.createElement('label'), { className: 'day' });
      label.append(box, text);
      $('days').append(label);
    }
  };

  const selectedDays = () =>
    BHML.reminderDays(
      dayBoxes()
        .filter((box) => box.checked)
        .map((box) => Number(box.value)),
    );

  const clampSnooze = (value) => {
    const { min, max } = BHML.SNOOZE_MIN_RANGE;
    const minutes = Number.parseInt(value, 10);
    return Number.isNaN(minutes)
      ? BHML.DEFAULTS[K.snoozeMin]
      : Math.min(max, Math.max(min, minutes));
  };

  const load = async () => {
    const stored = await BHML.get([
      K.enabled,
      K.reminderDays,
      K.notifyAfter,
      K.snoozeMin,
      K.fallbackDeadline,
      K.credsConsent,
      K.credentials,
      LEGACY.pass,
    ]);
    const setting = (key) => stored[key] || BHML.DEFAULTS[key];

    $('enabled').checked = stored[K.enabled] !== false;
    const days = BHML.reminderDays(stored[K.reminderDays]);
    for (const box of dayBoxes()) box.checked = days.includes(Number(box.value));
    $('notifyAfter').value = setting(K.notifyAfter);
    $('snoozeMin').value = setting(K.snoozeMin);
    $('fallbackDeadline').value = setting(K.fallbackDeadline);

    const hasCredentials = Boolean(stored[K.credentials] || stored[LEGACY.pass]);
    $('credentialsState').textContent = hasCredentials
      ? t('popupCredentialsSaved')
      : stored[K.credsConsent] === 'declined'
        ? t('popupCredentialsDeclined')
        : t('popupCredentialsNone');
  };

  const save = async () => {
    const days = selectedDays();
    if (days.length === 0) {
      showStatus(t('popupDaysNone'), true);
      return;
    }
    const snoozeMin = clampSnooze($('snoozeMin').value);
    $('snoozeMin').value = snoozeMin;
    await BHML.set({
      [K.enabled]: $('enabled').checked,
      [K.reminderDays]: days,
      [K.notifyAfter]: $('notifyAfter').value || BHML.DEFAULTS[K.notifyAfter],
      [K.snoozeMin]: snoozeMin,
      [K.fallbackDeadline]: $('fallbackDeadline').value || BHML.DEFAULTS[K.fallbackDeadline],
    });
    showStatus(t('popupSaved'));
  };

  const checkNow = async () => {
    showStatus(t('popupChecking'));
    const response = await request(BHML.MSG.checkNow);
    if (!response) showStatus(t('popupCheckFailed'), true);
    else showStatus(t(`checkResult_${response.result}`));
  };

  const testNotification = async () => {
    const response = await request(BHML.MSG.testNotification);
    const error = response ? response.result : t('popupNoAnswer');
    if (error) showStatus(t('popupTestBlocked', error), true);
    else showStatus(t('popupTestSent'));
  };

  const forgetCredentials = async () => {
    if (!(await request(BHML.MSG.clearCredentials))) {
      showStatus(t('popupForgetFailed'), true);
      return;
    }
    showStatus(t('popupForgotten'));
    await load();
  };

  // ---- start-up ---------------------------------------------------------------------

  const start = async () => {
    await BHML.useLanguage(await BHML.getOne(K.siteLanguage, null));
    document.documentElement.lang = t('uiLanguage');
    for (const node of document.querySelectorAll('[data-i18n]')) {
      node.textContent = t(node.dataset.i18n);
    }
    renderDays();
    const { min, max } = BHML.SNOOZE_MIN_RANGE;
    Object.assign($('snoozeMin'), { min, max });
    $('version').textContent = `v${chrome.runtime.getManifest().version}`;

    $('save').addEventListener('click', whileBusy($('save'), save));
    $('check').addEventListener('click', whileBusy($('check'), checkNow));
    $('test').addEventListener('click', whileBusy($('test'), testNotification));
    $('forget').addEventListener('click', whileBusy($('forget'), forgetCredentials));

    await load();
  };

  start().catch((error) => console.warn('[bHML]', error));
})();
