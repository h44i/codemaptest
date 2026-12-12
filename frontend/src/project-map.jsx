import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { plural } from '../../codemap/static/dependency-layers.mjs';
import { mapBoxes, mapWires, projectMap } from '../../codemap/static/block-map.mjs';

// The picture the overview is built around: the blocks of the project as numbered stops, joined by their imports.
const TILE = 120; // height of a block, px
const GAP = 36; // room for the arrows between the rows
const WIDEST = 272;
const SHOWN = 12; // a larger project is read in the graph

const baseName = (path) => path.split('/').at(-1);

// Rows of the graph, wrapped so that a block stays wide enough to read.
function wrapped(map, width) {
  const perRow = Math.max(1, Math.min(3, Math.floor(width / 200)));
  let left = SHOWN;
  return map.rows.flatMap((row) => Array.from(
    { length: Math.ceil(row.length / perRow) }, (_, part) => row.slice(part * perRow, (part + 1) * perRow),
  )).map((row) => { const part = row.slice(0, left); left -= part.length; return part; }).filter((row) => row.length);
}

export function ProjectMap({ graph, openGraph }) {
  const [pointed, setPointed] = useState('');
  const [width, setWidth] = useState(0);
  const canvas = useRef(null);
  const map = useMemo(() => (graph ? projectMap(graph) : null), [graph]);

  useLayoutEffect(() => {
    if (!canvas.current) return undefined;
    // A hidden tab has no width: the picture drawn before stays.
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width) setWidth(entry.contentRect.width); });
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, [map]);

  const rows = map && width ? wrapped(map, width) : [];
  const size = { width, tile: TILE, gap: GAP, widest: WIDEST };
  const boxes = mapBoxes(rows, size);
  const hidden = map && width ? map.blocks.length - boxes.size : 0;

  return <section className="overview-map" aria-labelledby="overview-map-title">
    <div className="overview-map-head">
      <div>
        <h3 id="overview-map-title" className="overview-eyebrow">Карта проекта</h3>
        <p>Стрелка идёт от того, кто берёт код, к тому, у кого берёт. Номера — порядок чтения.</p>
      </div>
      <button className="command" type="button" onClick={openGraph}>Открыть граф</button>
    </div>
    {!map ? <p className="overview-muted" role="status">Строим карту…</p> : <>
      <div ref={canvas} className="overview-map-canvas" style={{ blockSize: rows.length ? rows.length * (TILE + GAP) - GAP : 0 }}>
        <svg aria-hidden="true">
          <defs>
            {['', '-on'].map((state) => <marker key={state} id={`map-arrow${state}`} className={`map-arrow${state}`}
              viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
              <path d="M0 0L8 4L0 8z" />
            </marker>)}
          </defs>
          {mapWires(rows, map.links, size).map(({ id, from, to, points }) => {
            const on = pointed === from || pointed === to;
            return <path key={id} className={on ? 'map-wire is-on' : pointed ? 'map-wire is-off' : 'map-wire'}
              d={`M${points.map((point) => point.join(' ')).join('L')}`} markerEnd={`url(#map-arrow${on ? '-on' : ''})`} />;
          })}
        </svg>
        <ul role="list">
          {rows.flat().map((key) => {
            const block = map.byKey.get(key);
            const box = boxes.get(key);
            return <li key={key} style={{ left: box.left, top: box.top, width: box.right - box.left, height: TILE }}>
              <button type="button" className={`map-block role-${block.role}`} onClick={openGraph}
                title={block.description || block.paths.map(baseName).join(', ')}
                onMouseEnter={() => setPointed(key)} onMouseLeave={() => setPointed('')}
                onFocus={() => setPointed(key)} onBlur={() => setPointed('')}>
                <span className="map-block-head">
                  {block.number > 0 && <span className="map-number">{block.number}</span>}
                  <strong>{block.title}</strong>
                </span>
                <span className="map-block-text">{block.description || block.paths.map(baseName).join(', ')}</span>
                <span className="map-block-count">{block.paths.length} {plural(block.paths.length, 'файл', 'файла', 'файлов')}</span>
              </button>
            </li>;
          })}
        </ul>
      </div>
      {hidden > 0 && <p className="overview-muted">И ещё {hidden} {plural(hidden, 'блок', 'блока', 'блоков')} — в графе.</p>}
    </>}
  </section>;
}
