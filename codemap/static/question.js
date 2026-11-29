const questionPanel = document.querySelector('.question-panel');

if (questionPanel) {
  const workspace = document.querySelector('.workspace');
  const trigger = workspace.querySelector('.question-trigger');
  const dismiss = questionPanel.querySelector('.question-dismiss');
  const separateQuestionView = matchMedia('(max-width: 60rem)');
  const tablist = questionPanel.querySelector('.question-tabs');
  const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'), (button) => {
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    return { button, panel, body: panel.querySelector('.question-body'), scrollTop: 0 };
  });
  const [questions, map, search] = tabs;
  const questionForm = questionPanel.querySelector('.question-form');
  const input = questionForm.elements.question;
  const submit = questionForm.querySelector('button');
  const questionStatus = questionForm.querySelector('.question-status');
  const questionError = questionForm.querySelector('.question-error');
  const historyEntries = questions.panel.querySelector('.question-entries');
  const historyStatus = questions.panel.querySelector('.history-status');
  const historyError = questions.panel.querySelector('.history-error');
  const historyRetry = questions.panel.querySelector('.history-retry');
  const mapEntries = map.panel.querySelector('.question-entries');
  const mapStatus = map.panel.querySelector('.map-status');
  const mapError = map.panel.querySelector('.map-error');
  const mapAction = map.panel.querySelector('.map-action');
  const guideEntries = map.panel.querySelector('.guide-entries');
  const guideStatus = map.panel.querySelector('.guide-status');
  const guideError = map.panel.querySelector('.guide-error');
  const guideRetry = map.panel.querySelector('.guide-retry');
  const searchForm = search.panel.querySelector('.search-form');
  const searchInput = searchForm.elements.query;
  const searchSubmit = searchForm.querySelector('button');
  const searchStatus = search.panel.querySelector('.search-status');
  const searchError = search.panel.querySelector('.search-error');
  const searchResults = search.panel.querySelector('.search-results');
  const graphButton = questionPanel.querySelector('.graph-open');
  const graphView = workspace.querySelector('.graph-view');
  const graphStatus = graphView.querySelector('.graph-status');
  const graphError = graphView.querySelector('.graph-error');
  const graphRetry = graphView.querySelector('.graph-retry');
  const sourceError = questionPanel.querySelector('.question-source-error');
  const entryTemplate = questionPanel.querySelector('.question-entry-template');
  const sourceTemplate = questionPanel.querySelector('.question-source-template');
  const { repository, sha, historyUrl, mapUrl, guideUrl, searchUrl } = questionPanel.dataset;
  const snapshot = { repository, sha };
  let activeTab = questions;
  let showLatestQuestion = false;
  let mapMethod = 'GET';
  let displayedMap;
  let guideLoading = false;
  let guideLoaded = false;
  let graphLoading = false;
  let graphLoaded = false;
  let graphPayload;
  let sourceReturnLink;
  let navigation;

  function saveScroll() {
    if (!questionPanel.hidden) activeTab.scrollTop = activeTab.body.scrollTop;
  }

  function restoreScroll() {
    if (questionPanel.hidden) return;
    if (activeTab === questions && showLatestQuestion) {
      questions.body.scrollTop = questions.body.scrollHeight;
      questions.scrollTop = questions.body.scrollTop;
      showLatestQuestion = false;
      return;
    }
    activeTab.body.scrollTop = activeTab.scrollTop;
  }

  function setPanelOpen(open) {
    saveScroll();
    questionPanel.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    restoreScroll();
  }

  function focusPanel() {
    let target = activeTab.button;
    if (activeTab === questions) target = input;
    if (activeTab === search) target = searchInput;
    if (separateQuestionView.matches && sourceReturnLink) {
      target = activeTab.panel.contains(sourceReturnLink) ? sourceReturnLink : activeTab.button;
    }
    sourceReturnLink = undefined;
    target.focus({ preventScroll: true });
  }

  function showTab(tab) {
    if (tab === activeTab) return;
    saveScroll();
    activeTab.panel.hidden = true;
    activeTab.button.setAttribute('aria-selected', 'false');
    activeTab.button.tabIndex = -1;
    activeTab = tab;
    tab.panel.hidden = false;
    tab.button.setAttribute('aria-selected', 'true');
    tab.button.tabIndex = 0;
    sourceError.hidden = true;
    restoreScroll();
    if (tab === map) {
      if (guideError.hidden) loadGuide();
      if (mapError.hidden) updateMap('GET');
    }
  }

  for (const tab of tabs) {
    tab.button.addEventListener('click', () => showTab(tab));
  }

  tablist.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    const nextIndex = (tabs.indexOf(activeTab) + direction + tabs.length) % tabs.length;
    const nextTab = tabs[nextIndex];
    showTab(nextTab);
    nextTab.button.focus();
  });

  function focusSource() {
    const target = workspace.querySelector('.source-scroll') || workspace.querySelector('.file-view .github-link');
    target?.focus({ preventScroll: true });
    return Boolean(target);
  }

  function showSourceRange(focus = false) {
    const range = workspace.querySelector('.source-range');
    if (range) range.closest('.source-scroll').scrollTop = range.offsetTop;
    if (focus) focusSource();
  }

  function returnToWorkbench() {
    sourceReturnLink = undefined;
    setPanelOpen(false);
    if (separateQuestionView.matches) setGraphOpen(false);
    if (separateQuestionView.matches && workspace.querySelector('.file-view')) {
      workspace.dataset.mobileView = 'file';
      if (focusSource()) return;
    }
    trigger.focus({ preventScroll: true });
  }

  trigger.addEventListener('click', () => {
    workspace.querySelector('.repository-switch').open = false;
    setPanelOpen(true);
    focusPanel();
  });

  dismiss.addEventListener('click', returnToWorkbench);
  questionPanel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') returnToWorkbench();
  });

  function snapshotUrl(url) {
    const target = new URL(url, location.href);
    for (const [name, value] of Object.entries(snapshot)) target.searchParams.set(name, value);
    return target;
  }

  async function requestJson(url, fallback, payload) {
    const options = { cache: 'no-store' };
    if (payload) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(payload);
    }
    const response = await fetch(url, options).catch(() => {
      throw new Error(fallback);
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data === null) {
      throw new Error(typeof data?.detail === 'string' ? data.detail : fallback);
    }
    return data;
  }

  async function requestAnswer(payload) {
    const fallback = 'Не удалось получить ответ. Попробуйте ещё раз.';
    if (!questionForm.dataset.streamUrl || !window.ReadableStream || !window.TextDecoder) {
      return requestJson(questionForm.action, fallback, payload);
    }
    const response = await fetch(questionForm.dataset.streamUrl, {
      method: 'POST', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(payload),
    }).catch(() => { throw new Error(fallback); });
    if (!response.ok || !response.body) {
      const data = await response.json().catch(() => null);
      throw new Error(typeof data?.detail === 'string' ? data.detail : fallback);
    }

    const descriptions = {
      searching: 'Ищем фрагменты…',
      generating: 'Готовим ответ…',
      verifying: 'Проверяем источники…',
    };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { value, done } = await reader.read().catch(() => { throw new Error(fallback); });
        buffer += decoder.decode(value, { stream: !done });
        const frames = buffer.split('\n\n');
        buffer = frames.pop();
        for (const frame of frames) {
          const [name, body] = frame.split('\n');
          if (!name.startsWith('event: ') || !body?.startsWith('data: ')) continue;
          const data = JSON.parse(body.slice(6));
          if (name === 'event: done') return data;
          if (name === 'event: error') throw new Error(data.message || fallback);
          if (name === 'event: stage' && descriptions[data.stage]) {
            questionStatus.textContent = descriptions[data.stage];
          }
        }
        if (done) break;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    throw new Error(fallback);
  }

  function renderSource(source) {
    const item = sourceTemplate.content.firstElementChild.cloneNode(true);
    const lines = source.start_line === source.end_line
      ? String(source.start_line)
      : source.start_line + '–' + source.end_line;
    item.querySelector('.question-file-link').href = source.file_url;
    item.querySelector('.question-source-path').textContent = source.path;
    item.querySelector('.question-source-lines').textContent = lines;
    const githubLink = item.querySelector('.question-github-link');
    githubLink.href = source.github_url;
    githubLink.setAttribute('aria-label', 'Открыть на GitHub ' + source.path + ', строки ' + lines);
    return item;
  }

  function renderEntry(title, text, sources) {
    const entry = entryTemplate.content.cloneNode(true);
    entry.querySelector('h3').textContent = title;
    const description = entry.querySelector('p');
    for (const [index, fragment] of text.split(/`([^`\n]+)`/).entries()) {
      if (index % 2 === 0) {
        description.append(fragment);
      } else {
        const code = document.createElement('code');
        code.textContent = fragment;
        description.append(code);
      }
    }
    entry.querySelector('.question-sources').append(...sources.map(renderSource));
    return entry;
  }

  function renderQuestion({ question, answer, sources }) {
    return renderEntry(question, answer ?? 'Недостаточно данных', sources);
  }

  async function loadHistory() {
    if (document.activeElement === historyRetry) questions.body.focus({ preventScroll: true });
    historyRetry.hidden = true;
    historyError.hidden = true;
    historyStatus.textContent = 'Загружаем историю…';
    submit.disabled = true;
    try {
      const entries = await requestJson(snapshotUrl(historyUrl), 'Не удалось загрузить историю вопросов.');
      historyEntries.replaceChildren(...entries.map(renderQuestion));
      historyStatus.textContent = entries.length ? '' : 'В этом снимке пока нет вопросов';
      showLatestQuestion = true;
      if (activeTab === questions) restoreScroll();
    } catch (error) {
      historyStatus.textContent = '';
      historyError.textContent = error.message;
      historyError.hidden = false;
      historyRetry.hidden = false;
    } finally {
      submit.disabled = false;
    }
  }

  historyRetry.addEventListener('click', loadHistory);
  questionForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const question = input.value.trim();
    questionError.hidden = true;
    if (!question) {
      questionError.textContent = 'Введите вопрос по коду.';
      questionError.hidden = false;
      input.focus();
      return;
    }

    const restoreInputFocus = document.activeElement === submit;
    submit.disabled = true;
    historyRetry.disabled = true;
    input.readOnly = true;
    questionStatus.textContent = 'Ищем фрагменты и готовим ответ…';
    try {
      const result = await requestAnswer({ question, ...snapshot });
      historyEntries.append(renderQuestion({ question, ...result }));
      historyStatus.textContent = '';
      input.value = '';
      if (activeTab === questions && !questionPanel.hidden) {
        showLatestQuestion = true;
        restoreScroll();
      }
    } catch (error) {
      questionError.textContent = error.message;
      questionError.hidden = false;
    } finally {
      submit.disabled = false;
      historyRetry.disabled = false;
      input.readOnly = false;
      questionStatus.textContent = '';
      if (restoreInputFocus && document.activeElement === document.body && !questionPanel.hidden && activeTab === questions) {
        input.focus({ preventScroll: true });
      }
    }
  });

  async function updateMap(method) {
    if (mapAction.getAttribute('aria-disabled') === 'true') return;
    mapMethod = method;
    const building = method === 'POST';
    mapError.hidden = true;
    mapAction.setAttribute('aria-disabled', 'true');
    if (building || !mapEntries.firstElementChild) {
      mapStatus.textContent = building ? 'Строим карту…' : 'Загружаем карту…';
    }
    try {
      const { groups } = await (building
        ? requestJson(mapUrl, 'Не удалось построить карту.', snapshot)
        : requestJson(snapshotUrl(mapUrl), 'Не удалось загрузить карту.'));
      const focusResults = document.activeElement === mapAction && groups.length > 0;
      const mapContent = JSON.stringify(groups);
      if (mapContent !== displayedMap) {
        if (activeTab === map) saveScroll();
        mapStatus.textContent = '';
        mapEntries.replaceChildren(...groups.map(({ name, description, sources }) => renderEntry(name, description, sources)));
        displayedMap = mapContent;
        if (activeTab === map) restoreScroll();
      }
      mapAction.hidden = groups.length > 0;
      mapAction.textContent = 'Построить карту';
      mapMethod = 'POST';
      if (focusResults) map.body.focus({ preventScroll: true });
    } catch (error) {
      mapError.textContent = error.message;
      mapError.hidden = false;
      mapAction.textContent = 'Повторить';
      mapAction.hidden = false;
    } finally {
      mapAction.removeAttribute('aria-disabled');
      mapStatus.textContent = '';
    }
  }

  mapAction.addEventListener('click', () => updateMap(mapMethod));

  async function loadGuide() {
    if (guideLoading || guideLoaded) return;
    guideLoading = true;
    if (document.activeElement === guideRetry) map.body.focus({ preventScroll: true });
    guideRetry.hidden = true;
    guideError.hidden = true;
    guideStatus.textContent = 'Загружаем путеводитель…';
    try {
      const guide = await requestJson(snapshotUrl(guideUrl), 'Не удалось загрузить путеводитель.');
      const sections = [
        ['entry_points', 'Точки входа'],
        ['central_modules', 'Центральные модули'],
        ['reading_order', 'Порядок чтения'],
      ];
      for (const [key, title] of sections) {
        if (!guide[key].length) continue;
        const group = document.createElement('section');
        group.className = 'question-entry';
        const heading = document.createElement('h3');
        heading.textContent = title;
        const list = document.createElement(key === 'reading_order' ? 'ol' : 'ul');
        list.className = 'question-sources';
        list.setAttribute('role', 'list');
        for (const { source, description } of guide[key]) {
          const item = renderSource(source);
          if (description) {
            const detail = document.createElement('p');
            detail.className = 'guide-description';
            detail.textContent = description;
            item.append(detail);
          }
          list.append(item);
        }
        group.append(heading, list);
        guideEntries.append(group);
      }
      guideStatus.textContent = guideEntries.firstElementChild ? '' : 'В снимке нет файлов для путеводителя';
      guideLoaded = true;
    } catch (error) {
      guideStatus.textContent = '';
      guideError.textContent = error.message;
      guideError.hidden = false;
      guideRetry.hidden = false;
    } finally {
      guideLoading = false;
    }
  }

  guideRetry.addEventListener('click', loadGuide);

  searchForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (searchSubmit.getAttribute('aria-disabled') === 'true') return;
    const query = searchInput.value.trim();
    searchError.hidden = true;
    if (!query) {
      searchError.textContent = 'Введите запрос для поиска.';
      searchError.hidden = false;
      searchInput.focus();
      return;
    }

    const mode = searchForm.elements.mode?.value ?? 'text';
    const url = snapshotUrl(searchUrl);
    url.searchParams.set('query', query);
    url.searchParams.set('mode', mode);
    searchSubmit.setAttribute('aria-disabled', 'true');
    searchStatus.textContent = 'Ищем фрагменты…';
    searchResults.replaceChildren();
    search.scrollTop = 0;
    if (activeTab === search) restoreScroll();
    try {
      const { hits, semantic_available: semanticAvailable } = await requestJson(url, 'Не удалось выполнить поиск.');
      if (mode === 'semantic' && !semanticAvailable) {
        throw new Error('Смысловой поиск сейчас недоступен. Можно выполнить поиск по тексту.');
      }
      searchResults.replaceChildren(...hits.map((hit) => {
        const item = renderSource(hit);
        const preview = document.createElement('pre');
        preview.className = 'search-preview';
        preview.textContent = hit.text;
        item.append(preview);
        return item;
      }));
      searchStatus.textContent = hits.length ? `Показано фрагментов — ${hits.length}` : 'Совпадений не найдено';
    } catch (error) {
      searchStatus.textContent = '';
      searchError.textContent = error.message;
      searchError.hidden = false;
    } finally {
      searchSubmit.removeAttribute('aria-disabled');
    }
  });

  function setGraphOpen(open) {
    graphView.hidden = !open;
    graphButton.setAttribute('aria-expanded', String(open));
    if (open) workspace.dataset.centerView = 'graph';
    else delete workspace.dataset.centerView;
  }

  function closeGraph() {
    setGraphOpen(false);
    workspace.dataset.mobileView = 'file';
    if (separateQuestionView.matches) setPanelOpen(false);
  }

  async function loadGraph() {
    if (graphLoading || graphLoaded) return;
    graphLoading = true;
    graphRetry.hidden = true;
    graphError.hidden = true;
    graphStatus.textContent = 'Загружаем граф…';
    try {
      graphPayload ??= await Promise.all([
        import('./import-graph.mjs'),
        requestJson(snapshotUrl(graphView.dataset.url), 'Не удалось загрузить граф импортов.'),
      ]);
      if (!graphView.clientWidth) {
        graphStatus.textContent = '';
        return;
      }
      const [{ renderImportGraph }, data] = graphPayload;
      if (data.nodes.length) {
        const controls = graphView.querySelector('.graph-controls');
        controls.hidden = false;
        renderImportGraph(graphView, data, (url) => navigateWorkbench(url, { graphFile: true }));
      }
      graphStatus.textContent = data.edges.length
        ? 'Стрелки направлены к импортируемым файлам.'
        : data.nodes.length ? 'Внутренние импорты не найдены.' : 'В снимке нет Python-файлов.';
      graphLoaded = true;
    } catch (error) {
      graphView.querySelector('.graph-controls').hidden = true;
      graphStatus.textContent = '';
      graphError.textContent = error instanceof Error && error.message.startsWith('Снимок изменился')
        ? error.message : 'Не удалось загрузить граф импортов.';
      graphError.hidden = false;
      graphRetry.hidden = false;
    } finally {
      graphLoading = false;
    }
  }

  graphButton.addEventListener('click', () => {
    if (!graphView.hidden) {
      closeGraph();
      if (questionPanel.hidden) focusSource();
      return;
    }
    showTab(map);
    setGraphOpen(true);
    if (separateQuestionView.matches) setPanelOpen(false);
    graphView.focus({ preventScroll: true });
    loadGraph();
  });

  graphView.querySelector('.graph-close').addEventListener('click', () => {
    closeGraph();
    focusSource();
  });

  graphRetry.addEventListener('click', () => {
    graphView.focus({ preventScroll: true });
    loadGraph();
  });

  async function navigateWorkbench(url, { sourceLink, graphFile = false, restoreView } = {}) {
    const navigationError = graphFile ? graphError : sourceError;
    navigationError.hidden = true;
    navigation?.abort();
    const request = new AbortController();
    navigation = request;

    try {
      const response = await fetch(url, { signal: request.signal });
      if (!response.ok) throw new Error('Source unavailable');
      const page = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (request.signal.aborted) return;
      const nextPanel = page.querySelector('.question-panel');
      const nextWorkbench = page.querySelector('.workbench');
      if (nextPanel?.dataset.repository !== repository || nextPanel.dataset.sha !== sha
          || !nextWorkbench || (sourceLink && !nextWorkbench.querySelector('.source-range'))
          || (graphFile && nextWorkbench.querySelector('.tree-link[aria-current]')?.title !== new URL(url).searchParams.get('file'))) {
        throw new Error('Source snapshot changed');
      }

      if (sourceLink || graphFile) {
        history.replaceState({
          codemapSource: true, panelOpen: !questionPanel.hidden, mobileView: workspace.dataset.mobileView,
          graphOpen: !graphView.hidden,
        }, '');
        history.pushState({ codemapSource: true, panelOpen: !separateQuestionView.matches, mobileView: 'file' }, '', url);
      }
      workspace.querySelector('.workbench').replaceWith(nextWorkbench);
      workspace.querySelector('.import-form').action = page.querySelector('.import-form').action;
      workspace.dataset.mobileView = restoreView?.mobileView ?? 'file';
      setGraphOpen(Boolean(restoreView?.graphOpen));
      if (restoreView) {
        setPanelOpen(restoreView.panelOpen);
      } else if (separateQuestionView.matches) {
        sourceReturnLink = sourceLink;
        setPanelOpen(false);
      }

      workspace.querySelector('.tree-link[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const panelCoversCode = !questionPanel.hidden && separateQuestionView.matches;
      if (restoreView && panelCoversCode) focusPanel();
      else if (!graphView.hidden) graphView.focus({ preventScroll: true });
      else showSourceRange(!panelCoversCode);
    } catch {
      if (request.signal.aborted) return;
      if (restoreView) {
        location.reload();
      } else {
        navigationError.textContent = graphFile
          ? 'Не удалось открыть файл текущего снимка. Повторите переход.'
          : 'Не удалось открыть источник. Повторите переход.';
        navigationError.hidden = false;
      }
    }
  }

  questionPanel.addEventListener('click', (event) => {
    const link = event.target.closest('.question-file-link');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateWorkbench(link.href, { sourceLink: link });
  });

  window.addEventListener('popstate', (event) => {
    if (event.state?.codemapSource) navigateWorkbench(location.href, { restoreView: event.state });
  });

  trigger.hidden = false;
  const requestedFile = new URLSearchParams(location.search).has('file');
  setPanelOpen(!separateQuestionView.matches || !requestedFile);
  showSourceRange();
  loadHistory();
}
