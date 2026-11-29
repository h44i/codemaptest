import { useState } from 'react';
import { Icon } from './icons.jsx';

export function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');

  function toggle() {
    const theme = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
    setDark(!dark);
    try {
      localStorage.setItem('codemap-theme', theme);
    } catch {
      // The current page still supports switching if storage is unavailable.
    }
  }

  return <button className="command theme-toggle" type="button" aria-label="Тёмная тема" aria-pressed={dark}
    title={dark ? 'Включить светлую тему' : 'Включить тёмную тему'} onClick={toggle}>
    <Icon name={dark ? 'sun' : 'moon'} />
  </button>;
}
