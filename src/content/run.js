// Точка входа во вкладке: узнать сайт → собрать работу → сохранить файл, всё с плашкой прогресса.
(function () {
  const FBS = (globalThis.FBS = globalThis.FBS || {});
  if (FBS.start) return;
  let busy = false;

  // Скачали работу AO3 — у «Моего статуса» ставится галочка «Скачано» (Читаю/Прочитано не меняется).
  // Заодно запоминаются дата обновления и число глав из скачанной работы — «Есть обновление!» пропадает.
  async function markDownloaded(workId, work) {
    const key = `ao3:${workId}`;
    const saved = (await chrome.storage.local.get(key))[key];
    const s = FBS.ao3StatusOf(saved)?.s;
    const stats = work.meta?.map((m) => m.value).join(' ') ?? '';
    const date = (stats.match(/(?:Updated|Completed):\s*(\d{4}-\d{2}-\d{2})/) ?? stats.match(/Published:\s*(\d{4}-\d{2}-\d{2})/))?.[1];
    // Копия из архива может быть старше того, что уже запомнено, — берём более позднюю дату.
    const upd = [saved?.upd, date].filter(Boolean).sort().pop();
    const found = Number(stats.match(/Chapters:\s*(\d+)/)?.[1]) || null;
    const ch = Math.max(saved?.ch || 0, found || 0) || null;
    const title = work.title || saved?.title || '';
    const now = Date.now();
    // Даты статусов сохраняем; дата «скачано» — последнего скачивания.
    const old = FBS.ao3StatusOf(saved);
    const d = { ...(saved?.d ?? (old?.s && saved.at ? { [old.s]: saved.at } : {})), dl: now };
    await chrome.storage.local.set({
      [key]: { ...(s && { s }), dl: true, title, at: now, ...(upd && { upd }), ...(ch && { ch }), d },
    });
  }

  /**
   * background — скачивание по ссылке в фоновой вкладке: ход и итог ещё и сообщениями —
   * окошку расширения (показать) и фоновому скрипту (закрыть вкладку или показать её с ошибкой).
   * translate — HTML с переводом браузера (translated.js): работа показывается во вкладке,
   * сохраняется после того, как пользователь нажмёт «Перевести».
   */
  async function start(format, { background = false, translate = false } = {}) {
    await FBS.loadLanguage();
    const { overlay, platforms, output, sites, t } = FBS;
    const tell = (message) => background && chrome.runtime.sendMessage(message).catch(() => {});
    const working = (text, detail, onClose) => {
      overlay.working(text, detail, onClose);
      tell({ type: 'bg-progress', text, detail });
    };
    const fail = (text, detail) => {
      overlay.error(text, detail);
      tell({ type: 'bg-done', ok: false, text, detail });
    };
    if (busy) {
      // Висит сохранение с переводом (например, ждёт «Перевести») — отменяем его и начинаем заново.
      if (!FBS.translated?.cancel()) return overlay.working(t('runBusy'));
      while (busy) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const found = platforms.detect(location.href);
    if (!found) return fail(t('runUnsupportedSite'));
    const { platform, workId } = found;
    if (!workId) return fail(t('runOpenWorkPage'), platform.name);
    const site = sites[platform.id];
    if (!platform.ready || !site) return fail(t('runPlatformSoon', platform.name));

    busy = true;
    try {
      const work = await site.fetchWork(workId, (stage, detail) => working(stage, detail ?? platform.name));
      working(t('runBuilding', format.toUpperCase()), work.title);
      const file = output.build(work, format);
      // Перевод пока отключён: translated.js не внедряется (см. CONTENT_FILES в background.js).
      const withTranslation = Boolean(FBS.translated) && translate && format === 'html';
      const name = withTranslation ? await FBS.translated.run(work, file, working) : (output.save(file), file.name);
      const chapters = work.chapters.length;
      if (platform.id === 'ao3') await markDownloaded(workId, work).catch(() => {});
      // Счётчик для просьбы об оценке; если хранилище недоступно — просто не просим.
      const askRating = await FBS.rating.countDownload().catch(() => false);
      const text = withTranslation ? t('trSaved') : work.copy ? t('runSavedCopy', work.copy) : t('runSaved');
      const detail = t('runSavedDetail', name, chapters);
      // Фоновую вкладку никто не видит — оценку попросим при следующем скачивании на виду.
      overlay.done(text, detail, askRating && !background ? { onRate: FBS.rating.rate, onLater: FBS.rating.later } : undefined);
      tell({ type: 'bg-done', ok: true, text, detail });
    } catch (error) {
      if (FBS.translated && error instanceof FBS.translated.Cancelled) return overlay.hide();
      const known = error instanceof site.SiteError;
      fail(known ? error.message : t('runFailed'), known ? platform.name : String(error));
      if (!known) console.error('[FanBooks Saver]', error);
    } finally {
      busy = false;
    }
  }

  FBS.start = start;
})();
