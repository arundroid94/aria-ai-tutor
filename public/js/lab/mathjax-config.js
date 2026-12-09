// MathJax 3 configuration for the teaching board: SVG output with glyphs inlined as paths
// (fontCache 'none') so each formula becomes a self-contained SVG image. \cssId (html extension)
// marks sub-parts so they can be located for highlights; mhchem for chemistry.
window.MathJax = {
  startup: { typeset: false },
  tex: { packages: { '[+]': ['html', 'mhchem'] } },
  svg: { fontCache: 'none' },
};
