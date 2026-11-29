export function withQuery(url, params) {
  const target = new URL(url, window.location.href);
  for (const [key, value] of Object.entries(params)) {
    if (value != null) target.searchParams.set(key, value);
  }
  return target;
}

export async function requestJson(url, { method = 'GET', body, signal } = {}) {
  const response = await fetch(url, {
    method, signal, cache: 'no-store',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Не удалось выполнить запрос.');
  return { data, location: response.headers.get('Location') };
}

export async function streamAnswer(url, body, setStage, signal) {
  const response = await fetch(url, {
    method: 'POST', signal, cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) throw new Error('Не удалось получить ответ. Повторите запрос.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        const [name, line] = frame.split('\n');
        if (!name.startsWith('event: ') || !line?.startsWith('data: ')) continue;
        const data = JSON.parse(line.slice(6));
        if (name === 'event: done') return data;
        if (name === 'event: error') throw new Error(data.message);
        if (name === 'event: stage') setStage(data.stage);
      }
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new Error('Связь с сервером прервалась. Проверьте историю перед повторной отправкой.');
}

export function followLink(event, navigate) {
  if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(event.currentTarget.href, event.currentTarget);
}

export function tabArrow(event, names, current, select) {
  const change = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!change && !['Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? names.length - 1
    : (names.indexOf(current) + change + names.length) % names.length;
  select(names[target]);
  event.currentTarget.querySelectorAll('[role=tab]')[target]?.focus();
}
