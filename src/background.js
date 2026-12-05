// Фоновый скрипт: запускает скачивание во вкладке сайта.
// Сама работа собирается внутри вкладки — со входом пользователя на сайт, как он её видит.
importScripts('platforms.js');

const CONTENT_FILES = [
  'src/platforms.js',
  'src/content/overlay.js',
  'src/content/rating.js',
  'src/content/clean.js',
  'src/content/epub.js',
  'src/content/layouts.js',
  'src/content/output.js',
  'src/content/net.js',
  'src/content/sites/ao3-archives.js',
  'src/content/sites/ao3.js',
  'src/content/sites/ficbook.js',
  'src/content/sites/ffn.js',
  'src/content/sites/fanficsme.js',
  'src/content/sites/wattpad.js',
  // 'src/content/translated.js', // Перевод пока отключён.
  'src/content/run.js',
];

async function savedFormat() {
  const { format } = await chrome.storage.local.get('format');
  return FBS.formats.includes(format) ? format : 'txt';
}

async function startInTab(tabId, format, options = {}) {
  // Убираем «!» от прошлой неудачной попытки (см. reportError).
  chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  chrome.action.setTitle({ tabId, title: 'FanBooks Saver' }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
  // Не ждём окончания: скачивание идёт во вкладке и показывает свой прогресс там же.
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (f, o) => {
      globalThis.FBS.start(f, o);
    },
    args: [format, options],
  });
}

function waitForTabLoaded(tabId) {
  return new Promise((resolve, reject) => {
    function onUpdated(id, info) {
      if (id !== tabId || info.status !== 'complete') return;
      cleanup();
      resolve();
    }
    function onRemoved(id) {
      if (id !== tabId) return;
      cleanup();
      reject(new Error(FBS.t('errTabClosed')));
    }
    function cleanup() {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

/**
 * По ссылке: открываем работу в фоновой вкладке (пользователь остаётся на своей странице)
 * и скачиваем оттуда — со входом пользователя на сайт, как и со страницы. Вкладка закроется
 * сама, когда файл сохранится; при ошибке — выйдет вперёд, чтобы было видно, что случилось.
 * С переводом вкладка открывается на виду: «Перевести» в ней нажимает сам пользователь.
 */
async function startFromUrl(url, format, { translate = false } = {}) {
  const tab = await chrome.tabs.create({ url, active: translate });
  try {
    await waitForTabLoaded(tab.id);
    await startInTab(tab.id, format, translate ? { translate } : { background: true });
  } catch (error) {
    chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    error.tabId = tab.id; // Чтобы показать ошибку на значке именно этой вкладки.
    throw error;
  }
}

/** Фоновая вкладка закончила: файл сохранён — закрываем, ошибка — показываем вкладку с плашкой. */
async function finishBackground(tabId, ok) {
  if (!ok) {
    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    return;
  }
  // Пауза, чтобы браузер успел забрать файл; вкладку, которую пользователь открыл сам, не трогаем.
  setTimeout(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab && !tab.active) chrome.tabs.remove(tabId).catch(() => {});
  }, 5000);
}

/**
 * Скачивание из меню не стартовало (например, скрипт не внедрился) — плашки во вкладке нет,
 * поэтому показываем «!» на значке расширения и текст ошибки в подсказке к нему.
 * Значок вкладки сбрасывается сам, когда она переходит на другую страницу.
 */
function reportError(error, tabId) {
  console.error('[FanBooks Saver]', error);
  if (tabId == null) return;
  const message = String(error?.message ?? error);
  const ignore = () => {}; // Вкладку могли уже закрыть.
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#900' }).catch(ignore);
  chrome.action.setBadgeText({ tabId, text: '!' }).catch(ignore);
  chrome.action.setTitle({ tabId, title: `FanBooks Saver: ${message}` }).catch(ignore);
}

// Архивы, откуда берём копии, когда сам сайт лежит. Со страницы сайта браузер их читать
// не даёт (чужой адрес), а фоновому скрипту можно — адреса есть в host_permissions.
const ARCHIVE_HOSTS = ['ao3saver.com', 'archive.org', 'web.archive.org'];

/**
 * Картинка для файла с переводом (translated.js), если со страницы её не прочитать:
 * сайтам из host_permissions фоновый скрипт ходит без ограничений браузера.
 */
async function fetchImage(href) {
  const url = new URL(href);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('not http');
  const response = await fetch(url.href);
  const blob = response.ok ? await response.blob() : null;
  if (!blob?.type.startsWith('image/') || blob.size > 20 * 1024 * 1024) throw new Error('not an image');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(binary)}`;
}

async function fetchArchive(href) {
  const url = new URL(href);
  if (url.protocol !== 'https:' || !ARCHIVE_HOSTS.includes(url.hostname)) {
    throw new Error(FBS.t('errNotArchive'));
  }
  const response = await fetch(url.href);
  return { status: response.status, url: response.url, text: response.ok ? await response.text() : '' };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Пауза для скрытой вкладки (см. net.js): таймеры фонового скрипта браузер не тормозит.
  if (message.type === 'sleep') {
    setTimeout(() => sendResponse(true), Math.min(Number(message.ms) || 0, 60000));
    return true;
  }
  // Тексты интерфейса для скриптов на страницах сайтов (см. FBS.loadLanguage).
  if (message.type === 'get-messages') {
    const lang = FBS.languages.some(([code]) => code === message.lang) ? message.lang : 'en';
    FBS.readMessages(lang).then(sendResponse);
    return true;
  }
  if (message.type === 'bg-done') {
    if (sender.tab?.id != null) finishBackground(sender.tab.id, message.ok);
    return false;
  }
  if (message.type === 'fetch-image') {
    fetchImage(message.url).then(
      (dataUrl) => sendResponse({ ok: true, dataUrl }),
      (error) => sendResponse({ ok: false, error: String(error?.message ?? error) }),
    );
    return true;
  }
  if (message.type === 'fetch-archive') {
    fetchArchive(message.url).then(
      (result) => sendResponse({ ok: true, ...result }),
      (error) => sendResponse({ ok: false, error: String(error?.message ?? error) }),
    );
    return true;
  }
  // Кнопка «Скачать» у работы AO3 (ao3-status.js): формат — последний выбранный в окошке.
  if (message.type === 'download-work') {
    savedFormat()
      .then((format) => startFromUrl(message.url, format))
      .then(
        () => sendResponse({ ok: true }),
        (error) => {
          reportError(error, error?.tabId);
          sendResponse({ ok: false, error: String(error?.message ?? error) });
        },
      );
    return true;
  }
  const run =
    message.type === 'download-tab'
      ? startInTab(message.tabId, message.format /* , { translate: !!message.translate } */)
      : message.type === 'download-url'
        ? startFromUrl(message.url, message.format /* , { translate: !!message.translate } */)
        : null;
  if (!run) return false;
  run.then(
    () => sendResponse({ ok: true }),
    (error) => sendResponse({ ok: false, error: String(error?.message ?? error) }),
  );
  return true;
});

async function buildMenus() {
  await FBS.loadLanguage();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'fbs-link',
      title: FBS.t('menuLink'),
      contexts: ['link'],
      targetUrlPatterns: FBS.platforms.urlPatterns(),
    });
    chrome.contextMenus.create({
      id: 'fbs-page',
      title: FBS.t('menuPage'),
      contexts: ['page'],
      documentUrlPatterns: FBS.platforms.urlPatterns(),
    });
  });
}

chrome.runtime.onInstalled.addListener(buildMenus);
// Язык сменили в окошке — подписи меню тоже.
chrome.storage.onChanged.addListener((changes) => {
  if (changes.lang) buildMenus();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const format = await savedFormat();
  if (info.menuItemId === 'fbs-link' && info.linkUrl) {
    startFromUrl(info.linkUrl, format).catch((error) => reportError(error, error?.tabId));
  }
  if (info.menuItemId === 'fbs-page' && tab?.id != null) {
    startInTab(tab.id, format).catch((error) => reportError(error, tab.id));
  }
});
