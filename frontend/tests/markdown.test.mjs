import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `
      import { createElement } from 'react';
      import { renderToStaticMarkup } from 'react-dom/server';
      import { MarkdownPreview } from './src/markdown.jsx';
      export const render = (props) => renderToStaticMarkup(createElement(MarkdownPreview, props));
    `,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true,
  format: 'cjs',
  jsx: 'automatic',
  platform: 'node',
  write: false,
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { render } = compiled.exports;
const index = 'http://codemap.example/';
globalThis.window = { location: { href: index } };

const sha = 'a'.repeat(40);
const props = {
  path: 'docs/Guide #1.md',
  snapshot: { repository: 'team/repository', sha },
  index,
  files: new Set(['docs/Guide #1.md', 'docs/Getting Started.MARKDOWN', 'src/script.py']),
  directories: new Set(['docs', 'src']),
};

test('renders GitHub Flavored Markdown and stable heading anchors', () => {
  const html = render({ ...props, text: [
    '# Руководство `API`', '', '# Руководство API', '',
    '* [x] **Готово**', '', '> Пример', '',
    '| Условие | Значение |', '| --- | --- |', '| `a < b` | ~~Старое~~ |', '',
    '```python', '<value>', '```',
  ].join('\n') });

  assert.match(html, /<h1 id="markdown-heading-руководство-api">Руководство <code>API<\/code><\/h1>/);
  assert.match(html, /id="markdown-heading-руководство-api-1"/);
  assert.match(html, /<input type="checkbox" disabled="" checked=""\/> <strong>Готово<\/strong>/);
  assert.match(html, /<blockquote>\s*<p>Пример<\/p>/);
  assert.match(html, /<table>.*<code>a &lt; b<\/code>.*<del>Старое<\/del>.*<\/table>/s);
  assert.match(html, /<pre tabindex="0"><code class="language-python">&lt;value&gt;/);
});

test('keeps imported links inside the snapshot and uses pinned GitHub links for other targets', () => {
  const html = render({ ...props, text: [
    '[Heading](#anchor)', '[Imported](Getting%20Started.MARKDOWN#start)',
    '[Lines](../src/script.py#L7-L9)', '[Other docs](../other.rst#overview)', '[Folder](/src)',
    '![Diagram](../assets/diagram.svg)',
  ].join('\n') });

  const base = `${index}?repository=team%2Frepository&amp;sha=${sha}&amp;file=`;
  assert.ok(html.includes(`${base}docs%2FGuide+%231.md#anchor`));
  assert.ok(html.includes(`${base}docs%2FGetting+Started.MARKDOWN#start`));
  assert.ok(html.includes(`${base}src%2Fscript.py&amp;start_line=7&amp;end_line=9#cited-lines`));
  assert.ok(html.includes(`https://github.com/team/repository/blob/${sha}/other.rst#overview`));
  assert.ok(html.includes(`https://github.com/team/repository/tree/${sha}/src`));
  assert.ok(html.includes(`https://raw.githubusercontent.com/team/repository/${sha}/assets/diagram.svg`));
});

test('skips raw HTML and disallowed URL schemes', () => {
  const html = render({ ...props, text: [
    '<script>unsafe()</script>', '', '<iframe src="https://example.com"></iframe>', '',
    '[unsafe link](javascript:alert%281%29)', '',
    '![Embedded image](data:image/svg+xml;base64,YQ==)', '',
    '![HTTPS image](https://example.com/image.png)',
  ].join('\n') });

  assert.doesNotMatch(html, /<script|<iframe|javascript:|data:image|unsafe\(\)/);
  assert.match(html, /<span>unsafe link<\/span>/);
  assert.match(html, /<p>Embedded image<\/p>/);
  assert.match(html, /src="https:\/\/example.com\/image.png"[^>]*referrerPolicy="no-referrer"/);
});
