(() => {
  let saved = null;
  try {
    saved = localStorage.getItem('codemap-theme');
  } catch {
    // Keep the default when storage is unavailable.
  }
  const theme = saved === 'dark' || saved === 'graphite' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  if (saved === 'graphite') document.documentElement.dataset.palette = saved;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
})();
