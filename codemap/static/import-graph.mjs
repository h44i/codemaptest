import cytoscape from './vendor/cytoscape.esm.min.mjs';
import { dependencyLayers, loadOrder, fileRole, plural, ROLES } from './dependency-layers.mjs';
import { mountSplitter } from './splitter.mjs';

function graphStyle(canvas) {
  const colors = getComputedStyle(canvas);
  const token = (name, fallback) => colors.getPropertyValue(name).trim() || fallback;
  return [
    {
      selector: 'node',
      style: {
        shape: 'round-rectangle', width: 'data(width)', height: 'data(width)',
        label: 'data(label)', color: token('--selected-ink'), 'font-family': token('--mono').split(',')[0].replaceAll("'", ''), 'font-size': 12,
        'text-valign': 'center', 'text-halign': 'center', 'text-wrap': 'ellipsis',
        'text-max-width': (node) => node.data('width') - 16, 'min-zoomed-font-size': 5,
        'background-color': token('--selected'), 'border-color': token('--accent'), 'border-width': 1,
      },
    },
    {
      selector: 'edge',
      style: {
        width: 1.5, 'curve-style': 'bezier', 'line-color': token('--control-line'),
        'target-arrow-shape': 'triangle', 'target-arrow-color': token('--accent'),
      },
    },
    ...Object.keys(ROLES).map((role) => ({
      selector: `node.role-${role}`,
      style: { 'background-color': token(`--role-${role}-bg`, token('--selected')), 'border-color': token(`--role-${role}`, token('--accent')), 'border-width': 1.5 },
    })),
    { selector: 'node.is-muted', style: { opacity: token('--graph-muted-node-opacity', .35) } },
    { selector: 'edge.is-muted', style: { opacity: token('--graph-muted-edge-opacity', .17) } },
    {
      selector: 'edge.is-related',
      style: { width: 2.5, 'line-color': token('--accent'), 'z-index': 1 },
    },
    {
      selector: 'node.is-focused',
      style: { 'border-width': 4, 'z-index': 2 },
    },
    { selector: 'node.is-filtered', style: { display: 'none' } },
  ];
}


const base = (path) => path.split('/').at(-1);
const folder = (path) => path.split('/').slice(0, -1).join('/');
const files = (count) => `${count} ${plural(count, 'файл', 'файла', 'файлов')}`;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const lineText = (lines) => (lines.length === 1 ? `стр. ${lines[0]}` : `стр. ${lines.join(', ')}`);

// Panel with a plain-language description of the selected file and its links.
const COLLAPSED_KEY = 'codemap.graph-details-collapsed';

function readCollapsed() {
  try { return localStorage.getItem(COLLAPSED_KEY) === '1'; } catch { return false; }
}

function createDetails(nodes, edges, roleOf, insightUrl, onSelect, onOpen, onClose, onCollapse) {
  const dock = element('div', 'graph-dock');
  dock.hidden = true;
  const resizer = element('div', 'graph-dock-resize');
  const panel = element('section', 'graph-details');
  panel.setAttribute('aria-label', 'Связи выбранного файла');
  dock.append(resizer, panel);
  const insights = new Map();
  let collapsed = readCollapsed();
  let request;
  let renderId = 0;
  const symbols = new Map(nodes.map(({ path, symbols: list }) => [path, list ?? []]));
  const outgoing = new Map(nodes.map(({ path }) => [path, []]));
  const incoming = new Map(nodes.map(({ path }) => [path, []]));
  for (const edge of edges) {
    outgoing.get(edge.source)?.push(edge);
    incoming.get(edge.target)?.push(edge);
  }
  for (const list of [...outgoing.values(), ...incoming.values()]) {
    list.sort((a, b) => Math.min(...a.lines) - Math.min(...b.lines));
  }

  const fileButton = (path, current = false) => {
    const button = element('button', current ? 'graph-link is-current' : 'graph-link', base(path));
    button.type = 'button';
    button.title = path;
    if (current) button.disabled = true;
    else button.addEventListener('click', () => onSelect(path));
    return button;
  };

  function card(title, count, lead) {
    const block = element('div', 'graph-card');
    const head = element('h3');
    head.append(title);
    if (count !== undefined) head.append(element('span', 'graph-count', String(count)));
    block.append(head);
    if (lead) block.append(element('p', 'graph-lead', lead));
    return block;
  }

  function names(list) {
    const row = element('span', 'graph-chips');
    for (const name of list) row.append(element('code', 'graph-chip', name));
    return row;
  }

  function usesList(uses) {
    const list = element('ul', 'graph-uses');
    for (const use of uses) {
      const item = element('li');
      const who = use.owner === '<модуль>' ? element('span', 'graph-who', 'сам модуль') : element('code', 'graph-who', `${use.owner}()`);
      item.append(who, element('span', 'graph-verb', ' использует '), element('code', 'graph-what', use.name), element('span', 'graph-line', ` · стр. ${use.line}`));
      list.append(item);
    }
    return list;
  }

  function edgeCard(edge, other, verb) {
    const row = element('div', 'graph-edge');
    const title = element('p', 'graph-edge-title');
    title.append(fileButton(other), element('span', 'graph-verb', `${verb} `), names(edge.names), element('span', 'graph-line', ` · ${lineText(edge.lines)}`));
    row.append(title);
    if (edge.uses.length) row.append(usesList(edge.uses));
    return row;
  }

  function insightCard(path, symbolItems, subtitle) {
    const block = element('div', 'graph-card graph-insight');
    const id = renderId;

    function show(result) {
      block.replaceChildren();
      if (!result.available) {
        block.hidden = !result.reason;
        block.append(element('p', 'graph-lead', result.reason));
        return;
      }
      const { insight } = result;
      const head = element('h3', '', 'Что это за файл');
      head.append(element('span', 'graph-ai-badge', 'описание от ИИ'));
      block.append(head);
      const title = element('p', 'graph-ai-name');
      title.append(element('strong', '', insight.title), element('span', 'graph-ai-kind', insight.kind));
      block.append(title, element('p', '', insight.purpose));
      if (insight.flow) block.append(element('p', 'graph-lead', insight.flow));
      block.append(element('p', 'graph-lead graph-ai-note', 'ИИ читал только код этого файла и его связи, поэтому возможны неточности.'));
      subtitle.textContent = insight.title;
      for (const part of insight.parts) {
        const item = symbolItems.get(part.name);
        if (item) item.append(element('span', 'graph-ai-summary', part.summary));
      }
    }

    function fail(message) {
      block.replaceChildren(element('p', 'graph-lead', `Не удалось получить описание: ${message}`));
      const retry = element('button', 'graph-link', 'Повторить');
      retry.type = 'button';
      retry.addEventListener('click', load);
      block.append(retry);
    }

    function load() {
      if (insights.has(path)) { show(insights.get(path)); return; }
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      block.replaceChildren(element('p', 'graph-lead graph-loading', 'ИИ читает файл и готовит описание…'));
      block.setAttribute('role', 'status');
      fetch(`${insightUrl}&path=${encodeURIComponent(path)}`, { signal, headers: { Accept: 'application/json' } })
        .then(async (response) => {
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : `ошибка ${response.status}`);
          return data;
        })
        .then((data) => {
          insights.set(path, data);
          if (id === renderId) show(data);
        })
        .catch((error) => { if (!signal.aborted && id === renderId) fail(error.message); });
    }

    if (insightUrl) load(); else block.hidden = true;
    return block;
  }

  function render(path) {
    panel.replaceChildren();
    renderId += 1;
    request?.abort();
    if (!path || collapsed) { dock.hidden = true; return; }
    dock.hidden = false;
    const role = roleOf(path);
    const out = outgoing.get(path);
    const inn = incoming.get(path);
    const defined = symbols.get(path) ?? [];

    const head = element('header', 'graph-details-head');
    const titles = element('div', 'graph-details-title');
    const name = element('h2', '', base(path));
    name.append(element('span', `graph-role role-${role}`, ROLES[role].title));
    const subtitle = element('p', 'graph-ai-title');
    titles.append(name, subtitle, element('p', 'graph-path', folder(path) || 'корень проекта'));
    const actions = element('div', 'graph-details-actions');
    const open = element('button', 'command', 'Открыть код');
    open.type = 'button';
    open.addEventListener('click', onOpen);
    const close = element('button', 'command', 'Закрыть');
    close.type = 'button';
    close.addEventListener('click', onClose);
    const hide = element('button', 'command', 'Скрыть панель');
    hide.type = 'button';
    hide.title = 'Скрыть панель целиком. Вернуть её можно кнопкой «Показать описание» над графом.';
    hide.addEventListener('click', onCollapse);
    actions.append(open, close, hide);
    head.append(titles, actions);

    const summary = element('p', 'graph-summary');
    const parts = [];
    parts.push(defined.length ? `определяет ${defined.length} ${plural(defined.length, 'функцию или класс', 'функции или класса', 'функций и классов')}` : 'своих функций и классов не определяет');
    parts.push(out.length ? `использует ${files(out.length)}` : 'не использует другие файлы проекта');
    parts.push(inn.length ? `нужен ${files(inn.length)}` : 'другие файлы его не импортируют');
    summary.textContent = `${ROLES[role].hint} Он ${parts.join(', ')}.`;

    const symbolItems = new Map();
    const defines = card('Что внутри', defined.length, defined.length ? '' : 'Только код верхнего уровня, без функций и классов.');
    if (defined.length) {
      const list = element('ul', 'graph-symbols');
      for (const symbol of defined) {
        const item = element('li');
        symbolItems.set(symbol.name, item);
        item.append(
          element('span', `graph-kind kind-${symbol.kind}`, symbol.kind === 'class' ? 'класс' : 'функция'),
          element('code', 'graph-what', symbol.kind === 'class' ? symbol.name : `${symbol.name}()`),
          element('span', 'graph-line', ` · стр. ${symbol.line}`),
        );
        if (symbol.doc) item.append(element('span', 'graph-doc', symbol.doc));
        list.append(item);
      }
      defines.append(list);
    }

    const takes = card('Что берёт у других', out.length, out.length ? 'Файлы, к которым обращается этот файл — в порядке импортов.' : 'Ничего: файл самодостаточен.');
    for (const edge of out) takes.append(edgeCard(edge, edge.target, ': нужны'));

    const gives = card('Кто им пользуется', inn.length, inn.length ? 'Файлы, которые импортируют этот.' : 'Его никто не импортирует: это точка входа, тест или неиспользуемый файл.');
    for (const edge of inn) gives.append(edgeCard(edge, edge.source, ': берёт'));

    const order = loadOrder(path, edges);
    const sequence = card('Порядок загрузки', undefined,
      order.length > 1 ? 'Python подключает файлы слева направо: сначала то, от чего зависят следующие.' : 'Файл не зависит от других файлов проекта, поэтому загружается сам по себе.');
    if (order.length > 1) {
      const chain = element('ol', 'graph-chain');
      for (const item of order) {
        const entry = element('li');
        entry.append(fileButton(item, item === path));
        chain.append(entry);
      }
      sequence.append(chain);
    }
    panel.append(head, summary, insightCard(path, symbolItems, subtitle), defines, takes, gives, sequence);
    panel.scrollTop = 0;
  }

  function setCollapsed(value) {
    collapsed = value;
    try { localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0'); } catch { /* Kept until the page closes. */ }
  }

  return { panel: dock, resizer, render, setCollapsed, isCollapsed: () => collapsed };
}

function createKey(roles, onShow) {
  const key = element('div', 'graph-key');
  const show = element('button', 'command graph-show-details', 'Показать описание');
  show.type = 'button';
  show.addEventListener('click', onShow);
  key.show = show;
  key.append(element('span', 'graph-key-hint', 'Нажмите на файл, чтобы увидеть, с чем он связан.'), show);
  for (const role of roles) {
    const item = element('span', 'graph-key-item');
    item.title = ROLES[role].hint;
    item.append(element('i', `graph-swatch role-${role}`), ROLES[role].title);
    key.append(item);
  }
  return key;
}

export function renderImportGraph(view, { nodes, edges, insight_url: insightUrl }, openFile) {
  const canvas = view.querySelector('.graph-canvas');
  const controls = view.querySelector('.graph-controls');
  const picker = controls.elements.file;
  const query = controls.elements['graph-query'];
  const layout = controls.elements.layout;
  const open = controls.querySelector('button[type="submit"]');
  const fitButton = view.querySelector('.graph-fit');
  const zoomIn = view.querySelector('.graph-zoom-in');
  const zoomOut = view.querySelector('.graph-zoom-out');
  const status = view.querySelector('.graph-selection-status');
  const listeners = new AbortController();
  const { signal } = listeners;
  const columns = Math.ceil(Math.sqrt(nodes.length));
  const paths = nodes.map(({ path }) => path);
  const coseLayout = { name: 'cose', animate: false, fit: false, componentSpacing: 28, idealEdgeLength: 64 };
  const layersFirst = nodes.length > 220;
  function layeredPositions() {
    const positions = new Map();
    dependencyLayers(paths, edges).forEach((layer, row) => {
      layer.forEach((path, column) => positions.set(path, { x: (column - (layer.length - 1) / 2) * 210, y: row * 112 }));
    });
    return positions;
  }
  let layerPositions = layersFirst ? layeredPositions() : null;
  const importers = new Map(paths.map((path) => [path, new Set()]));
  for (const { source, target } of edges) importers.get(target).add(source);
  const importCount = new Map(paths.map((path) => [path, new Set()]));
  for (const { source, target } of edges) importCount.get(source).add(target);
  const roles = new Map(paths.map((path) => [path, fileRole(path, importers.get(path).size, importCount.get(path).size)]));
  const roleOf = (path) => roles.get(path);
  const details = createDetails(
    nodes, edges, roleOf, insightUrl, (path) => selectPath(path),
    () => { if (selectedPath) openFile(graph.getElementById(selectedPath).data('url')); }, () => selectPath(''),
    () => { details.setCollapsed(true); syncKey(); details.render(selectedPath); },
  );
  view.append(details.panel);
  const unmountSplitter = mountSplitter(details.resizer, {
    axis: 'y', sign: -1, label: 'Высота панели с описанием файла', storageKey: 'codemap.graph-details-height',
    minimum: () => 96,
    maximum: () => Math.max(96, view.clientHeight - 240),
    current: () => details.panel.getBoundingClientRect().height,
    apply: (size) => (size === null ? view.style.removeProperty('--details-height') : view.style.setProperty('--details-height', `${size}px`)),
  });
  const key = createKey(Object.keys(ROLES).filter((role) => [...roles.values()].includes(role)), () => {
    details.setCollapsed(false);
    syncKey();
    details.render(selectedPath);
  });
  function syncKey() { key.show.hidden = !details.isCollapsed(); }
  syncKey();
  view.querySelector('.graph-feedback')?.append(key);
  const weight = ({ path, rank }) => rank ?? importers.get(path).size;
  const weights = nodes.map(weight);
  const minWeight = Math.min(...weights);
  const maxWeight = Math.max(...weights);

  const graph = cytoscape({
    container: canvas,
    elements: {
      nodes: nodes.map((node, index) => {
        const { path, file_url } = node;
        const importance = maxWeight > minWeight ? Math.sqrt((weight(node) - minWeight) / (maxWeight - minWeight)) : 0;
        return {
          classes: `role-${roleOf(path)}`,
          data: {
            id: path, url: file_url, label: path.split('/').at(-1),
            width: 128 + importance * 44, height: 30 + importance * 32,
          },
          position: layerPositions?.get(path) ?? { x: (index % columns) * 210, y: Math.floor(index / columns) * 180 },
        };
      }),
      edges: edges.map(({ source, target }, index) => ({ data: { id: `import-${index}`, source, target } })),
    },
    layout: layersFirst ? { name: 'preset', fit: false } : coseLayout,
    minZoom: .005,
    maxZoom: 2,
    autounselectify: true,
    style: graphStyle(canvas),
  });

  // Square layout bounds reserve label width when CoSE packs disconnected components.
  graph.batch(() => graph.nodes().forEach((node) => node.style('height', node.data('height'))));
  const recolor = () => graph.style(graphStyle(canvas)).update();
  const themeObserver = new MutationObserver(recolor);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-contrast: more)').addEventListener('change', recolor, { signal });
  let matches;
  let selectedPath = '';
  let layered = layersFirst;
  if (layersFirst) {
    layout.value = 'layers';
    graph.nodes().ungrabify();
  }
  let cosePositions;

  const visible = () => canvas.clientWidth > 0 && canvas.clientHeight > 0;
  function fit() {
    if (!visible()) return;
    graph.resize();
    graph.fit(graph.elements(':visible'), 24);
  }

  function centerSelection() {
    if (!selectedPath || !visible()) return;
    graph.resize();
    graph.zoom(Math.max(graph.zoom(), .75));
    graph.center(graph.getElementById(selectedPath));
  }

  function populatePicker() {
    const search = query.value.trim().toLowerCase();
    matches = new Set(paths.filter((path) => path.toLowerCase().includes(search)));
    picker.replaceChildren(new Option('Выберите файл', ''), ...[...matches].map((path) => new Option(path, path)));
    picker.disabled = !matches.size;
  }

  function selectPath(path) {
    selectedPath = path;
    picker.value = path;
    open.disabled = !path;
    const filtering = Boolean(query.value.trim());
    fitButton.disabled = zoomIn.disabled = zoomOut.disabled = !matches.size;
    const node = graph.getElementById(path);
    const neighborhood = node.closedNeighborhood();
    graph.batch(() => {
      graph.elements().removeClass('is-focused is-related is-muted is-filtered');
      if (path) {
        graph.elements().not(neighborhood).addClass('is-muted');
        neighborhood.edges().addClass('is-related');
        node.addClass('is-focused');
      }
      if (filtering) {
        graph.nodes().not(neighborhood).filter((candidate) => !matches.has(candidate.id())).addClass('is-filtered');
      }
    });

    details.render(path);
    if (path) {
      status.textContent = path;
      centerSelection();
    } else {
      status.textContent = filtering && !matches.size ? 'Файлы не найдены.' : '';
    }
  }

  function updateMatches() {
    populatePicker();
    const firstMatch = query.value.trim() ? matches.values().next().value : '';
    selectPath(matches.has(selectedPath) ? selectedPath : firstMatch ?? '');
  }

  function changeLayout() {
    const useLayers = layout.value === 'layers';
    if (layered === useLayers) return;
    layered = useLayers;
    const graphNodes = graph.nodes();
    if (layered) {
      cosePositions = new Map(graphNodes.map((node) => [node.id(), { ...node.position() }]));
      layerPositions ??= layeredPositions();
      graphNodes.ungrabify().positions((node) => layerPositions.get(node.id()));
    } else {
      graphNodes.grabify();
      if (cosePositions) graphNodes.positions((node) => cosePositions.get(node.id()));
      else graph.layout(coseLayout).run();
    }
    if (selectedPath) centerSelection();
    else fit();
  }

  function zoom(factor) {
    const level = Math.min(graph.maxZoom(), Math.max(graph.minZoom(), graph.zoom() * factor));
    graph.zoom({ level, renderedPosition: { x: graph.width() / 2, y: graph.height() / 2 } });
  }

  graph.on('tap', (event) => {
    if (event.target === graph) selectPath('');
  });
  graph.on('tap', 'node', (event) => {
    const path = event.target.id();
    if (!matches.has(path)) {
      query.value = '';
      populatePicker();
    }
    selectPath(path);
  });
  query.addEventListener('input', updateMatches, { signal });
  query.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!picker.disabled) picker.focus();
  }, { signal });
  picker.addEventListener('change', () => selectPath(picker.value), { signal });
  layout.addEventListener('change', changeLayout, { signal });
  controls.addEventListener('submit', (event) => {
    event.preventDefault();
    if (selectedPath) openFile(graph.getElementById(selectedPath).data('url'));
  }, { signal });
  fitButton.addEventListener('click', fit, { signal });
  zoomIn.addEventListener('click', () => zoom(1.25), { signal });
  zoomOut.addEventListener('click', () => zoom(.8), { signal });
  updateMatches();
  changeLayout();

  let fitted = false;
  const observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    if (!fitted) {
      fitted = true;
      if (selectedPath) centerSelection();
      else fit();
    } else {
      graph.resize();
    }
  });
  observer.observe(canvas);
  return () => {
    unmountSplitter();
    view.style.removeProperty('--details-height');
    details.panel.remove();
    key.remove();
    listeners.abort();
    observer.disconnect();
    themeObserver.disconnect();
    graph.destroy();
  };
}
