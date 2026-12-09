// Captured images: in-memory gallery, latest-shot thumbnail, lightbox viewer.
import { $, escapeHtml, formatClock, toast } from '../ui.js';
import { formatBytes } from '../camera-utils.js';
import { MAX_CAPTURES } from '../config.js';

export function initCaptures({ onAsk } = {}) {
  const grid = $('#captures-grid');
  const empty = $('#captures-empty');
  const count = $('#captures-count');
  const lastBtn = $('#cam-last-shot');
  const lastImg = $('#cam-last-img');
  const box = $('#lightbox');
  const boxImg = $('#lightbox-img');
  const boxMeta = $('#lightbox-meta');
  const boxDownload = $('#lightbox-download');
  const prevBtn = $('#lightbox-prev');
  const nextBtn = $('#lightbox-next');

  /** Newest first. */
  let items = [];
  let openIndex = -1;
  let returnFocus = null;

  function render() {
    empty.hidden = items.length > 0;
    grid.hidden = items.length === 0;
    count.textContent = String(items.length);

    grid.replaceChildren(...items.map((it, i) => {
      const li = document.createElement('li');
      li.innerHTML = `<button class="thumb" type="button" data-index="${i}" aria-label="Open capture from ${escapeHtml(formatClock(it.createdAt))}">
        <img src="${it.url}" alt="" loading="lazy" /><span class="thumb__time">${escapeHtml(formatClock(it.createdAt))}</span></button>`;
      return li;
    }));

    const latest = items[0];
    lastBtn.hidden = !latest;
    if (latest) lastImg.src = latest.url;
  }

  function add(shot) {
    items.unshift(shot);
    for (const old of items.splice(MAX_CAPTURES)) URL.revokeObjectURL(old.url);
    render();
    count.classList.remove('is-bumped');
    void count.offsetWidth;
    count.classList.add('is-bumped');
    toast({ title: 'Captured', text: `${shot.width}×${shot.height} · ${formatBytes(shot.size)}`, tone: 'success', timeout: 2200 });
  }

  function remove(index) {
    const [gone] = items.splice(index, 1);
    if (gone) URL.revokeObjectURL(gone.url);
    render();
    if (!items.length) close();
    else open(Math.min(index, items.length - 1));
  }

  // ---- Lightbox ----
  function open(index) {
    const it = items[index];
    if (!it) return;
    if (box.hidden) returnFocus = document.activeElement;
    openIndex = index;
    boxImg.src = it.url;
    boxMeta.innerHTML = `<span><strong>${it.width}×${it.height}</strong></span><span>${formatBytes(it.size)}</span>
      <span>${escapeHtml(formatClock(it.createdAt))}</span><span>${escapeHtml(it.deviceLabel)}</span>`;
    const stamp = it.createdAt.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    boxDownload.href = it.url;
    boxDownload.download = `notebook-${stamp}.jpg`;
    prevBtn.disabled = index >= items.length - 1; // older
    nextBtn.disabled = index <= 0; // newer
    box.hidden = false;
    box.querySelector('[data-action="close-lightbox"]').focus();
  }

  function close() {
    if (box.hidden) return;
    box.hidden = true;
    openIndex = -1;
    returnFocus?.focus?.();
  }

  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.thumb');
    if (btn) open(Number(btn.dataset.index));
  });
  lastBtn.addEventListener('click', () => open(0));
  prevBtn.addEventListener('click', () => open(openIndex + 1));
  nextBtn.addEventListener('click', () => open(openIndex - 1));
  $('#lightbox-delete').addEventListener('click', () => remove(openIndex));
  $('#lightbox-ask').addEventListener('click', () => {
    const shot = items[openIndex];
    if (!shot) return;
    close();
    onAsk?.(shot);
  });
  box.querySelector('[data-action="close-lightbox"]').addEventListener('click', close);
  box.addEventListener('click', (e) => { if (e.target.classList.contains('lightbox__stage')) close(); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' && !prevBtn.disabled) open(openIndex + 1);
    if (e.key === 'ArrowRight' && !nextBtn.disabled) open(openIndex - 1);
  });

  render();
  return { add, close, isOpen: () => !box.hidden, get items() { return items; } };
}
