/*
 * better Hofmann MenueLounge — export and import as a file. (Unofficial extension.)
 *
 * For keeping a copy, and for taking the data to a browser this one does not
 * sync with.
 */

(() => {
  'use strict';

  const K = BHML.KEYS;
  const { data, file, t } = BHML;
  const { $, prepare, onClick } = BHML.page;

  const MAX_FILE_BYTES = 5_000_000; // ten thousand ratings take up less than half of it
  const DATA_KEYS = [K.ratings, K.settingsChanged, ...data.SETTINGS];

  const showResult = (lines, isError = false) => {
    $('result').replaceChildren(
      ...lines.map((line) => Object.assign(document.createElement('p'), { textContent: line })),
    );
    $('result').classList.toggle('error', isError);
  };

  const showCount = async () => {
    const { ratings } = data.fromStorage(await BHML.get(DATA_KEYS));
    const count = Object.values(ratings).filter(([rating]) => rating !== null).length;
    $('count').textContent = t('backupCount', count);
  };

  const exportFile = async () => {
    const content = file.write(await BHML.get(DATA_KEYS));
    const name = `better-hofmann-menuelounge-${BHML.ymd()}.json`;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }),
    );
    Object.assign(document.createElement('a'), { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showResult([t('backupExported', name)]);
  };

  const importFile = async (chosen) => {
    const content = chosen.size > MAX_FILE_BYTES ? null : file.read(await chosen.text());
    if (!content || content.error) {
      showResult([t(content?.error === 'newer' ? 'backupNewer' : 'backupNotOurs')], true);
      return;
    }

    const stored = await BHML.get(DATA_KEYS);
    const ratings = stored[K.ratings] ?? {};
    const { added, changed, unchanged } = file.addRatings(ratings, content.ratings);
    const settings = data.changeSettings(stored, content.settings);
    await BHML.set({ ...(added + changed > 0 ? { [K.ratings]: ratings } : {}), ...settings });

    showResult([
      t('backupAdded', added),
      t('backupChanged', changed),
      t('backupUnchanged', unchanged),
      ...(content.unreadable > 0 ? [t('backupUnreadable', content.unreadable)] : []),
      t(Object.keys(settings).length > 0 ? 'backupSettingsTaken' : 'backupSettingsSame'),
    ]);
  };

  const start = async () => {
    await prepare();
    document.title = `${t('backupTitle')} – ${t('extName')}`;
    onClick('export', exportFile);
    $('import').addEventListener('click', () => $('file').click());
    $('file').addEventListener('change', async () => {
      const [chosen] = $('file').files;
      if (!chosen) return;
      try {
        await importFile(chosen);
      } catch (error) {
        console.warn('[bHML]', error);
        showResult([t('backupNotOurs')], true); // it cannot even be read
      }
      $('file').value = ''; // so that the same file can be chosen again
    });
    chrome.storage.onChanged.addListener(showCount);
    await showCount();
  };

  start().catch((error) => console.warn('[bHML]', error));
})();
