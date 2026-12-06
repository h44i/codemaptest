import cytoscape from './vendor/cytoscape.esm.min.mjs';
import { getPlace, subscribePlace, revealInspector } from './inspector-place.mjs';
import { dependencyLayers, impactOf, layoutNumbers, loadOrder, fileRole, plural, readingOrder, ROLES } from './dependency-layers.mjs';
import { mountSplitter } from './splitter.mjs';
import { createEdgeView } from './edge-code.mjs';
import { badgeImage, positionOf, bendsAsSegments, distanceToPolyline, folderLabel, groupedPositions, routeEdges } from './graph-layout.mjs';

function graphStyle(canvas) {
  const colors = getComputedStyle(canvas);
  const token = (name, fallback) => colors.getPropertyValue(name).trim() || fallback;
  return [
    {
      selector: 'node[width]',
      style: {
        shape: 'round-rectangle', width: 'data(width)', height: 'data(height)',
        label: 'data(label)', color: token('--selected-ink'), 'font-family': token('--mono').split(',')[0].replaceAll("'", ''), 'font-size': 12, 'line-height': 1.25,
        'text-valign': 'center', 'text-halign': 'center', 'text-wrap': 'wrap',
        'text-max-width': (node) => node.data('width') - 14, 'min-zoomed-font-size': 6,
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
      style: {
        width: 2.5, 'line-color': token('--accent'), 'z-index': 1,
      },
    },
    {
      selector: 'edge.is-picked',
      style: {
        width: 4, 'line-color': token('--accent'), 'target-arrow-color': token('--accent'), 'z-index': 3, 'arrow-scale': 1.3,
        'underlay-color': token('--accent'), 'underlay-opacity': .18, 'underlay-padding': 6,
      },
    },
    {
      selector: 'node.is-focused',
      style: { 'border-width': 4, 'z-index': 2 },
    },
    { selector: 'node.is-filtered', style: { display: 'none' } },
    // Under the pointer: the block or the arrow lights up, so it is clear that it can be pressed.
    {
      selector: 'node.is-hover',
      style: {
        'border-width': 4, 'border-color': token('--accent'), opacity: 1, 'z-index': 4,
        'underlay-color': token('--accent'), 'underlay-opacity': .22, 'underlay-padding': 6, 'underlay-shape': 'round-rectangle',
      },
    },
    {
      selector: 'edge.is-hover',
      style: {
        width: 4.5, 'line-color': token('--accent'), 'target-arrow-color': token('--accent'), opacity: 1, 'z-index': 4, 'arrow-scale': 1.3,
        'underlay-color': token('--accent'), 'underlay-opacity': .22, 'underlay-padding': 6,
      },
    },
    // The block under the pointer lights up in its own colour, the one the program gave its role.
    ...Object.keys(ROLES).map((role) => ({
      selector: `node.is-hover.role-${role}`,
      style: {
        'border-color': token(`--role-${role}`, token('--accent')), 'border-width': 4,
        'underlay-color': token(`--role-${role}`, token('--accent')), 'underlay-opacity': .4, 'underlay-padding': 7,
      },
    })),
    // Folder blocks of the free view: a quiet frame that only groups files.
    {
      selector: 'node.folder',
      style: {
        shape: 'round-rectangle', 'background-color': token('--hover'), 'background-opacity': .6,
        'border-width': 1, 'border-style': 'dashed', 'border-color': token('--control-line'), padding: 22, events: 'no', 'z-index': 0,
        label: 'data(label)', color: token('--muted'), 'font-size': 13, 'font-weight': 700, 'text-valign': 'top', 'text-halign': 'center',
        'text-margin-y': -8, 'text-wrap': 'none', 'min-zoomed-font-size': 6,
      },
    },
    // "Схема": right-angle arrows. Number badges on the corners belong to both views.
    {
      selector: 'edge.scheme',
      style: {
        'curve-style': 'round-segments', 'segment-weights': 'data(segW)', 'segment-distances': 'data(segD)', 'edge-distances': 'node-position',
        'source-endpoint': 'data(srcEp)', 'target-endpoint': 'data(tgtEp)', 'segment-radii': 14, 'radius-type': 'arc-radius',
      },
    },
    { selector: 'edge.scheme.straight', style: { 'curve-style': 'straight' } },
    {
      selector: 'node.has-badge',
      style: {
        'background-image': 'data(badge)', 'background-fit': 'none', 'background-clip': 'none', 'background-image-containment': 'over',
        'background-width': 22, 'background-height': 22, 'background-position-x': -9, 'background-position-y': -9, 'bounds-expansion': 14,
      },
    },
    // The chosen block is filled with the colour of its own role, the same one the program gave it in the key.
    ...Object.keys(ROLES).map((role) => ({
      selector: `node.is-focused.role-${role}`,
      style: {
        'background-color': token(`--role-${role}`, token('--accent')), 'border-color': token(`--role-${role}`, token('--accent')),
        color: token('--surface', '#fff'), 'border-width': 3,
      },
    })),
    // The arrows of the chosen file (and a chosen arrow) fade from the colour of the block they leave to the colour of the block they enter.
    {
      selector: 'edge.is-related[gradient], edge.is-picked[gradient], edge.is-hover[gradient]',
      style: {
        'line-fill': 'linear-gradient', 'line-gradient-stop-colors': 'data(gradient)', 'line-gradient-stop-positions': '0% 100%',
        'target-arrow-color': 'data(arrowColor)',
      },
    },
  ];
}


// Which side of the line between two blocks the bends of Cytoscape are measured to.
const SEGMENT_SIDE = 1;

const base = (path) => path.split('/').at(-1);
const folder = (path) => path.split('/').slice(0, -1).join('/');
const files = (count) => `${count} ${plural(count, 'файл', 'файла', 'файлов')}`;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const shorten = (text, limit) => (text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text);
const lineText = (lines) => (lines.length === 1 ? `стр. ${lines[0]}` : `стр. ${lines.join(', ')}`);

// Panel with a plain-language description of the selected file and its links.
function createDetails(nodes, edges, roleOf, insightUrl, edgeCodeUrl, onSelect, onOpen, onClose, openPath) {
  const dock = element('div', 'graph-dock');
  dock.hidden = true;
  const resizer = element('div', 'graph-dock-resize');
  const panel = element('section', 'graph-details');
  panel.setAttribute('aria-label', 'Связи выбранного файла');
  dock.append(resizer, panel);
  const insights = new Map();
  let collapsed = false;
  let request;
  let renderId = 0;
  let edgeView = null;
  let wide = false; // the file description is spread over the whole graph area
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
      block.classList.remove('is-compact');
      if (!result.available) {
        block.hidden = !result.reason;
        block.classList.add('is-compact');
        block.append(element('span', 'graph-ai-off', shorten(result.reason, 150)));
        return;
      }
      const { insight } = result;
      const head = element('h3', '', 'Что это за файл');
      const badge = element('span', 'graph-ai-badge', 'описание от ИИ');
      const warning = 'ИИ читал только код этого файла и его связи, поэтому возможны неточности.';
      badge.title = warning;
      badge.tabIndex = 0;
      badge.setAttribute('aria-label', `описание от ИИ. ${warning}`);
      head.append(badge);
      block.append(head);
      const title = element('p', 'graph-ai-name');
      title.append(element('strong', '', insight.title), element('span', 'graph-ai-kind', insight.kind));
      block.append(title, element('p', '', insight.purpose));
      if (insight.flow) block.append(element('p', 'graph-lead', insight.flow));
      subtitle.textContent = insight.title;
      for (const part of insight.parts) {
        const item = symbolItems.get(part.name);
        if (item) item.append(element('span', 'graph-ai-summary', part.summary));
      }
    }

    function fail(message) {
      block.classList.add('is-compact');
      const line = element('span', 'graph-ai-off', `Описание от ИИ не получено: ${shorten(message, 110)}`);
      line.title = message;
      block.replaceChildren(line);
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
      block.classList.add('is-compact');
      block.replaceChildren(element('span', 'graph-ai-off graph-loading', 'ИИ читает файл и готовит описание…'));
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

  function leaveEdge() {
    edgeView?.destroy();
    edgeView = null;
  }

  // One button for both kinds of description: the file card and the arrow card fill the graph area and shrink back.
  function collapseWide() {
    const button = dock.querySelector('.node-expand[aria-expanded="true"], .edge-expand[aria-expanded="true"]');
    if (button) { button.click(); return true; }
    return false;
  }

  function renderEdge(edge) {
    panel.replaceChildren();
    renderId += 1;
    request?.abort();
    leaveEdge();
    dock.classList.remove('is-expanded');
    dock.hidden = false;
    panel.hidden = collapsed;
    if (collapsed) return;
    edgeView = createEdgeView(edge, {
      edgeCodeUrl, onSelect, openPath,
      onClose: () => onClose(),
      setExpanded: (value) => dock.classList.toggle('is-expanded', value),
    });
    panel.append(edgeView.element);
    panel.scrollTop = 0;
  }

  function render(path) {
    panel.replaceChildren();
    renderId += 1;
    request?.abort();
    leaveEdge();
    if (!path) { wide = false; dock.classList.remove('is-expanded'); dock.hidden = true; return; }
    dock.hidden = false;
    dock.classList.toggle('is-expanded', wide && !collapsed);
    panel.hidden = collapsed;
    if (collapsed) return;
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
    const expand = element('button', 'command node-expand', wide ? 'Свернуть' : 'Развернуть');
    expand.type = 'button';
    expand.title = 'Показать описание на всю область графа';
    expand.setAttribute('aria-expanded', String(wide));
    expand.addEventListener('click', () => {
      wide = !wide;
      dock.classList.toggle('is-expanded', wide);
      expand.textContent = wide ? 'Свернуть' : 'Развернуть';
      expand.setAttribute('aria-expanded', String(wide));
      panel.scrollTop = 0;
    });
    actions.append(open, expand, close);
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
    const reach = impactOf(path, edges);
    const touchedTests = reach.filter((item) => roleOf(item) === 'test');
    const touchedFiles = reach.length - touchedTests.length;
    const impact = card('Если изменить этот файл', undefined, reach.length
      ? `Может затронуть ${files(touchedFiles)}${touchedTests.length ? ` и ${touchedTests.length} ${plural(touchedTests.length, 'тест', 'теста', 'тестов')}` : ''}: они импортируют его напрямую или через другие файлы.`
      : 'Ничто в проекте от этого файла не зависит, поэтому изменение никого не заденет.');
    impact.classList.add('graph-impact');
    if (reach.length) {
      const chain = element('ul', 'graph-chain graph-impact-list');
      for (const item of reach.slice(0, 12)) {
        const entry = element('li');
        entry.append(fileButton(item));
        chain.append(entry);
      }
      if (reach.length > 12) chain.append(element('li', 'graph-line', `и ещё ${reach.length - 12}`));
      impact.append(chain);
    }
    panel.append(head, summary, impact, insightCard(path, symbolItems, subtitle), defines, takes, gives, sequence);
    panel.scrollTop = 0;
  }

  return { panel: dock, resizer, render, renderEdge, collapseWide, setCollapsed: (value) => { collapsed = value; } };
}

function createKey(roles) {
  const key = element('ul', 'graph-key');
  for (const role of roles) {
    const item = element('li', 'graph-key-item');
    const name = element('span', 'graph-key-name');
    name.append(element('i', `graph-swatch role-${role}`), ROLES[role].title);
    item.append(name, element('span', 'graph-key-hint', ROLES[role].hint));
    key.append(item);
  }
  return key;
}

export function renderImportGraph(view, { nodes, edges, insight_url: insightUrl, edge_code_url: edgeCodeUrl = '', overview_url: overviewUrl = '' }, openFile) {
  const canvas = view.querySelector('.graph-canvas');
  const controls = view.querySelector('.graph-controls');
  const picker = controls.elements.file;
  const query = controls.elements['graph-query'];
  const layoutButtons = [...controls.querySelectorAll('[data-layout]')];
  let layoutMode = 'scheme'; // what the buttons ask for: 'scheme' or 'free'
  let activeMode = null; // what is drawn now; nothing until the first view is shown
  const aiState = view.querySelector('.graph-ai-state');
  const open = controls.querySelector('button[type="submit"]');
  const fitButton = view.querySelector('.graph-fit');
  const zoomIn = view.querySelector('.graph-zoom-in');
  const zoomOut = view.querySelector('.graph-zoom-out');
  const resetButton = view.querySelector('.graph-reset');
  const status = view.querySelector('.graph-selection-status');
  const listeners = new AbortController();
  const { signal } = listeners;
  const paths = nodes.map(({ path }) => path);
  const layers = dependencyLayers(paths, edges);
  // Where the blocks of "Схема" start: files that import others on top, what everybody relies on below.
  const layerPositions = new Map();
  layers.forEach((layer, row) => {
    layer.forEach((path, column) => layerPositions.set(path, { x: (column - (layer.length - 1) / 2) * 236, y: row * 108 }));
  });
  const importers = new Map(paths.map((path) => [path, new Set()]));
  for (const { source, target } of edges) importers.get(target).add(source);
  const importCount = new Map(paths.map((path) => [path, new Set()]));
  for (const { source, target } of edges) importCount.get(source).add(target);
  // The name of the file is a first guess; the AI later judges the role by the code itself.
  const roles = new Map(paths.map((path) => [path, fileRole(path, importers.get(path).size, importCount.get(path).size)]));
  const roleOf = (path) => roles.get(path);
  const names = new Map(); // short names of the blocks, given by the AI
  const groupOfPath = new Map(); // path -> `ai:<group name>`, given by the AI; files without it are grouped by folder
  const groupLabel = (key) => (key.startsWith('ai:') ? key.slice(3) : folderLabel(key));
  let selectedPath = '';
  let selectedEdge = null;
  const details = createDetails(
    nodes, edges, roleOf, insightUrl, edgeCodeUrl, (path) => selectPath(path),
    () => { if (selectedPath) openFile(graph.getElementById(selectedPath).data('url')); }, () => selectPath(''),
    (path) => openFile(graph.getElementById(path).data('url')),
  );
  view.append(details.panel);
  // The description of the selected file lives under the graph or, by the person's choice, in the right panel.
  const placeDock = () => {
    const slot = document.getElementById('inspector-slot');
    const inPanel = getPlace() === 'right' && Boolean(slot);
    if (inPanel) { if (details.panel.parentElement !== slot) slot.prepend(details.panel); }
    else if (details.panel.parentElement !== view) view.append(details.panel);
    details.panel.classList.toggle('is-in-panel', inPanel);
    return inPanel;
  };
  const splitter = mountSplitter(details.resizer, {
    axis: 'y', sign: -1, label: 'Высота панели с описанием файла', storageKey: 'codemap.graph-details-height',
    minimum: () => 96,
    maximum: () => Math.max(96, view.clientHeight - 240),
    current: () => details.panel.getBoundingClientRect().height,
    fallback: () => Math.round(view.clientHeight * .4),
    strip: 14,
    apply: (size) => (size === null ? view.style.removeProperty('--details-height') : view.style.setProperty('--details-height', `${size}px`)),
    onChange: (folded) => {
      details.setCollapsed(folded);
      if (selectedEdge) details.renderEdge(selectedEdge);
      else if (selectedPath) details.render(selectedPath);
    },
    // The graph keeps its drawing size while the frame changes, otherwise it is cleared on every frame.
    onDragStart: () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (width && height) {
        view.style.setProperty('--graph-drag-width', `${width}px`);
        view.style.setProperty('--graph-drag-height', `${height}px`);
      }
    },
    onDragEnd: () => {
      view.style.removeProperty('--graph-drag-width');
      view.style.removeProperty('--graph-drag-height');
    },
  });
  // The key of colours lists only the roles that are present, and is drawn again when the AI changes them.
  let key = null;
  const renderKey = () => {
    key?.remove();
    key = createKey(Object.keys(ROLES).filter((role) => [...roles.values()].includes(role)));
    view.querySelector('.graph-key-slot')?.replaceChildren(key);
  };
  renderKey();
  // Numbers say where to start reading; they stand in the same places in "Схема" and in "Свободно".
  let order = readingOrder(paths, edges);
  let numbers = layoutNumbers(order, layers);
  const orderButton = view.querySelector('.graph-order');
  let showNumbers = Boolean(orderButton) && order.length > 1;
  const syncOrderButton = () => {
    if (!orderButton) return;
    orderButton.hidden = order.length < 2;
    orderButton.setAttribute('aria-pressed', String(showNumbers));
  };
  syncOrderButton();
  // The first line is the file, the second is what it does: the name given by the AI, or the role while there is none.
  const nodeLabel = (path) => `${shorten(base(path), 21)}\n${shorten(names.get(path) ?? ROLES[roleOf(path)].short, 21)}`;
  const weight = ({ path, rank }) => rank ?? importers.get(path).size;
  const weights = nodes.map(weight);
  const minWeight = Math.min(...weights);
  const maxWeight = Math.max(...weights);

  const graph = cytoscape({
    container: canvas,
    elements: {
      nodes: nodes.map((node) => {
        const { path, file_url } = node;
        const importance = maxWeight > minWeight ? Math.sqrt((weight(node) - minWeight) / (maxWeight - minWeight)) : 0;
        return {
          classes: `role-${roleOf(path)}`,
          data: {
            id: path, url: file_url, label: nodeLabel(path),
            width: 168 + importance * 36, height: 52 + importance * 14,
          },
          position: positionOf(layerPositions, path),
        };
      }),
      edges: edges.map(({ source, target }, index) => ({ data: { id: `import-${index}`, source, target, index } })),
    },
    layout: { name: 'preset', fit: false },
    minZoom: .005,
    maxZoom: 2,
    autounselectify: true,
    style: graphStyle(canvas),
  });

  // Square layout bounds reserve label width when CoSE packs disconnected components.
  graph.batch(() => graph.nodes().forEach((node) => node.style('height', node.data('height'))));
  const recolor = () => { graph.style(graphStyle(canvas)).update(); decorate(); };
  const themeObserver = new MutationObserver(recolor);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-contrast: more)').addEventListener('change', recolor, { signal });
  let matches;
  const fileNodes = () => graph.nodes().not('.folder');
  // Labels and number badges depend on the view, the numbers switch and the theme.
  const decorate = () => {
    const tokens = getComputedStyle(canvas);
    const fill = tokens.getPropertyValue('--ink').trim() || '#222';
    const ink = tokens.getPropertyValue('--surface').trim() || '#fff';
    graph.batch(() => fileNodes().forEach((node) => {
      const number = numbers.get(node.id());
      node.data('label', nodeLabel(node.id()));
      if (number) node.data('badge', badgeImage(number, fill, ink));
      node.toggleClass('has-badge', showNumbers && Boolean(number));
    }));
    // Every arrow knows the colours of its two blocks: it shows them as a gradient while the arrow is related to the chosen file.
    const roleColor = (path) => tokens.getPropertyValue(`--role-${roleOf(path)}`).trim() || tokens.getPropertyValue('--accent').trim();
    graph.batch(() => graph.edges().forEach((edge) => {
      const to = roleColor(edge.data('target'));
      edge.data({ gradient: `${roleColor(edge.data('source'))} ${to}`, arrowColor: to });
    }));
  };
  const relabel = decorate;
  // Each view has its own arrangement: where the blocks start (never touched) and what the person has made of it (remembered).
  let freeCache = null;
  const freeLayout = () => (freeCache ??= freeArrangement());
  const homeOf = (mode) => (mode === 'free' ? freeLayout().positions : layerPositions);
  const remembered = { scheme: null, free: null };
  const rememberHere = () => { remembered[activeMode] = new Map(fileNodes().map((node) => [node.id(), { ...node.position() }])); };
  const isMoved = () => {
    const home = homeOf(activeMode);
    return fileNodes().some((node) => {
      const at = node.position();
      const start = home.get(node.id());
      return Math.abs(at.x - start.x) > .5 || Math.abs(at.y - start.y) > .5;
    });
  };
  const syncReset = () => { if (resetButton) resetButton.disabled = !isMoved(); };

  const visible = () => canvas.clientWidth > 0 && canvas.clientHeight > 0;
  function fit() {
    if (!visible()) return;
    graph.resize();
    const shown = graph.elements(':visible');
    graph.fit(shown, 24);
    // A small graph is never shrunk until its text is unreadable: it starts at the top and is panned down.
    const floor = .85;
    if (graph.nodes().length <= 60 && graph.zoom() < floor) {
      const box = shown.boundingBox();
      graph.zoom(floor);
      graph.pan({ x: canvas.clientWidth / 2 - ((box.x1 + box.x2) / 2) * floor, y: 24 - box.y1 * floor });
    }
  }

  function centerSelection() {
    if (!selectedPath || !visible()) return;
    graph.resize();
    graph.zoom(Math.max(graph.zoom(), .75));
    graph.center(graph.getElementById(selectedPath));
    // The panel with details covers the bottom of the graph: keep the file in the visible part above it.
    const covered = Math.max(0, canvas.getBoundingClientRect().bottom - details.panel.getBoundingClientRect().top);
    if (!details.panel.hidden && details.panel.parentElement === view && covered > 0) graph.panBy({ x: 0, y: -Math.min(covered, canvas.clientHeight * .6) / 2 });
  }

  function populatePicker() {
    const search = query.value.trim().toLowerCase();
    matches = new Set(paths.filter((path) => path.toLowerCase().includes(search)));
    picker.replaceChildren(new Option('Выберите файл', ''), ...[...matches].map((path) => new Option(path, path)));
    picker.disabled = !matches.size;
  }

  function selectEdge(edge) {
    selectedEdge = edge;
    selectedPath = '';
    picker.value = '';
    open.disabled = true;
    const element = graph.edges().filter((item) => item.data('index') === edges.indexOf(edge));
    const involved = element.union(element.connectedNodes());
    graph.batch(() => {
      graph.elements().removeClass('is-focused is-related is-muted is-filtered is-picked');
      graph.elements().not(involved).not('.folder').addClass('is-muted');
      element.addClass('is-picked');
    });
    details.renderEdge(edge);
    if (getPlace() === 'right') revealInspector();
    status.textContent = `Связь: ${edge.source} → ${edge.target}`;
  }

  // Finds an arrow close to the point of a click, because thin lines are hard to hit exactly.
  function edgeNear(position) {
    let best = null;
    let bestDistance = 8;
    graph.edges().forEach((candidate) => {
      if (candidate.hasClass('is-filtered') || candidate.source().hasClass('is-filtered') || candidate.target().hasClass('is-filtered')) return;
      const bends = candidate.hasClass('scheme') && !candidate.hasClass('straight') ? (candidate.renderedSegmentPoints() ?? []) : [];
      const distance = distanceToPolyline(position, [candidate.renderedSourceEndpoint(), ...bends, candidate.renderedTargetEndpoint()]);
      if (distance < bestDistance) { best = candidate; bestDistance = distance; }
    });
    return best;
  }

  // A folder frame with nothing left inside disappears together with its files.
  function syncFolders() {
    graph.nodes('.folder').forEach((folder) => folder.toggleClass('is-filtered', folder.children().every((child) => child.hasClass('is-filtered'))));
  }

  function selectPath(path) {
    selectedEdge = null;
    selectedPath = path;
    picker.value = path;
    open.disabled = !path;
    const filtering = Boolean(query.value.trim());
    fitButton.disabled = zoomIn.disabled = zoomOut.disabled = !matches.size;
    const node = graph.getElementById(path);
    const neighborhood = node.closedNeighborhood();
    graph.batch(() => {
      graph.elements().removeClass('is-focused is-related is-muted is-filtered is-picked');
      if (path) {
        graph.elements().not(neighborhood).not('.folder').addClass('is-muted');
        neighborhood.edges().addClass('is-related');
        node.addClass('is-focused');
      }
      if (filtering) {
        fileNodes().not(neighborhood).filter((candidate) => !matches.has(candidate.id())).addClass('is-filtered');
      }
      syncFolders();
    });

    details.render(path);
    if (path && getPlace() === 'right') revealInspector();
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

  // The free view puts files into the groups of the AI (by folder while the AI has not answered or is not available).
  const freeArrangement = () => groupedPositions(
    paths, layers, (path) => roleOf(path) === 'test', numbers,
    { groupOf: (path) => groupOfPath.get(path) ?? folder(path), labelOf: groupLabel },
  );

  // Group frames exist only in the free view: they are real parents of the file blocks, so a dragged block keeps its frame in step.
  function addFolders(groups) {
    if (groups.length < 2) return;
    graph.add(groups.map(({ folder: id, label }) => ({ group: 'nodes', classes: 'folder', data: { id: `folder:${id}`, label } })));
    for (const { folder, paths: members } of groups) for (const path of members) graph.getElementById(path).move({ parent: `folder:${folder}` });
  }

  function removeFolders() {
    const folders = graph.nodes('.folder');
    if (folders.empty()) return;
    fileNodes().move({ parent: null });
    graph.remove(folders);
  }

  // Right-angle arrows of "Схема": found again from where the blocks stand now, whenever one of them is moved.
  function routeScheme() {
    const boxes = new Map(fileNodes().map((node) => [node.id(), { x: node.position('x'), y: node.position('y'), w: node.data('width'), h: node.data('height') }]));
    graph.batch(() => {
      for (const route of routeEdges(boxes, edges)) {
        const { weights, distances } = bendsAsSegments(route, SEGMENT_SIDE);
        const edge = graph.getElementById(`import-${route.index}`);
        edge.data({
          segW: weights.join(' ') || '0.5', segD: distances.join(' ') || '0', // a straight arrow still needs valid numbers
          srcEp: `${route.start.x - route.from.x}px ${route.start.y - route.from.y}px`,
          tgtEp: `${route.end.x - route.to.x}px ${route.end.y - route.to.y}px`,
        });
        edge.toggleClass('straight', route.bends.length === 0);
      }
    });
  }

  function showMode(mode) {
    graph.batch(() => {
      const saved = remembered[mode] ?? homeOf(mode);
      fileNodes().positions((node) => positionOf(saved, node.id()));
      if (mode === 'free') addFolders(freeLayout().groups);
      if (mode === 'scheme') routeScheme();
      graph.elements().toggleClass('scheme', mode === 'scheme');
    });
  }

  function changeLayout() {
    if (activeMode === layoutMode) return;
    const first = activeMode === null;
    if (!first) rememberHere();
    if (activeMode === 'free') graph.batch(removeFolders);
    activeMode = layoutMode;
    showMode(activeMode);
    syncFolders();
    decorate();
    syncReset();
    graph.forceRender();
    // The two views are far apart on the canvas, so the camera goes to the new picture instead of staying where the old one was.
    if (!first) {
      if (selectedPath) centerSelection();
      else fit();
    }
  }

  // Puts the blocks of the view that is open back where they started; the other views keep what the person made of them.
  function resetLayout() {
    remembered[activeMode] = null;
    graph.batch(() => {
      fileNodes().positions((node) => positionOf(homeOf(activeMode), node.id()));
      if (activeMode === 'scheme') routeScheme();
    });
    syncReset();
    fit();
  }

  // In "Схема" the arrows follow a block while it is dragged; a very large graph is routed only when the block is let go.
  let reroute = 0;
  const LIVE_ROUTING_LIMIT = 150;
  graph.on('drag', 'node', () => {
    if (activeMode !== 'scheme' || fileNodes().length > LIVE_ROUTING_LIMIT || reroute) return;
    reroute = requestAnimationFrame(() => { reroute = 0; routeScheme(); });
  });
  graph.on('dragfree', 'node', () => {
    if (reroute) { cancelAnimationFrame(reroute); reroute = 0; }
    if (activeMode === 'scheme') routeScheme();
    rememberHere();
    syncReset();
  });

  function zoom(factor) {
    const level = Math.min(graph.maxZoom(), Math.max(graph.minZoom(), graph.zoom() * factor));
    graph.zoom({ level, renderedPosition: { x: graph.width() / 2, y: graph.height() / 2 } });
  }

  graph.on('tap', (event) => {
    if (event.target !== graph) return;
    const near = edgeNear(event.renderedPosition);
    if (near) selectEdge(edges[near.data('index')]);
    else selectPath('');
  });
  graph.on('tap', 'node', (event) => selectPath(event.target.id()));
  graph.on('tap', 'edge', (event) => selectEdge(edges[event.target.data('index')]));
  // The block or the arrow under the pointer lights up and the cursor becomes a hand: both can be pressed.
  let hovered = null;
  function hover(target) {
    if (hovered === target) return;
    hovered?.removeClass('is-hover');
    hovered = target;
    hovered?.addClass('is-hover');
    canvas.style.cursor = target ? 'pointer' : '';
  }
  graph.on('mousemove', (event) => {
    const { target } = event;
    if (target === graph) hover(edgeNear(event.renderedPosition)); // thin arrows are found by distance, not by an exact hit
    else if (target.isEdge() || !(target.hasClass('folder') || target.hasClass('is-filtered'))) hover(target);
    else hover(null);
  });
  graph.on('mouseout', (event) => { if (event.target === graph) hover(null); });
  query.addEventListener('input', updateMatches, { signal });
  query.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!picker.disabled) picker.focus();
  }, { signal });
  picker.addEventListener('change', () => selectPath(picker.value), { signal });
  for (const button of layoutButtons) {
    button.addEventListener('click', () => {
      layoutMode = button.dataset.layout;
      for (const other of layoutButtons) other.setAttribute('aria-pressed', String(other === button));
      changeLayout();
    }, { signal });
  }
  // Escape shrinks the wide card back, wherever the focus is (the button that had it is redrawn when another file is chosen).
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || view.hidden || !view.isConnected) return;
    if (details.collapseWide()) { event.preventDefault(); event.stopPropagation(); }
  }, { signal, capture: true });
  controls.addEventListener('submit', (event) => {
    event.preventDefault();
    if (selectedPath) openFile(graph.getElementById(selectedPath).data('url'));
  }, { signal });
  orderButton?.addEventListener('click', () => {
    showNumbers = !showNumbers;
    orderButton.setAttribute('aria-pressed', String(showNumbers));
    relabel();
  }, { signal });
  const stopPlace = subscribePlace((place) => {
    placeDock();
    if (place === 'right') revealInspector();
    else if (selectedPath) centerSelection();
  });
  signal.addEventListener('abort', stopPlace);
  placeDock();
  fitButton.addEventListener('click', fit, { signal });
  resetButton?.addEventListener('click', resetLayout, { signal });
  zoomIn.addEventListener('click', () => zoom(1.25), { signal });
  zoomOut.addEventListener('click', () => zoom(.8), { signal });
  // ---- The AI of the graph: names of the blocks, roles by meaning, groups and the order of reading ----------------------
  // The picture is drawn at once from the imports; what the AI says arrives a little later and is kept for this snapshot.
  const roleClasses = Object.keys(ROLES).map((role) => `role-${role}`).join(' ');
  function setAiState(text, hint = '', retry = null) {
    if (!aiState) return;
    aiState.replaceChildren(text);
    aiState.title = hint;
    if (retry) {
      const again = element('button', 'command', 'Повторить');
      again.type = 'button';
      again.addEventListener('click', retry);
      aiState.append(again);
    }
  }

  function applyOverview({ files: described, groups, reading_order: reading }) {
    // A person who has already moved blocks in "Свободно" keeps them: the new groups would not match their places.
    const keepFree = activeMode === 'free' && isMoved();
    for (const { path, name, role } of described) {
      if (!roles.has(path)) continue;
      names.set(path, name);
      if (ROLES[role] && roleOf(path) !== 'test') roles.set(path, role);
    }
    groupOfPath.clear();
    for (const group of groups) for (const path of group.paths) if (roles.has(path)) groupOfPath.set(path, `ai:${group.name}`);
    const known = reading.filter((path) => roles.has(path));
    if (known.length > 1) {
      if (order.length < 2) showNumbers = Boolean(orderButton);
      order = known;
      numbers = layoutNumbers(order, layers);
    }
    graph.batch(() => fileNodes().forEach((node) => {
      node.removeClass(roleClasses);
      node.addClass(`role-${roleOf(node.id())}`);
    }));
    renderKey();
    syncOrderButton();
    if (!keepFree) {
      freeCache = null;
      remembered.free = null;
      if (activeMode === 'free') {
        graph.batch(() => { removeFolders(); showMode('free'); });
        syncFolders();
        fit();
      }
    }
    decorate();
    syncReset();
  }

  function loadOverview() {
    if (!overviewUrl) return;
    setAiState('ИИ определяет названия и группы…');
    fetch(overviewUrl, { signal, headers: { Accept: 'application/json' } })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : `ошибка ${response.status}`);
        return data;
      })
      .then((data) => {
        if (!data.available || !data.overview) { setAiState('Без ИИ: группы по папкам', data.reason); return; }
        applyOverview(data.overview);
        setAiState('');
      })
      .catch((error) => { if (!signal.aborted) setAiState(`ИИ не ответил: ${shorten(error.message, 48)}`, error.message, loadOverview); });
  }

  updateMatches();
  changeLayout();
  syncReset();
  loadOverview();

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
      graph.forceRender();
    }
  });
  observer.observe(canvas);
  return () => {
    splitter.destroy();
    view.style.removeProperty('--details-height');
    details.panel.remove();
    key?.remove();
    aiState?.replaceChildren();
    listeners.abort();
    observer.disconnect();
    themeObserver.disconnect();
    graph.destroy();
  };
}
