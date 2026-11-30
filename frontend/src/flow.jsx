import { useEffect, useRef, useState } from 'react';
import { requestJson, withQuery } from './api.js';

const KINDS = { entry: 'запуск', function: 'функция', class: 'класс', method: 'метод' };

const baseName = (path) => path.split('/').at(-1);
const steps = (count) => {
  const last = count % 10;
  const tail = count % 100;
  if (tail > 10 && tail < 20) return `${count} шагов`;
  if (last === 1) return `${count} шаг`;
  return last >= 2 && last <= 4 ? `${count} шага` : `${count} шагов`;
};

function stepTitle(step) {
  if (step.kind === 'entry') return step.name === '<запуск>' ? `Запуск файла ${baseName(step.path)}` : `${step.name}()`;
  return step.kind === 'class' ? step.name : `${step.name}()`;
}

function Step({ step, openFile }) {
  const callerTitle = step.caller === 'запуск' ? 'запуска файла' : `${step.caller}()`;
  return <li className={`flow-step flow-${step.kind}${step.repeated ? ' is-repeated' : ''}`} style={{ '--depth': step.depth }}>
    <span className="flow-number" aria-hidden="true">{step.index}</span>
    <div className="flow-card">
      <button className="flow-open" type="button" onClick={() => openFile(step.url)}
        aria-label={`Шаг ${step.index}: ${stepTitle(step)}, ${step.path}, строки ${step.start}–${step.end}. Открыть код`}>
        <span className="flow-title">
          <span className={`graph-kind flow-kind-${step.kind}`}>{KINDS[step.kind] ?? step.kind}</span>
          <code className="flow-name">{stepTitle(step)}</code>
          {step.repeated && <span className="flow-again">уже был выше</span>}
        </span>
        <span className="flow-where" title={step.path}>{step.path}<span className="graph-line"> · стр. {step.start}–{step.end}</span></span>
        {step.doc && <span className="flow-doc">{step.doc}</span>}
      </button>
      {step.call_url && <p className="flow-caller">
        вызвано из {callerTitle}{' '}
        <button className="graph-link" type="button" onClick={() => openFile(step.call_url)}>
          {baseName(step.caller_path)}, стр. {step.call_line}
        </button>
      </p>}
    </div>
  </li>;
}

export function ExecutionFlow({ active, snapshot, urls, openFile }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [entry, setEntry] = useState('');
  const [attempt, setAttempt] = useState(0);
  const loaded = useRef(null);
  const navigation = useRef(openFile);
  navigation.current = openFile;

  useEffect(() => {
    const key = `${entry}#${attempt}`;
    if (!active || loaded.current === key) return;
    loaded.current = key;
    const controller = new AbortController();
    setPending(true);
    setError('');
    requestJson(withQuery(urls.flow, { ...snapshot, entry: entry || undefined }), { signal: controller.signal })
      .then(({ data }) => setData(data))
      .catch((failure) => { if (!controller.signal.aborted) { setError(failure.message); loaded.current = null; } })
      .finally(() => { if (!controller.signal.aborted) setPending(false); });
    return () => controller.abort();
  }, [active, entry, attempt]);

  const open = (url) => navigation.current(url);
  const entries = data?.entries ?? [];

  return <section id="flow-content" className="flow-view center-flow" role="tabpanel" aria-labelledby="flow-mode-tab" hidden={!active} tabIndex={0}>
    <header className="flow-head">
      <div>
        <h2>Что запускается и в каком порядке</h2>
        <p className="flow-lead">
          {data?.steps.length
            ? <>Читайте сверху вниз: так программа выполняется. Отступ показывает, что шаг вызван из шага выше. {steps(data.steps.length)}.</>
            : 'Показываем, какие функции вызываются, начиная с точки входа.'}
        </p>
      </div>
      {entries.length > 1 && <div className="flow-entry">
        <label htmlFor="flow-entry">Точка входа</label>
        <select id="flow-entry" value={data.entry} onChange={(event) => setEntry(event.target.value)}>
          {entries.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </div>}
    </header>
    <div className="flow-body">
      <p className="loading flow-status" role="status">{pending ? 'Разбираем код…' : ''}</p>
      {error && <><p className="error" role="alert">{error}</p>
        <button className="command graph-retry" type="button" onClick={() => setAttempt(attempt + 1)}>Повторить</button></>}
      {data && !data.steps.length && !pending && <div className="flow-empty">
        <p><strong>Точку входа не нашли.</strong></p>
        <p>Мы ищем блок <code>if __name__ == "__main__"</code>, файл <code>__main__.py</code> или функцию <code>main()</code> в файлах
          <code>main.py</code>, <code>cli.py</code>, <code>app.py</code>. Если проект — библиотека, у него нет одной последовательности запуска:
          смотрите вкладку «Граф импортов».</p>
      </div>}
      {data?.steps.length > 0 && <ol className="flow-list" aria-label="Порядок выполнения">
        {data.steps.map((step) => <Step key={step.index} step={step} openFile={open} />)}
      </ol>}
      {data?.truncated && <p className="flow-note">Цепочка длинная, показали первые шаги. Откройте нужную функцию и смотрите её вызовы в коде.</p>}
      {data?.steps.length > 0 && <p className="flow-note">Показаны только вызовы функций и классов этого проекта. Вызовы библиотек и встроенных функций пропущены,
        а порядок определён по тексту кода: ветвления и циклы здесь не различаются.</p>}
    </div>
  </section>;
}
