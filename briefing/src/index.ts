/* Curated, tree-shakeable, browser-safe root surface: document contracts,
   pure meteorology/soaring derivations, forecast analysis, cross-model /
   multi-site / run comparison, verification scoring, and HTTP transport.
   Zero node: builtins and zero view/DOM/React code — view renderers live at
   ./meteogram, ./sounding, and ./compare-board; archive I/O lives at ./history. */
export * from "./contract.js";
export * from "./units.js";
export * from "./derive/index.js";
export * from "./analyze/index.js";
export * from "./compare.js";
export * from "./transport.js";
