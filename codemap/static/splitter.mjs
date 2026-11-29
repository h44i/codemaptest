// Draggable divider: mouse, touch and keyboard (arrows, Home, End), double click restores the default.

export function clampSize(value, minimum, maximum) {
  return Math.min(Math.max(minimum, maximum), Math.max(minimum, Math.round(value)));
}

// sign = 1: moving the pointer right/down makes the area bigger; sign = -1: moving it left/up does.
export function draggedSize({ start, delta, sign, minimum, maximum }) {
  return clampSize(start + sign * delta, minimum, maximum);
}

export function mountSplitter(handle, {
  axis = 'x', sign = 1, minimum, maximum, current, apply, storageKey, label,
}) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const vertical = axis === 'y';
  const keys = vertical ? { less: 'ArrowUp', more: 'ArrowDown' } : { less: 'ArrowLeft', more: 'ArrowRight' };
  let size;
  let preferred;
  let low;
  let high;
  let drag;

  try {
    const stored = Number(localStorage.getItem(storageKey));
    if (Number.isFinite(stored) && stored > 0) preferred = stored;
  } catch {
    // Resizing keeps working for this page when storage is unavailable.
  }

  function setSize(value) {
    size = clampSize(value, low, high);
    apply(size);
    handle.setAttribute('aria-valuenow', size);
    handle.setAttribute('aria-valuetext', `${size} пикс.`);
  }

  function limits() {
    low = minimum();
    high = Math.max(low, maximum());
    handle.setAttribute('aria-valuemin', low);
    handle.setAttribute('aria-valuemax', high);
  }

  function save() {
    preferred = size;
    try {
      localStorage.setItem(storageKey, size);
    } catch {
      // The size is kept until the page is closed.
    }
  }

  function fit() {
    limits();
    if (preferred !== undefined) setSize(preferred);
  }

  function reset() {
    preferred = undefined;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Nothing to clean up.
    }
    apply(null);
    limits();
    setSize(current());
  }

  function finish() {
    drag = undefined;
    delete handle.dataset.resizing;
  }

  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical');
  handle.tabIndex = 0;
  if (label) handle.setAttribute('aria-label', label);

  handle.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 64 : 16;
    const next = {
      [keys.less]: size - sign * step, [keys.more]: size + sign * step, Home: low, End: high,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setSize(next);
    save();
  }, options);

  handle.addEventListener('pointerdown', (event) => {
    if (drag || event.button !== 0) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    limits();
    setSize(current());
    drag = { id: event.pointerId, origin: vertical ? event.clientY : event.clientX, start: size };
    handle.setPointerCapture(drag.id);
    handle.dataset.resizing = '';
  }, options);

  handle.addEventListener('pointermove', (event) => {
    if (event.pointerId !== drag?.id) return;
    const delta = (vertical ? event.clientY : event.clientX) - drag.origin;
    setSize(draggedSize({ start: drag.start, delta, sign, minimum: low, maximum: high }));
  }, options);

  handle.addEventListener('pointerup', (event) => {
    if (event.pointerId !== drag?.id) return;
    finish();
    save();
  }, options);

  handle.addEventListener('lostpointercapture', (event) => {
    if (event.pointerId === drag?.id) finish();
  }, options);

  handle.addEventListener('dblclick', reset, options);
  window.addEventListener('resize', fit, options);
  fit();
  handle.setAttribute('aria-valuenow', preferred === undefined ? current() : size);

  return () => { finish(); listeners.abort(); };
}
