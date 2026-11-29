const form = document.querySelector('.import-form');
const importButton = form.querySelector('.import-button');
const importStatus = form.parentElement.querySelector('.import-status');
const importError = form.querySelector('.error');
const importInput = form.elements.url;
const openImportedSnapshot = form.parentElement.querySelector('.open-imported-snapshot');
const importStages = {
  queued: 'Ожидаем начала импорта…',
  cloning: 'Получаем снимок репозитория…',
  reading: 'Читаем исходные файлы…',
  saving: 'Сохраняем снимок…',
};

function setImportBusy(busy) {
  importButton.disabled = busy;
  if (busy) form.setAttribute('aria-busy', 'true');
  else form.removeAttribute('aria-busy');
}

async function fetchImport(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(typeof data?.detail === 'string' ? data.detail : 'Не удалось запустить или проверить импорт.');
  }
  return { data, location: response.headers.get('Location') };
}

form.addEventListener('submit', async (event) => {
  if (!form.dataset.startUrl) return;
  event.preventDefault();
  if (importButton.disabled) {
    return;
  }
  setImportBusy(true);
  importError.hidden = true;
  importInput.removeAttribute('aria-invalid');
  importInput.setAttribute('aria-describedby', 'import-hint');
  importStatus.textContent = importStages.queued;
  try {
    const { data, location: statusUrl } = await fetchImport(form.dataset.startUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: importInput.value }),
    });
    let job = data;
    while (job.stage !== 'ready' && job.stage !== 'failed') {
      const message = importStages[job.stage];
      if (!message || !statusUrl) throw new Error('Не удалось проверить состояние импорта.');
      if (importStatus.textContent !== message) importStatus.textContent = message;
      await new Promise((resolve) => setTimeout(resolve, 500));
      job = (await fetchImport(statusUrl)).data;
    }
    if (job.stage === 'failed') throw new Error(job.message || 'Не удалось импортировать репозиторий.');
    importStatus.textContent = 'Открываем готовый снимок…';
    openImportedSnapshot.elements.repository.value = job.repository;
    openImportedSnapshot.elements.sha.value = job.sha;
    openImportedSnapshot.submit();
  } catch (error) {
    importStatus.textContent = '';
    importError.textContent = error.message || 'Не удалось запустить импорт.';
    importError.hidden = false;
    importInput.setAttribute('aria-describedby', 'import-hint import-error');
    setImportBusy(false);
  }
});

window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  setImportBusy(false);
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
