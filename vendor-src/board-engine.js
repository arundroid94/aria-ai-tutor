// Sealed teaching-board engine. This is the ONLY file that touches React/Excalidraw; it is
// bundled by scripts/build-vendor.mjs into /vendor/excalidraw/board.js. The app talks to it
// through the plain-JS facade returned by mountBoard() — no React anywhere in app code.
//
// APIs used (Excalidraw docs, v0.18): <Excalidraw excalidrawAPI viewModeEnabled zenModeEnabled
// UIOptions initialData theme>, convertToExcalidrawElements (skeleton API), excalidrawAPI.
// updateScene / getSceneElements / addFiles / scrollToContent, FONT_FAMILY, CaptureUpdateAction;
// @excalidraw/mermaid-to-excalidraw parseMermaidToExcalidraw (flowcharts → elements).
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Excalidraw,
  convertToExcalidrawElements,
  FONT_FAMILY,
  CaptureUpdateAction,
} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';

// Clean, readable style (no hand-drawn wobble).
export const STYLE = Object.freeze({
  fontFamily: FONT_FAMILY?.Nunito ?? FONT_FAMILY?.Helvetica ?? 2,
  roughness: 0,
  strokeWidth: 2,
  strokeColor: '#1e1e1e',
});
const NEVER = CaptureUpdateAction?.NEVER ?? 'NEVER';

const randomNonce = () => Math.floor(Math.random() * 2 ** 31);
let fileSeq = 0;

/** Apply clean defaults to a skeleton (and its label) unless explicitly set. */
function styled(sk) {
  const out = { roughness: STYLE.roughness, strokeWidth: STYLE.strokeWidth, ...sk };
  if (['rectangle', 'diamond', 'ellipse', 'arrow', 'line'].includes(out.type) && !out.strokeColor) out.strokeColor = STYLE.strokeColor;
  if (out.type === 'rectangle' && out.roundness === undefined) out.roundness = { type: 3 };
  if (out.type === 'text' && out.fontFamily === undefined) out.fontFamily = STYLE.fontFamily;
  if (out.label && out.label.fontFamily === undefined) out.label = { ...out.label, fontFamily: STYLE.fontFamily };
  return out;
}

const summary = (el) => ({ id: el.id, type: el.type, x: el.x, y: el.y, width: el.width, height: el.height, containerId: el.containerId ?? null, text: el.text ?? undefined });

/**
 * Mount the board into `container`. Resolves with the facade once Excalidraw is ready.
 * opts: { assetPath = '/vendor/excalidraw/', readOnly = true, theme = 'light', background = '#ffffff' }
 */
export function mountBoard(container, opts = {}) {
  const { assetPath = '/vendor/excalidraw/', readOnly = true, theme = 'light', background = '#ffffff' } = opts;
  // Fonts are self-hosted (CSP); must be set before Excalidraw loads fonts.
  if (!window.EXCALIDRAW_ASSET_PATH) window.EXCALIDRAW_ASSET_PATH = assetPath;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Board engine did not become ready within 15 s')), 15000);
    const root = createRoot(container);
    root.render(createElement(Excalidraw, {
      excalidrawAPI: (api) => {
        if (!api) return;
        // Resolve only once the canvas has measured its container: a fit/scroll issued before
        // that (seen in the spike) computes against a 0×0 viewport and zooms out to 10%.
        const t0 = performance.now();
        (function ready() {
          const { width, height } = api.getAppState();
          if ((width > 0 && height > 0) || performance.now() - t0 > 2000) {
            clearTimeout(timer);
            // Load the board font before any text is created: text measured with a fallback font
            // was clipped once Nunito arrived ("Solving Linear Equatior").
            const fontReady = document.fonts?.load ? document.fonts.load('20px Nunito').catch(() => null) : Promise.resolve();
            Promise.race([fontReady, new Promise((r) => setTimeout(r, 2500))]).then(() => resolve(createFacade(api, root)));
          } else requestAnimationFrame(ready);
        }());
      },
      viewModeEnabled: readOnly, // Aria's surface: student can pan/zoom, not edit
      zenModeEnabled: true,
      gridModeEnabled: false,
      theme,
      detectScroll: false,
      handleKeyboardGlobally: false,
      UIOptions: {
        canvasActions: {
          changeViewBackgroundColor: false, clearCanvas: false, export: false, loadScene: false,
          saveToActiveFile: false, toggleTheme: false, saveAsImage: false,
        },
      },
      initialData: {
        elements: [],
        appState: {
          viewBackgroundColor: background,
          currentItemFontFamily: STYLE.fontFamily,
          currentItemRoughness: STYLE.roughness,
        },
      },
    }));
  });
}

function createFacade(api, root) {
  const all = () => api.getSceneElementsIncludingDeleted();
  const live = () => api.getSceneElements();
  const commit = (elements) => api.updateScene({ elements, captureUpdate: NEVER });
  const bump = (el, patch) => ({ ...el, ...patch, version: (el.version || 1) + 1, versionNonce: randomNonce(), updated: Date.now() });

  const board = {
    style: STYLE,

    /** Add skeleton elements (ids preserved). Returns summaries of every created element. */
    add(skeletons) {
      const created = convertToExcalidrawElements(skeletons.map(styled), { regenerateIds: false });
      commit([...all(), ...created]);
      return created.map(summary);
    },

    /** Patch elements by id (colour, opacity, position…). Returns ids actually updated. */
    update(patches) {
      const byId = new Map(Object.entries(patches));
      const done = [];
      commit(all().map((el) => {
        if (!byId.has(el.id) || el.isDeleted) return el;
        done.push(el.id);
        return bump(el, byId.get(el.id));
      }));
      return done;
    },

    /** Remove elements by id (and text bound inside them). */
    remove(ids) {
      const gone = new Set(ids);
      for (const el of all()) if (el.containerId && gone.has(el.containerId)) gone.add(el.id);
      commit(all().map((el) => (gone.has(el.id) && !el.isDeleted ? bump(el, { isDeleted: true }) : el)));
      return [...gone];
    },

    clear() {
      commit(all().map((el) => (el.isDeleted ? el : bump(el, { isDeleted: true }))));
    },

    /** Image from a data URL (no public URL needed). */
    addImage({ id, dataURL, mimeType = 'image/png', x, y, width, height }) {
      // Unique per image: Excalidraw caches decoded images by fileId and never reloads a cached id,
      // so reusing an element id (q1, m1 in the next session) would draw the OLD image, stretched.
      const fileId = `file-${id}-${Date.now().toString(36)}-${++fileSeq}`;
      api.addFiles([{ id: fileId, dataURL, mimeType, created: Date.now() }]);
      return board.add([{ type: 'image', id, fileId, x, y, width, height, status: 'saved' }]);
    },

    /** Mermaid flowchart → native elements, offset to (x, y), ids prefixed to stay unique. */
    async mermaid(syntax, { x = 0, y = 0, prefix = 'm', fontSize = 18 } = {}) {
      const { parseMermaidToExcalidraw } = await import('@excalidraw/mermaid-to-excalidraw');
      const { elements, files } = await parseMermaidToExcalidraw(syntax, { fontSize });
      const pid = (id) => (id ? `${prefix}-${id}` : id);
      const minX = Math.min(...elements.map((e) => e.x ?? 0));
      const minY = Math.min(...elements.map((e) => e.y ?? 0));
      const shifted = elements.map((e) => ({
        ...e,
        id: pid(e.id),
        x: (e.x ?? 0) - minX + x,
        y: (e.y ?? 0) - minY + y,
        ...(e.start?.id ? { start: { ...e.start, id: pid(e.start.id) } } : {}),
        ...(e.end?.id ? { end: { ...e.end, id: pid(e.end.id) } } : {}),
        ...(e.groupIds ? { groupIds: e.groupIds.map(pid) } : {}),
      }));
      if (files) api.addFiles(Object.values(files));
      return board.add(shifted);
    },

    /** Smoothly bring elements (default: everything) into view. */
    /**
     * Smoothly bring elements (default: everything) into view.
     * fit 'content' (default): zoom 10–100% — never enlarges small content past 100%.
     * fit 'viewport': fills the viewport (zoomFactor), may zoom beyond 100%.
     */
    scrollTo(ids, { animate = true, duration = 600, zoomFactor = 0.85, fit = 'content' } = {}) {
      const want = ids?.length ? new Set(ids) : null;
      const target = want ? live().filter((el) => want.has(el.id)) : live();
      if (!target.length) return false;
      const opts = fit === 'viewport' ? { fitToViewport: true, viewportZoomFactor: zoomFactor } : { fitToContent: true };
      api.scrollToContent(target, { ...opts, animate, duration });
      return true;
    },

    /**
     * Bring a scene rectangle into view (zoom ≤ maxZoom), animated. Used by the camera follow so
     * the full width of a section (incl. side notes) stays visible while it scrolls downward.
     * Excalidraw appState: viewport = (scene + scroll) × zoom.
     */
    fitRect({ x, y, w, h }, { padding = 28, maxZoom = 1, duration = 450 } = {}) {
      const st = api.getAppState();
      const vw = st.width;
      const vh = st.height;
      if (!vw || !vh || !(w > 0) || !(h > 0)) return false;
      const zoom = Math.max(0.1, Math.min(maxZoom, (vw - 2 * padding) / w, (vh - 2 * padding) / h));
      const target = { zoom, scrollX: vw / (2 * zoom) - (x + w / 2), scrollY: padding / zoom - y };
      if (h * zoom < vh - 2 * padding) target.scrollY = vh / (2 * zoom) - (y + h / 2); // short: centre
      const from = { zoom: st.zoom.value, scrollX: st.scrollX, scrollY: st.scrollY };
      const t0 = performance.now();
      const ease = (t) => 1 - (1 - t) ** 3;
      const step = () => {
        const k = duration ? Math.min(1, (performance.now() - t0) / duration) : 1;
        const e = ease(k);
        const lerp = (a, b) => a + (b - a) * e;
        api.updateScene({ appState: { zoom: { value: lerp(from.zoom, target.zoom) }, scrollX: lerp(from.scrollX, target.scrollX), scrollY: lerp(from.scrollY, target.scrollY) }, captureUpdate: NEVER });
        if (k < 1) requestAnimationFrame(step);
      };
      step();
      return true;
    },

    elements: () => live().map(summary),
    get: (id) => { const el = live().find((e) => e.id === id); return el ? summary(el) : null; },
    zoom: () => api.getAppState().zoom?.value ?? 1,
    destroy: () => root.unmount(),
  };
  return board;
}
