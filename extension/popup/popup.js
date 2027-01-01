/*
 * better Hofmann MenueLounge — popup: reminder settings, manual check, sync,
 * credential status. (Unofficial extension.)
 */

(() => {
  'use strict';

  const K = BHML.KEYS;
  const { SETTINGS, currentSettings, changeSettings } = BHML.data;
  const { $, prepare, onClick } = BHML.page;
  const { t } = BHML;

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

  // ---- reminder settings --------------------------------------------------------------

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

  /** The settings as they are in the form. */
  const readForm = () => ({
    [K.reminderEnabled]: $('reminderEnabled').checked,
    [K.reminderDays]: selectedDays(),
    [K.notifyAfter]: $('notifyAfter').value || BHML.DEFAULTS[K.notifyAfter],
    [K.snoozeMin]: clampSnooze($('snoozeMin').value),
    [K.fallbackDeadline]: $('fallbackDeadline').value || BHML.DEFAULTS[K.fallbackDeadline],
  });

  /** The form as it was filled: only what differs from this has been changed by the user. */
  let filledWith = {};

  const showSettings = async () => {
    const settings = currentSettings(await BHML.get(SETTINGS));
    $('reminderEnabled').checked = settings[K.reminderEnabled];
    for (const box of dayBoxes()) {
      box.checked = settings[K.reminderDays].includes(Number(box.value));
    }
    $('notifyAfter').value = settings[K.notifyAfter];
    $('snoozeMin').value = settings[K.snoozeMin];
    $('fallbackDeadline').value = settings[K.fallbackDeadline];
    $('snooze').textContent = t('notifyButtonSnooze', settings[K.snoozeMin]);
    filledWith = readForm();
  };

  const saveSettings = async () => {
    const form = readForm();
    if (form[K.reminderDays].length === 0) {
      showStatus(t('popupDaysNone'), true);
      return;
    }
    // The others stay as they are: another browser may have changed them in the meantime.
    const edited = Object.fromEntries(
      Object.entries(form).filter(([key, value]) => String(value) !== String(filledWith[key])),
    );
    const stored = await BHML.get([...SETTINGS, K.settingsChanged]);
    await BHML.set(changeSettings(stored, edited));
    await showSettings();
    showStatus(t('popupSaved'));
  };

  // The answers to a reminder. They are only here where its notification has no buttons.
  const snooze = async () => {
    const { [K.snoozeMin]: minutes } = currentSettings(await BHML.get(SETTINGS));
    await BHML.set({ [K.snoozeUntil]: Date.now() + minutes * 60_000 });
    showStatus(t('checkResult_snoozed'));
  };
  const skipToday = async () => {
    await BHML.set({ [K.skipDate]: BHML.ymd() });
    showStatus(t('checkResult_skipped'));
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

  // ---- sync and backup ------------------------------------------------------------------

  const showSync = async () => {
    const stored = await BHML.get([K.syncEnabled, K.syncError]);
    const on = stored[K.syncEnabled] !== false;
    const error = stored[K.syncError];
    $('syncEnabled').checked = on;
    $('syncError').hidden = !on || !error;
    $('syncError').textContent =
      error === BHML.SYNC_PAUSED ? t('popupSyncPaused') : t('popupSyncError', error ?? '');
  };

  const switchSync = async () => {
    const on = $('syncEnabled').checked;
    await BHML.set({ [K.syncEnabled]: on });
    await showSync();
    showStatus(t(on ? 'popupSyncOn' : 'popupSyncOff'));
  };

  /** In a tab of its own: a popup can close as soon as a file dialog opens. */
  const openBackup = async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL('backup/backup.html'), active: true });
    // Firefox would leave the popup open in front of it. (It can also be open in a tab.)
    if (chrome.extension.getViews({ type: 'popup' }).includes(window)) window.close();
  };

  // ---- login data --------------------------------------------------------------------------

  const showCredentials = async () => {
    const stored = await BHML.get([K.credsConsent, K.credentials]);
    $('credentialsState').textContent = stored[K.credentials]
      ? t('popupCredentialsSaved')
      : stored[K.credsConsent] === 'declined'
        ? t('popupCredentialsDeclined')
        : t('popupCredentialsNone');
  };

  const forgetCredentials = async () => {
    if (!(await request(BHML.MSG.clearCredentials))) {
      showStatus(t('popupForgetFailed'), true);
      return;
    }
    showStatus(t('popupForgotten'));
    await showCredentials();
  };

  // ---- start-up ---------------------------------------------------------------------

  const start = async () => {
    await prepare();
    renderDays();
    const { min, max } = BHML.SNOOZE_MIN_RANGE;
    Object.assign($('snoozeMin'), { min, max });

    onClick('save', saveSettings);
    $('answers').hidden = !BHML.isFirefox();
    onClick('snooze', snooze);
    onClick('skip', skipToday);
    onClick('check', checkNow);
    onClick('test', testNotification);
    $('syncEnabled').addEventListener('change', switchSync);
    onClick('backup', openBackup);
    onClick('forget', forgetCredentials);

    await Promise.all([showSettings(), showSync(), showCredentials()]);
  };

  start().catch((error) => console.warn('[bHML]', error));
})();
