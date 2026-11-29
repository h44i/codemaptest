import { createContext, memo, useContext } from 'react';
import GithubSlugger from 'github-slugger';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { followLink, withQuery } from './api.js';

const repositoryBase = 'https://codemap-relative.invalid/';
const markdownContext = createContext(null);
const remarkPlugins = [remarkGfm];
const rehypePlugins = [headingAnchors];

export function isMarkdown(path) {
  return /\.(md|markdown)$/i.test(path);
}

function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function decodePath(path) {
  try { return decodeURIComponent(path); }
  catch { return path; }
}

export function markdownAnchor(container, hash) {
  if (!hash) return null;
  const id = decodePath(hash.slice(1));
  const headings = container.ownerDocument.getElementById(`markdown-heading-${id}`);
  const target = headings ?? container.ownerDocument.getElementById(id);
  return container.contains(target) ? target : null;
}

function headingText(node) {
  return node.type === 'text' ? node.value : (node.children ?? []).map(headingText).join('');
}

function headingAnchors() {
  return (tree) => {
    const slugger = new GithubSlugger();

    function visit(node) {
      if (node.type === 'element' && /^h[1-6]$/.test(node.tagName) && !node.properties.id) {
        node.properties.id = `markdown-heading-${slugger.slug(headingText(node))}`;
      }
      node.children?.forEach(visit);
    }

    visit(tree);
  };
}

function repositoryTarget(value, path) {
  try {
    return new URL(value, new URL(encodePath(path), repositoryBase));
  } catch {
    return null;
  }
}

function resolveLink(href, { path, snapshot, files, directories, index }) {
  if (!href) return null;
  const target = repositoryTarget(href, path);
  if (!target) return null;
  if (!target.href.startsWith(repositoryBase)) {
    return ['https:', 'http:', 'mailto:'].includes(target.protocol) ? { href: target.href } : null;
  }

  const pathname = target.pathname.slice(1);
  const file = decodePath(pathname);
  if (files.has(file)) {
    const range = /^#L([1-9]\d*)(?:-L([1-9]\d*))?$/.exec(target.hash);
    const route = withQuery(index, { ...snapshot, file, start_line: range?.[1], end_line: range?.[2] ?? range?.[1] });
    route.hash = range ? 'cited-lines' : target.hash;
    return { href: route.href, internal: true };
  }

  const kind = !file || file.endsWith('/') || directories.has(file) ? 'tree' : 'blob';
  const { repository, sha } = snapshot;
  const suffix = pathname ? `/${pathname}` : '';
  return { href: `https://github.com/${repository}/${kind}/${sha}${suffix}${target.search}${target.hash}` };
}

function MarkdownLink({ href, title, children, ...props }) {
  const context = useContext(markdownContext);
  const link = resolveLink(href, context);
  if (!link) return <span>{children}</span>;
  const { id, 'aria-describedby': description, 'aria-label': label } = props;
  return <a href={link.href} title={title} id={id} aria-describedby={description} aria-label={label}
    target={link.internal ? undefined : '_blank'} rel={link.internal ? undefined : 'noopener noreferrer'}
    onClick={link.internal ? (event) => followLink(event, context.openFile) : undefined}>{children}</a>;
}

function MarkdownImage({ src, alt, title }) {
  const { path, snapshot: { repository, sha } } = useContext(markdownContext);
  const target = src && repositoryTarget(src, path);
  if (target?.protocol !== 'https:') return alt || null;
  const url = target.href.startsWith(repositoryBase)
    ? `https://raw.githubusercontent.com/${repository}/${sha}${target.pathname}${target.search}`
    : target.href;
  return <img src={url} alt={alt} title={title} loading="lazy" decoding="async" referrerPolicy="no-referrer" />;
}

function MarkdownTable({ children }) {
  return <div className="markdown-table" tabIndex={0} role="region" aria-label="Таблица"><table>{children}</table></div>;
}

function MarkdownCode({ children }) {
  return <pre tabIndex={0}>{children}</pre>;
}

const components = { a: MarkdownLink, img: MarkdownImage, table: MarkdownTable, pre: MarkdownCode };

const MarkdownBody = memo(function MarkdownBody({ text }) {
  return <Markdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components} skipHtml>{text}</Markdown>;
});

export function MarkdownPreview({ text, ...context }) {
  return <markdownContext.Provider value={context}>
    <article className="markdown-body"><MarkdownBody text={text} /></article>
  </markdownContext.Provider>;
}
