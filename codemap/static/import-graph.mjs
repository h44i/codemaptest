import cytoscape from './vendor/cytoscape.esm.min.mjs';
import { dependencyLayers } from './dependency-layers.mjs';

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
    { selector: 'node.is-muted', style: { opacity: token('--graph-muted-node-opacity', .35) } },
    { selector: 'edge.is-muted', style: { opacity: token('--graph-muted-edge-opacity', .17) } },
    {
      selector: 'edge.is-related',
      style: { width: 2.5, 'line-color': token('--accent'), 'z-index': 1 },
    },
    {
      selector: 'node.is-focused',
      style: { 'border-width': 3, 'background-color': token('--selected-hover'), 'z-index': 2 },
    },
    { selector: 'node.is-filtered', style: { display: 'none' } },
  ];
}

export function renderImportGraph(view, { nodes, edges }, openFile) {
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

    if (path) {
      const incoming = node.incomers('edge').length;
      const outgoing = node.outgoers('edge').length;
      status.textContent = `${path} · Входящие — ${incoming} · Исходящие — ${outgoing}`;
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
    listeners.abort();
    observer.disconnect();
    themeObserver.disconnect();
    graph.destroy();
  };
}
