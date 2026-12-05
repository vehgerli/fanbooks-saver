// AO3: «Мой статус» у каждой работы — в списках (поиск, теги, закладки, страницы авторов)
// и на странице самой работы: Читаю, Прочитано или Брошено, и отдельно галочка «Скачано».
// Вид — маленькая плашка справа («+ Статус», если ничего не отмечено); по нажатию — меню.
// Ставится вручную; после скачивания через расширение галочка «Скачано» ставится сама (run.js).
// Хранится в браузере (storage.local) под ключом «ao3:<номер работы>»:
//   { s: 'reading' | 'read' | 'dropped', dl: true, title: название, at: когда поставлен, upd: дата обновления работы, ch: сколько было глав,
//     d: { reading, read, dropped, dl: когда поставлен каждый статус и когда скачано } };
//   ни статуса, ни «скачано» — ключ удаляется. Старые записи читает FBS.ao3StatusOf.
//   Если с тех пор вышли новые главы — рядом надпись «Есть обновление!».
// Подключается сам на страницах AO3 (content_scripts в манифесте) и ничего не отправляет.
(function () {
  const FBS = (globalThis.FBS = globalThis.FBS || {});
  if (FBS.ao3Status) return;
  FBS.ao3Status = true;

  // Порядок в меню. Статус — один из них (или никакого); «Скачано» — отдельная галочка.
  const STATUSES = { reading: 'statusReading', read: 'statusRead', dropped: 'statusDropped' };
  const key = (id) => `ao3:${id}`;
  const boxes = []; // { id, title, upd, ch, el, flag, badge, menu, state: { s, dl } | null, saved }
  const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

  const CSS = `
    .fbs-st { position: relative; float: right; clear: right; margin: 0 0 .3em .6em; z-index: 5;
      display: flex; flex-wrap: nowrap; align-items: center; white-space: nowrap;
      font: 12px/1.4 'Lucida Grande', 'Lucida Sans Unicode', Verdana, Helvetica, sans-serif; }
    .fbs-st.fbs-st-open { z-index: 1000; } /* Открытое меню — поверх плашек соседних карточек. */
    .fbs-st-badge { display: inline-block; flex: none; padding: 1px 8px; border: 1px solid #c8c8c8; border-radius: 3px;
      background: #fff; color: #777; cursor: pointer; white-space: nowrap; user-select: none; }
    .fbs-st-badge:hover, .fbs-st-badge:focus { border-color: #900; color: #900; outline: none; }
    .fbs-st[data-kind="reading"] .fbs-st-badge { background: #e6f0fa; border-color: #2f6fb5; color: #1f4f85; }
    .fbs-st[data-kind="read"] .fbs-st-badge { background: #e9f4e6; border-color: #3b8a3b; color: #2b6a2b; }
    .fbs-st[data-kind="dropped"] .fbs-st-badge { background: #f4f4f4; border-color: #999; color: #666; }
    /* Меню — столбиком. !important: в карточках AO3 списки выкладываются в строку, как теги через запятую. */
    .fbs-st-menu { display: block !important; position: absolute !important; right: 0; left: auto; top: calc(100% + 3px);
      width: auto !important; min-width: 12em; padding: 3px 0 !important; margin: 0 !important;
      list-style: none !important; background: #fff !important; border: 1px solid #c8c8c8; border-radius: 3px;
      box-shadow: 0 4px 12px rgba(0,0,0,.15); text-align: left; }
    .fbs-st-menu[hidden] { display: none !important; }
    .fbs-st-menu li { display: block !important; float: none !important; margin: 0 !important; padding: 3px 12px !important;
      background: none; border: 0; color: #2a2a2a; cursor: pointer; white-space: nowrap; text-indent: 0; }
    .fbs-st-menu li::before, .fbs-st-menu li::after { content: none !important; display: none !important; }
    .fbs-st-menu li:hover, .fbs-st-menu li:focus { background: #f2f2f2; outline: none; }
    .fbs-st-menu li[aria-checked="true"] { color: #900; font-weight: bold; }
    .fbs-st-menu li.fbs-st-none { color: #888; border-bottom: 1px solid #eee; margin-bottom: 2px; }
    .fbs-st-menu li.fbs-st-dl { border-top: 1px solid #eee; margin-top: 2px !important; padding-top: 5px !important; }
    .fbs-st-menu li.fbs-st-dl::before { content: '☐  ' !important; display: inline !important; color: #777; }
    .fbs-st-menu li.fbs-st-dl[aria-checked="true"]::before { content: '☑  ' !important; color: #900; }
    .fbs-st-work { margin-top: .2em; }
    .fbs-st-blurb { margin-top: .4em; }
    .fbs-st-dlchip { display: inline-block; flex: none; margin-right: .4em; padding: 1px 6px; border: 1px solid #c8c8c8; border-radius: 3px;
      background: #fff; color: #900; cursor: pointer; white-space: nowrap; user-select: none; }
    .fbs-st-dlchip:hover, .fbs-st-dlchip:focus { border-color: #900; outline: none; }
    .fbs-st-dlchip.fbs-st-done { border-color: #7a4fa3; background: #f1ebf7; color: #5a3480; }
    .fbs-st-dlchip.fbs-st-busy { color: #999; cursor: wait; }
    .fbs-st-date { margin-left: .8em; color: #999; font-weight: normal; font-size: 11px; }
    .fbs-st-new { margin-right: .5em; color: #900; font-weight: bold; white-space: nowrap; cursor: help; }
    .fbs-st-new[hidden] { display: none !important; }
  `;

  /** Номер работы по ссылке: /works/123, /works/123/chapters/456. */
  function workIdOf(href) {
    try {
      return new URL(href, location.href).pathname.match(/^\/works\/(\d+)/)?.[1] ?? null;
    } catch {
      return null;
    }
  }

  /** Дата в виде 2021-01-23 — из «23 Jan 2021» (карточки) или «2021-01-23» (страница работы). */
  function isoDate(text) {
    const iso = text?.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (iso) return iso[0];
    const m = text?.match(/\b(\d{1,2})\s+([A-Z][a-z]{2})\s+(\d{4})\b/);
    if (!m || !MONTHS[m[2]]) return null;
    return `${m[3]}-${String(MONTHS[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  /** Местная дата из отметки времени — для старых статусов, где даты обновления ещё нет. */
  function dayOf(at) {
    const d = new Date(Number(at) || 0);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** Число вышедших глав из «3/10», «3/?». */
  function chaptersOf(text) {
    const n = Number(text?.match(/(\d+)\s*\//)?.[1]);
    return n || null;
  }

  /** С тех пор как поставлен статус, вышли новые главы? Дату сравнивать ненадёжно: в карточке AO3
   *  показывает дату последней правки, а у работы из одной главы на её странице — дату публикации. */
  function isUpdated(box) {
    if (!box.state || !box.saved) return false;
    if (box.ch && box.saved.ch) return box.ch > box.saved.ch;
    // Старая запись, без числа глав: по дате, но работа из одной главы обновиться не могла.
    if (!box.upd || box.ch === 1) return false;
    return box.upd > (box.saved.upd || dayOf(box.saved.at));
  }

  /** Текст плашки статуса: «▸ Читаю», «✓ Прочитано», «✗ Брошено»; без статуса — «+ Статус».
   *  «Скачано» — отдельной плашкой рядом, чтобы статус было видно всегда. */
  function badgeText(state) {
    if (!state?.s) return FBS.t('statusAdd');
    return `${{ read: '✓', dropped: '✗' }[state.s] ?? '▸'} ${FBS.t(STATUSES[state.s])}`;
  }

  /** Когда поставлен статус (или скачано): из d, у старых записей — время последнего изменения. */
  function dateOf(saved, what) {
    const ts = saved?.d?.[what] ?? (saved && !saved.d && (what === 'dl' ? saved.dl : saved.s === what) ? saved.at : null);
    return ts ? new Date(ts).toLocaleDateString() : '';
  }

  /** Подсказка: «Мой статус: Прочитано (12.03.2026), Скачано (01.03.2026)». */
  function badgeTitle(state, saved) {
    const words = [state?.s, state?.dl && 'dl'].filter(Boolean).map((w) => {
      const date = dateOf(saved, w);
      return `${FBS.t(w === 'dl' ? 'statusDl' : STATUSES[w])}${date ? ` (${date})` : ''}`;
    });
    return [FBS.t('statusLabel'), words.join(', ')].filter(Boolean).join(' ');
  }

  function menuItem(text, value, role, checked, className = '', date = '') {
    const li = document.createElement('li');
    li.textContent = text;
    if (date) {
      const span = document.createElement('span');
      span.className = 'fbs-st-date';
      span.textContent = date;
      li.append(span);
    }
    li.dataset.value = value;
    li.tabIndex = -1;
    li.className = className;
    li.setAttribute('role', role);
    li.setAttribute('aria-checked', String(checked));
    return li;
  }

  function render(box) {
    const state = box.state;
    box.el.dataset.kind = state?.s ?? '';
    box.flag.hidden = !isUpdated(box);
    box.flag.textContent = FBS.t('statusUpdated');
    box.flag.title = FBS.t('statusUpdatedHint');
    box.badge.textContent = badgeText(state);
    box.badge.title = badgeTitle(state, box.saved);
    // Кнопка скачивания: «↓ Скачать», а если уже скачано — фиолетовая «↓ Скачано»; нажатие скачивает (ещё раз).
    const done = Boolean(state?.dl);
    box.dlChip.classList.toggle('fbs-st-done', done && !box.busy);
    box.dlChip.classList.toggle('fbs-st-busy', box.busy);
    box.dlChip.textContent = box.busy ? FBS.t('statusDownloading') : `↓ ${FBS.t(done ? 'statusDl' : 'statusDownload')}`;
    const hint = FBS.t('statusDownloadHint', box.format.toUpperCase());
    box.dlChip.title = done ? `${box.badge.title}
${hint}` : hint;
    box.menu.replaceChildren(
      menuItem(FBS.t('statusNone'), '', 'menuitemradio', !state?.s, 'fbs-st-none'),
      ...Object.entries(STATUSES).map(([value, label]) =>
        menuItem(FBS.t(label), value, 'menuitemradio', state?.s === value, '', dateOf(box.saved, value)),
      ),
      menuItem(FBS.t('statusDl'), 'dl', 'menuitemcheckbox', Boolean(state?.dl), 'fbs-st-dl', state?.dl ? dateOf(box.saved, 'dl') : ''),
    );
  }

  let openBox = null;

  function closeMenu() {
    if (!openBox) return;
    openBox.menu.hidden = true;
    openBox.el.classList.remove('fbs-st-open');
    openBox.badge.setAttribute('aria-expanded', 'false');
    openBox = null;
  }

  function toggleMenu(box) {
    if (openBox === box) return closeMenu();
    closeMenu();
    box.menu.hidden = false;
    box.el.classList.add('fbs-st-open');
    box.badge.setAttribute('aria-expanded', 'true');
    openBox = box;
    box.menu.querySelector('[aria-checked="true"]')?.focus();
  }

  function makeBox(id, title, upd, ch, extraClass) {
    const el = document.createElement('div');
    el.className = `fbs-st${extraClass ? ` ${extraClass}` : ''}`;
    el.setAttribute('translate', 'no'); // Переводчик браузера подписи не трогает.
    const flag = document.createElement('span');
    flag.className = 'fbs-st-new';
    flag.hidden = true;
    const badge = document.createElement('span');
    badge.className = 'fbs-st-badge';
    badge.tabIndex = 0;
    badge.setAttribute('role', 'button');
    badge.setAttribute('aria-haspopup', 'menu');
    badge.setAttribute('aria-expanded', 'false');
    const menu = document.createElement('ul');
    menu.className = 'fbs-st-menu';
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    const dlChip = document.createElement('span');
    dlChip.className = 'fbs-st-dlchip';
    dlChip.tabIndex = 0;
    dlChip.setAttribute('role', 'button');
    el.append(flag, dlChip, badge, menu);
    const box = { id, title, upd, ch, el, flag, dlChip, badge, menu, state: null, saved: null, busy: false, format: 'txt' };

    const onChip = (event) => {
      event.preventDefault();
      event.stopPropagation();
      download(box);
    };
    dlChip.addEventListener('click', onChip);
    dlChip.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') onChip(event);
    });

    badge.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleMenu(box);
    });
    badge.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleMenu(box);
      }
    });
    menu.addEventListener('click', (event) => {
      event.stopPropagation();
      const li = event.target.closest('li');
      if (!li) return;
      const { value } = li.dataset;
      if (value === 'dl') {
        // Галочка «Скачано» меню не закрывает: рядом можно сразу выбрать и статус.
        save(box, { s: box.state?.s, dl: !box.state?.dl });
        box.menu.querySelector('[data-value="dl"]')?.focus();
        return;
      }
      closeMenu();
      save(box, { s: value || undefined, dl: box.state?.dl });
      badge.focus();
    });
    menu.addEventListener('keydown', (event) => {
      const items = [...menu.children];
      const index = items.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        items[(index + step + items.length) % items.length].focus();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        document.activeElement?.click();
      }
    });

    render(box);
    boxes.push(box);
    return el;
  }

  /** «Скачать»: работа скачивается в фоновой вкладке; когда файл сохранится, run.js поставит «Скачано». */
  async function download(box) {
    if (box.busy) return;
    closeMenu();
    box.busy = true;
    render(box);
    try {
      const response = await chrome.runtime.sendMessage({ type: 'download-work', url: `https://archiveofourown.org/works/${box.id}` });
      if (!response?.ok) throw new Error(response?.error);
    } catch {
      box.busy = false; // Ошибку покажет вкладка с работой.
      render(box);
    }
    // Если всё прошло, плашку обновит запись «скачано» (storage.onChanged).
  }

  /** Старая запись без d: её время изменения — дата текущего статуса и «скачано». */
  function migrateDates(saved) {
    const state = FBS.ao3StatusOf(saved);
    if (!state || !saved.at) return {};
    return { ...(state.s && { [state.s]: saved.at }), ...(state.dl && { dl: saved.at }) };
  }

  /** Показать сохранённую запись { s, dl, at, upd } (или её отсутствие). */
  function show(box, saved) {
    box.busy = false; // Пришла новая запись — скачивание (если шло) закончилось.
    box.state = FBS.ao3StatusOf(saved);
    box.saved = box.state ? saved : null;
    render(box);
  }

  // Любой выбор — даже того же самого — запоминает текущую дату обновления и убирает «Есть обновление!».
  // Дата статуса ставится, когда его выбрали (повторный выбор того же дату не меняет); история других статусов хранится.
  async function save(box, { s, dl }) {
    const now = Date.now();
    const prev = box.saved;
    const d = { ...(prev?.d ?? migrateDates(prev)) };
    if (s && s !== box.state?.s) d[s] = now;
    if (dl && !box.state?.dl) d.dl = now;
    if (!dl) delete d.dl;
    const saved =
      s || dl
        ? { ...(s && { s }), ...(dl && { dl: true }), title: box.title, at: now, ...(box.upd && { upd: box.upd }), ...(box.ch && { ch: box.ch }), d }
        : null;
    show(box, saved);
    try {
      if (saved) await chrome.storage.local.set({ [key(box.id)]: saved });
      else await chrome.storage.local.remove(key(box.id));
    } catch {
      // Расширение обновили, а страницу нет: связь со storage потеряна — после F5 всё заработает.
    }
  }

  /** Карточки работ в списках: li.blurb со ссылкой на работу в заголовке. Плашка — справа, сразу под
   *  шапкой карточки: внутри шапки дата и значки стоят абсолютно и на узком окне наезжают на плашку. */
  function addToBlurbs() {
    for (const blurb of document.querySelectorAll('li.blurb')) {
      const link = blurb.querySelector('.header h4.heading a[href*="/works/"]');
      const id = link && workIdOf(link.getAttribute('href'));
      if (!id || blurb.querySelector('.fbs-st')) continue;
      const upd = isoDate(blurb.querySelector(':scope > .header p.datetime')?.textContent);
      const ch = chaptersOf(blurb.querySelector('dd.chapters')?.textContent);
      const box = makeBox(id, link.textContent.trim(), upd, ch, 'fbs-st-blurb');
      const header = blurb.querySelector(':scope > .header');
      if (header) header.after(box);
      else link.closest('h4').after(box);
    }
  }

  /** Страница самой работы (и любой её главы): справа от названия. */
  function addToWorkPage() {
    const id = workIdOf(location.href);
    const heading = document.querySelector('#workskin .preface h2.title');
    if (!id || !heading) return;
    // «Обновлено» у недописанной работы, «Завершено» у дописанной; у работы из одной главы — только «Опубликовано».
    const stats = document.querySelector('dl.stats');
    const upd = isoDate((stats?.querySelector('dd.status') ?? stats?.querySelector('dd.published'))?.textContent);
    const ch = chaptersOf(stats?.querySelector('dd.chapters')?.textContent);
    heading.before(makeBox(id, heading.textContent.trim(), upd, ch, 'fbs-st-work'));
  }

  async function init() {
    addToBlurbs();
    addToWorkPage();
    if (!boxes.length) return;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    document.addEventListener('click', closeMenu);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && openBox) {
        const { badge } = openBox;
        closeMenu();
        badge.focus();
      }
    });
    try {
      await FBS.loadLanguage();
      const saved = await chrome.storage.local.get([...new Set(boxes.map((b) => key(b.id))), 'format']);
      for (const box of boxes) box.format = saved.format || 'txt';
      for (const box of boxes) show(box, saved[key(box.id)]);
    } catch {
      return;
    }
    // Статус поменяли в другой вкладке (или в соседней карточке той же работы) — показываем сразу.
    chrome.storage.onChanged.addListener(async (changes, area) => {
      if (area !== 'local') return;
      if (changes.lang) await FBS.loadLanguage();
      if (changes.format) for (const box of boxes) (box.format = changes.format.newValue || 'txt'), render(box);
      for (const box of boxes) {
        const change = changes[key(box.id)];
        if (change) show(box, change.newValue);
        else if (changes.lang) render(box);
      }
    });
  }

  init();
})();
