// TeX → self-contained SVG image (MathJax 3, loaded as /vendor/mathjax/tex-svg-full.js) with the
// positions of marked sub-parts, so the board can highlight "+ 5" or align on "=".
// Mark parts in TeX with \cssId{name}{…}, e.g.  2x \cssId{p1}{+ 5} \cssId{eq}{=} 15
//
// renderTex(tex, { size, color, scratch }) →
//   { dataURL, width, height, parts: { name: { x, y, width, height } } }   (px, relative to the image)

const MATHJAX_URL = '/vendor/mathjax/tex-svg-full.js';

/** Load MathJax on first use (≈2 MB), configured for self-contained SVG output. */
function ensureMathJax() {
  if (window.MathJax?.tex2svgPromise || document.querySelector(`script[src="${MATHJAX_URL}"]`)) return;
  if (!window.MathJax) {
    window.MathJax = {
      startup: { typeset: false },
      tex: { packages: { '[+]': ['html', 'mhchem'] } },
      svg: { fontCache: 'none' },
    };
  }
  const s = document.createElement('script');
  s.src = MATHJAX_URL;
  s.async = true;
  document.head.appendChild(s);
}

const waitForMathJax = (timeoutMs = 15000) => new Promise((resolve, reject) => {
  ensureMathJax();
  const t0 = performance.now();
  (function poll() {
    const mj = window.MathJax;
    if (mj?.tex2svgPromise && mj.startup?.promise) return mj.startup.promise.then(() => resolve(mj));
    if (performance.now() - t0 > timeoutMs) return reject(new Error('MathJax did not load (/vendor/mathjax/tex-svg-full.js)'));
    setTimeout(poll, 50);
  }());
});

const toDataURL = (svgText) => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgText)))}`;

export async function renderTex(tex, { size = 40, color = '#1e1e1e', scratch, display = true } = {}) {
  const MathJax = await waitForMathJax();
  const host = scratch || document.body;
  const node = await MathJax.tex2svgPromise(tex, { display });
  const box = document.createElement('div');
  box.style.cssText = `position:absolute;left:-10000px;top:0;font-size:${size}px;color:${color};line-height:1`;
  box.appendChild(node);
  host.appendChild(box);
  try {
    const svg = node.querySelector('svg');
    if (!svg) throw new Error('MathJax produced no SVG');
    const err = node.querySelector('[data-mjx-error]');
    if (err) throw new Error(`TeX error: ${err.getAttribute('data-mjx-error')}`);
    const r = svg.getBoundingClientRect();
    const width = Math.ceil(r.width);
    const height = Math.ceil(r.height);
    const parts = {};
    for (const el of svg.querySelectorAll('[id]')) {
      const pr = el.getBoundingClientRect();
      parts[el.id] = { x: pr.left - r.left, y: pr.top - r.top, width: pr.width, height: pr.height };
    }
    const clone = svg.cloneNode(true);
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.style.cssText = '';
    const text = new XMLSerializer().serializeToString(clone).replaceAll('currentColor', color);
    return { dataURL: toDataURL(text), width, height, parts };
  } finally {
    box.remove();
  }
}
