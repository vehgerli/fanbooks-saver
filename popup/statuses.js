// Страница «Статусы AO3»: сохранить все статусы в файл и загрузить их обратно.
// Открывается из окошка расширения отдельной вкладкой: выбор файла из самого окошка
// в некоторых системах закрывает окошко раньше, чем файл выбран.
//
// Файл — JSON: { app: 'FanBooks Saver', type: 'ao3-statuses', version: 2, exported,
//   works: { <номер>: { s?: 'reading' | 'read' | 'dropped', dl?: true, title, at, upd? } } }.
// Файлы версии 1 (статус одним словом: readDl и т. п.) тоже загружаются — их переводит FBS.ao3StatusOf.
// При загрузке у работы, отмеченной и тут, и в файле, остаётся более новый статус (по at).
const { t, loadLanguage, ao3StatusOf } = globalThis.FBS;

const PREFIX = 'ao3:';

/** Запись для хранилища в новом виде; null, если ни статуса, ни «скачано». */
function normalize(item) {
  const state = ao3StatusOf(item);
  if (!state) return null;
  const entry = { ...(state.s && { s: state.s }), ...(state.dl && { dl: true }) };
  entry.title = String(item.title ?? '').slice(0, 500);
  entry.at = Number(item.at) || 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(item.upd)) entry.upd = item.upd;
  return entry;
}

const countEl = document.getElementById('count');
const resultEl = document.getElementById('result');
const fileInput = document.getElementById('file');

function setResult(text, isError = false) {
  resultEl.textContent = text;
  resultEl.classList.toggle('error', isError);
}

/** Все статусы из хранилища: { номер: { s, title, at } }. */
async function readAll() {
  const all = await chrome.storage.local.get(null);
  const works = {};
  for (const [key, value] of Object.entries(all)) {
    const entry = key.startsWith(PREFIX) ? normalize(value) : null;
    if (entry) works[key.slice(PREFIX.length)] = entry;
  }
  return works;
}

async function showCount() {
  countEl.textContent = t('statusesCount', Object.keys(await readAll()).length);
}

document.getElementById('export').addEventListener('click', async () => {
  const works = await readAll();
  const count = Object.keys(works).length;
  if (!count) return setResult(t('statusesEmpty'), true);
  const data = { app: 'FanBooks Saver', type: 'ao3-statuses', version: 2, exported: new Date().toISOString(), works };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = `fanbooks-ao3-statuses-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
  setResult(t('statusesExported', count));
});

document.getElementById('import').addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  fileInput.value = ''; // Чтобы тот же файл можно было выбрать ещё раз.
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    data = null;
  }
  if (data?.type !== 'ao3-statuses' || typeof data.works !== 'object' || !data.works) {
    return setResult(t('statusesBadFile'), true);
  }
  const current = await readAll();
  const updates = {};
  for (const [id, item] of Object.entries(data.works)) {
    const entry = /^\d+$/.test(id) ? normalize(item) : null;
    if (!entry) continue;
    if (current[id] && current[id].at >= entry.at) continue; // Здесь статус новее или тот же.
    updates[PREFIX + id] = entry;
  }
  await chrome.storage.local.set(updates);
  setResult(t('statusesImported', Object.keys(updates).length));
  await showCount();
});

(async () => {
  const lang = await loadLanguage();
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  document.title = `FanBooks Saver — ${t('statusesTitle')}`;
  await showCount();
})();
