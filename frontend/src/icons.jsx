const paths = {
  chevron: 'm6 4 4 4-4 4',
  folder: 'M1.75 5a1 1 0 0 1 1-1h3l1.5 1.5h6a1 1 0 0 1 1 1v5.75a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1Z',
  file: 'M4 2h5l3 3v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z M9 2v3h3 M5.5 8h4 M5.5 10.5h4',
  copy: 'M4 10H3.5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1H9a1 1 0 0 1 1 1V4',
  check: 'm3.25 8.25 3.2 3.2 6.3-6.3',
  panel: 'M9.5 3v10',
  external: 'M9 3h4v4 M13 3 7 9 M6.5 3.75H4a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h7.25a1 1 0 0 0 1-1V9.5',
  minus: 'M3.5 8h9',
  plus: 'M3.5 8h9M8 3.5v9',
};

export function Icon({ name, className = '' }) {
  return <svg className={`icon ${className}`} viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'panel' && <rect x="2" y="3" width="12" height="10" rx="1.5" />}
    {name === 'copy' && <rect x="5.75" y="5.75" width="7.75" height="7.75" rx="1.5" />}
    <path d={paths[name]} />
  </svg>;
}

export function Fragments({ parts }) {
  return parts.map(([tone, text], index) => <span className={tone ?? undefined} key={index}>{text}</span>);
}
