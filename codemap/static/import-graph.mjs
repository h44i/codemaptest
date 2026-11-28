import cytoscape from './vendor/cytoscape.esm.min.mjs';

export function renderImportGraph(view, { nodes, edges }, openFile) {
  const canvas = view.querySelector('.graph-canvas');
  const controls = view.querySelector('.graph-controls');
  const picker = controls.elements.file;
  const colors = getComputedStyle(canvas);
  const token = (name) => colors.getPropertyValue(name).trim();
  const columns = Math.ceil(Math.sqrt(nodes.length));
  const footprint = (node) => Math.min(192, 24 + node.id().length * 7);
  picker.replaceChildren(...nodes.map(({ path, file_url }) => new Option(path, file_url)));

  const graph = cytoscape({
    container: canvas,
    elements: {
      nodes: nodes.map(({ path, file_url }, index) => ({
        data: { id: path, path, url: file_url },
        position: { x: (index % columns) * 210, y: Math.floor(index / columns) * 180 },
      })),
      edges: edges.map(({ source, target }, index) => ({ data: { id: `import-${index}`, source, target } })),
    },
    layout: {
      name: 'cose', animate: false, fit: false,
      componentSpacing: 28, idealEdgeLength: 64,
    },
    minZoom: .05,
    maxZoom: 2,
    autounselectify: true,
    style: [
      {
        selector: 'node',
        style: {
          shape: 'round-rectangle', width: footprint, height: footprint,
          label: 'data(path)', color: token('--selected-ink'), 'font-family': token('--mono'), 'font-size': 11,
          'text-valign': 'center', 'text-halign': 'center', 'text-wrap': 'ellipsis', 'text-max-width': 172,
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
    ],
  });

  // Square layout bounds reserve label width when CoSE packs disconnected components.
  graph.nodes().style('height', 28);
  graph.on('tap', 'node', (event) => openFile(event.target.data('url')));
  controls.addEventListener('submit', (event) => {
    event.preventDefault();
    openFile(picker.value);
  });
  const fit = () => graph.fit(undefined, 24);
  view.querySelector('.graph-fit').addEventListener('click', fit);

  let wasVisible = false;
  let fitted = false;
  const observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    const visible = Boolean(width && height);
    if (visible && !wasVisible) {
      graph.resize();
      if (!fitted) {
        fit();
        fitted = true;
      }
    }
    wasVisible = visible;
  });
  observer.observe(canvas);
}
