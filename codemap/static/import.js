const form = document.querySelector('.import-form');
const importButton = form.querySelector('.import-button');
const importStatus = document.querySelector('.loading');
const importError = form.querySelector('.error');

form.addEventListener('submit', (event) => {
  if (importButton.disabled) {
    event.preventDefault();
    return;
  }
  importButton.disabled = true;
  form.setAttribute('aria-busy', 'true');
  if (importError) importError.hidden = true;
  importStatus.textContent = 'Получаем снимок репозитория…';
});

window.addEventListener('pageshow', () => {
  importButton.disabled = false;
  form.removeAttribute('aria-busy');
  if (importError) importError.hidden = false;
  importStatus.textContent = '';
});

const copyButton = document.querySelector('.copy-sha');
if (copyButton) {
  const copyStatus = document.querySelector('.copy-status');
  const fallback = document.querySelector('.sha-fallback');
  const fullSha = fallback.querySelector('input');
  let copyFeedbackTimer;
  let copyRequest = 0;

  document.querySelector('.commit-static').hidden = true;
  copyButton.hidden = false;
  copyButton.addEventListener('click', async () => {
    const request = ++copyRequest;
    clearTimeout(copyFeedbackTimer);
    delete copyButton.dataset.copied;
    copyStatus.textContent = '';
    try {
      await navigator.clipboard.writeText(copyButton.dataset.sha);
      if (request !== copyRequest) return;
      fallback.hidden = true;
      copyButton.dataset.copied = '';
      copyStatus.textContent = 'Полный SHA скопирован.';
      copyFeedbackTimer = setTimeout(() => {
        delete copyButton.dataset.copied;
        copyStatus.textContent = '';
      }, 2400);
    } catch {
      if (request !== copyRequest) return;
      fallback.hidden = false;
      copyStatus.textContent = 'Скопируйте полный SHA из поля.';
      fullSha.focus();
      fullSha.select();
    }
  });

  fallback.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    fallback.hidden = true;
    copyStatus.textContent = '';
    copyButton.focus();
  });
}

const repositorySwitch = document.querySelector('.repository-switch');
if (repositorySwitch) {
  repositorySwitch.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !repositorySwitch.open) return;
    repositorySwitch.open = false;
    repositorySwitch.querySelector('summary').focus();
  });
}

const selectedFileLink = document.querySelector('.tree-link[aria-current="page"]');
if (selectedFileLink?.getClientRects().length && new URLSearchParams(location.search).has('file')) {
  selectedFileLink.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
