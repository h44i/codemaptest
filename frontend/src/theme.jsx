import { useState } from 'react';
import { Icon } from './icons.jsx';

// The button cycles through the themes; its icon shows the one it will switch to.
const THEMES = {
  light: { name: 'светлая', icon: 'sun', next: 'dark' },
  dark: { name: 'тёмная', icon: 'moon', next: 'graphite' },
  graphite: { name: 'графит', icon: 'contrast', next: 'light' },
};

function currentTheme() {
  const { theme, palette } = document.documentElement.dataset;
  if (theme !== 'dark') return 'light';
  return palette === 'graphite' ? 'graphite' : 'dark';
}

export function ThemeToggle() {
  const [theme, setTheme] = useState(currentTheme);
  const { next } = THEMES[theme];

  function toggle() {
    const root = document.documentElement;
    const scheme = next === 'light' ? 'light' : 'dark';
    root.dataset.theme = scheme;
    if (next === 'graphite') root.dataset.palette = next;
    else delete root.dataset.palette;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', scheme);
    setTheme(next);
    try {
      localStorage.setItem('codemap-theme', next);
    } catch {
      // The current page still supports switching if storage is unavailable.
    }
  }

  const label = `Тема: ${THEMES[theme].name}. Переключить на «${THEMES[next].name}»`;
  return <button className="command theme-toggle" type="button" aria-label={label} title={label} onClick={toggle}>
    <Icon name={THEMES[next].icon} />
  </button>;
}
