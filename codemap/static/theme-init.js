(() => {
  let theme = 'light';
  try {
    if (localStorage.getItem('codemap-theme') === 'dark') theme = 'dark';
  } catch {
    // Keep the default when storage is unavailable.
  }
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
})();
