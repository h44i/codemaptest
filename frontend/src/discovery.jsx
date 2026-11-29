/*!
 * React, React DOM, and Scheduler
 * MIT License
 *
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

const roots = new WeakMap();

const iconAttributes = {
  className: 'icon',
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '1.25',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

const fileIcon = (
  <svg {...iconAttributes}>
    <path d="M4 2h5l3 3v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z M9 2v3h3 M5.5 8h4 M5.5 10.5h4" />
  </svg>
);

const externalIcon = (
  <svg {...iconAttributes}>
    <path d="M9 3h4v4 M13 3 7 9 M6.5 3.75H4a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h7.25a1 1 0 0 0 1-1V9.5" />
  </svg>
);

function SourceItem({ source, children }) {
  const lines = source.start_line === source.end_line
    ? String(source.start_line)
    : `${source.start_line}–${source.end_line}`;

  return (
    <li className="question-source">
      <a className="command question-file-link" href={source.file_url}>
        {fileIcon}<code className="question-source-path">{source.path}</code><code className="question-source-lines">{lines}</code>
      </a>
      <a className="command github-link question-github-link" href={source.github_url}
         target="_blank" rel="noopener noreferrer" aria-label={`Открыть на GitHub ${source.path}, строки ${lines}`}>
        <span className="github-label">GitHub</span>{externalIcon}
      </a>
      {children}
    </li>
  );
}

function render(element, children) {
  let root = roots.get(element);
  if (!root) {
    root = createRoot(element);
    roots.set(element, root);
  }
  // The page reads the updated lists when managing scroll position and announcing results.
  flushSync(() => root.render(children));
}

function Entry({ title, text, sources }) {
  const fragments = text.split(/`([^`\n]+)`/);
  return (
    <article className="question-entry">
      <h3>{title}</h3>
      <p>{fragments.map((fragment, index) => (
        index % 2 === 0 ? fragment : <code key={index}>{fragment}</code>
      ))}</p>
      <ul className="question-sources" aria-label="Источники" role="list">
        {sources.map((source) => <SourceItem key={source.file_url} source={source} />)}
      </ul>
    </article>
  );
}

export function renderHistoryEntries(element, entries) {
  render(element, entries.map(({ id, question, answer, sources }, index) => (
    <Entry key={id ?? `new-${index}`} title={question} text={answer ?? 'Недостаточно данных'} sources={sources} />
  )));
}

export function renderMapEntries(element, groups) {
  render(element, groups.map(({ name, description, sources }, index) => (
    <Entry key={`${name}-${index}`} title={name} text={description} sources={sources} />
  )));
}

export function renderSearchResults(element, hits) {
  render(element, hits.map((hit) => (
    <SourceItem key={hit.file_url} source={hit}>
      <pre className="search-preview">{hit.text}</pre>
    </SourceItem>
  )));
}

const guideSections = [
  ['entry_points', 'Точки входа', 'ul'],
  ['central_modules', 'Центральные модули', 'ul'],
  ['reading_order', 'Порядок чтения', 'ol'],
];

export function renderGuideResults(element, guide) {
  render(element, guideSections.map(([key, title, List]) => {
    const items = guide[key];
    if (!items.length) return null;

    return (
      <section className="question-entry" key={key}>
        <h3>{title}</h3>
        <List className="question-sources" role="list">
          {items.map(({ source, description }) => (
            <SourceItem key={source.file_url} source={source}>
              {description ? <p className="guide-description">{description}</p> : null}
            </SourceItem>
          ))}
        </List>
      </section>
    );
  }));
}
