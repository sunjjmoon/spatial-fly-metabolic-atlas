// =====================================================================
// sFMA — Spatial Flux (flux.html)
// Data written by 05_spatial_flux.ipynb into data/flux/
//   flux_core.json   network, tissue-by-fly flux means, heatmap, correlation
//   flux_pixels.json per-pixel values (spatial reaction maps, SSR map)   [loaded when needed]
//   flux_fit.json    MID boxplot statistics, residual and SSR histograms [loaded when needed]
// =====================================================================

const PLOT_BG = "#fffdf9";
const INK = "#1f2420";
const ACCENT = "#8C1D2F";
const UM_PER_GRID_UNIT = 20;     // laser raster width = 20 um (confirmed); the flux pixels sit on the same grid as the Single-Fly Explorer
const SCALE_BAR_UM = 500;
const $ = (id) => document.getElementById(id);

let CORE = null, PIX = null, FIT = null;
let NET = null, VAR_IDX = {}, ROWS = {}, TISSUE_KEYS = [];
let renderToken = 0;

const viewSelect = $("fx-view-select"), container = $("fx-container"), noteEl = $("fx-note");
const fluxControls = $("fx-flux-controls"), compareControls = $("fx-compare-controls"), spatialControls = $("fx-spatial-controls");
const pctControls = $("fx-pct-controls"), corrControls = $("fx-corr-controls"), midControls = $("fx-mid-controls"), groupControls = $("fx-group-controls");
const tissueSelect = $("fx-tissue"), refSelect = $("fx-ref"), testSelect = $("fx-test"), rangeInput = $("fx-range");
const rxnSelect = $("fx-rxn"), modeSelect = $("fx-mode"), pctSelect = $("fx-pct"), corrSelect = $("fx-corr-tissue");
const metSelect = $("fx-met"), groupSelect = $("fx-group"), scaleControls = $("fx-scale-controls"), scaleToggle = $("fx-scale-toggle");

const VIEW_NOTES = {
  flux: "Net flux through each reaction of the central carbon network in the chosen tissue, relative to the glucose input (= 100). Labels show mean ± SD across individual flies (SD = between-fly scatter, not a confidence interval). Arrow width = flux magnitude; arrow direction = sign of the mean net flux. Flux values do not represent absolute values.",
  compare: "Tissue is compared with Tissue (reference), which represents the basis network. Arrow color = log2 fold change of the mean flux (Tissue / Tissue (reference); 0.1 is added to both means); arrow width = flux magnitude in the reference tissue; label = mean ± SD across the flies of Tissue of the percentage difference from the reference mean, (Tissue − reference mean) / (reference mean + 0.1) × 100. Glucose input and upper part of glycolysis is set to 100 across tissues (black), fixed in our model estimation.",
  spatial: "Flux of each reaction at every pixel of the flies fed with glucose tracer (flux relative to glucose input = 100; magnitude of the net flux). Flux magnitude: color limit = the chosen percentile of the non-zero pixel values pooled across the flies; higher values are saturated. Relative flux: z-score of the magnitude across all pixels, and red = above the average pixel. Same color limits for all flies.",
  heatmap: "Percentage difference of each tissue's mean flux from the mean across tissues, for each reaction (tissue means are averaged across flies first). Only reactions in which at least one tissue differs by more than {MINPCT}% are shown. Red = higher than the tissue average, blue = lower; colors saturate at ±{CLIP}%. Rows and columns are hierarchically clustered (average linkage, Euclidean distance). {EXCL} are excluded.",
  corr: "Pearson correlation between tissues of their z-scored flux profiles. Tissues are hierarchically clustered. Select a tissue on the left to list its correlation with every other tissue.",
  mid: "Mass isotopomer distributions (MIDs) measured by MSI (experimental) and simulated from the best-fit fluxes for the fitted metabolites, one value per pixel and isotopologue. Boxes show the interquartile range with the median; whiskers extend to the most extreme value within 1.5 × the interquartile range (outliers are not drawn).",
  ssr: "Sum of squared residuals (SSR) between measured and simulated MIDs at every pixel for the best-fit solution; lower values indicate a better fit. Color limit = the chosen percentile of all pixels.",
  err: "Top: residual (simulated − measured) for every pixel and isotopologue of the fitted downstream metabolites, for each fly and for all flies combined; the dashed line marks zero. Bottom: SSR per pixel. Curves show the fraction of values in each bin. The table summarizes the residuals.",
};

// ---------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------
const fmtNum = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : Number(v).toFixed(d));
const mean = (a) => a.reduce((p, q) => p + q, 0) / a.length;
const sdev = (a, ddof = 1) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / (a.length - ddof)); };
const COMPARE_SD_DDOF = 0;   // script_06 comparison labels use the population SD (numpy .std()); flux-map labels use the sample SD
function percentile(arr, p) {   // linear interpolation, as numpy.percentile
  const v = Float64Array.from(arr).sort(); if (!v.length) return 1;
  const k = (p / 100) * (v.length - 1), f = Math.floor(k), c = Math.min(f + 1, v.length - 1);
  return v[f] + (v[c] - v[f]) * (k - f);
}
function showMessage(html) { container.innerHTML = `<p style="padding:20px;color:${INK}">${html}</p>`; }
function newBlock() { const b = document.createElement("div"); b.className = "chart-block"; container.appendChild(b); return b; }
function downloadCsv(filename, header, rows) {
  const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const text = [header, ...rows].map((r) => r.map(esc).join(",")).join("\n");
  saveBlob(new Blob([text], { type: "text/csv" }), filename);
}
function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function tableBlock(block, title, filename, dispRows, header, rawRows, csvHeader) {
  const id = "fx-dl-" + Math.random().toString(36).slice(2, 7);
  const head = document.createElement("div"); head.className = "lb-table-head"; head.style.marginTop = "18px";
  head.innerHTML = `<div>${title ? `<h3>${title}</h3>` : ""}</div><div><button class="btn-secondary" id="${id}">Download table (CSV)</button></div>`;
  block.appendChild(head);
  const wrap = document.createElement("div"); wrap.className = "lb-table-scroll";
  wrap.innerHTML = `<table class="lb-table"><thead><tr>${header.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${dispRows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  block.appendChild(wrap);
  $(id).addEventListener("click", () => downloadCsv(filename, csvHeader || header, rawRows));
}
const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const MAGMA = ["#000004", "#140e36", "#3b0f70", "#641a80", "#8c2981", "#b73779", "#de4968", "#f7705c", "#fe9f6d", "#fecf92", "#fcfdbf"].map(hex2rgb);
const RDBU_R = ["#053061", "#2166ac", "#4393c3", "#92c5de", "#d1e5f0", "#f7f7f7", "#fddbc7", "#f4a582", "#d6604d", "#b2182b", "#67001f"].map(hex2rgb);
function stopColor(stops, t) {
  t = Math.min(1, Math.max(0, t)); const n = stops.length - 1, p = t * n, i = Math.min(n - 1, Math.floor(p)), f = p - i;
  const a = stops[i], b = stops[i + 1];
  return `rgb(${[0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * f)).join(",")})`;
}
const toScale = (stops) => stops.map((c, i) => [i / (stops.length - 1), `rgb(${c.join(",")})`]);
const VIRIDIS_SCALE = toScale(["#440154", "#482878", "#3e4989", "#31688e", "#26828e", "#1f9e89", "#35b779", "#6ece58", "#b5de2b", "#fde725"].map(hex2rgb));
const MAGMA_SCALE = toScale(MAGMA), RDBU_R_SCALE = toScale(RDBU_R);
const tissueLabel = (i) => CORE.tissues[i].key;
const tissueShort = (k) => (CORE.tissues.find((t) => t.key === k) || { short: k }).short;
const widthOf = (val) => { const v = Math.abs(val); for (const b of NET.width_bins) { if (b.upper === null || v < b.upper) return b.width; } return NET.width_bins[NET.width_bins.length - 1].width; };
const baseLayout = (extra) => Object.assign({ paper_bgcolor: PLOT_BG, plot_bgcolor: PLOT_BG, font: { color: INK } }, extra);
const PLOT_CFG = (name) => ({ responsive: true, displaylogo: false, toImageButtonOptions: { format: "png", scale: 2, filename: name } });

// ---------------------------------------------------------------------
// data access
// ---------------------------------------------------------------------
function buildIndex() {
  NET = CORE.network;
  CORE.table.vars.forEach((v, i) => { VAR_IDX[v] = i; });
  ROWS = {};
  CORE.table.rows.forEach((r) => { (ROWS[r[0]] = ROWS[r[0]] || []).push({ fly: r[1], n: r[2], vals: r.slice(3) }); });
  TISSUE_KEYS = CORE.tissues.map((t) => t.key);
}
function edgeReps(e, t) {          // per-fly value of an edge in tissue index t (sum of its columns)
  const idx = e.cols.map((c) => VAR_IDX[c]).filter((i) => i !== undefined);
  if (!idx.length || !ROWS[t]) return [];
  return ROWS[t].map((r) => idx.reduce((s, j) => s + r.vals[j], 0));
}
async function loadPixels() {
  if (PIX) return PIX;
  const res = await fetch("data/flux/flux_pixels.json");
  if (!res.ok) throw new Error("flux_pixels.json " + res.status);
  PIX = await res.json();
  PIX.byFly = PIX.flies.map(() => []);
  PIX.fly.forEach((f, i) => PIX.byFly[f].push(i));
  PIX.xmin = PIX.x.reduce((m, v) => (v < m ? v : m), Infinity);
  PIX.xmax = PIX.x.reduce((m, v) => (v > m ? v : m), -Infinity); PIX.ymin = PIX.y.reduce((m, v) => (v < m ? v : m), Infinity);
  PIX.ymax = PIX.y.reduce((m, v) => (v > m ? v : m), -Infinity);
  return PIX;
}
async function loadFit() {
  if (FIT) return FIT;
  const res = await fetch("data/flux/flux_fit.json");
  if (!res.ok) throw new Error("flux_fit.json " + res.status);
  FIT = await res.json();
  return FIT;
}

// ---------------------------------------------------------------------
// network drawing (SVG)
// ---------------------------------------------------------------------
const VB = { x0: -6.6, x1: 9.2, y0: -3.2, y1: 10.7, S: 62 };
const sx = (x) => (x - VB.x0) * VB.S, sy = (y) => (VB.y1 - y) * VB.S;
const COMPARE_OFFSETS = { TPI_c: [0.2, 0.2], PYK_c: [0.7, 0], PYR_trans: [0.7, -0.1], PDH_m: [0.8, 0], PC_m: [-0.5, -0.2], ACONT_ICDH_m: [-0.2, 0],
  MDH_m: [-0.2, 0], FUMH_m: [-0.2, 0], ASPTA_m_net: [0, 0.1], ASPGLU_m: [0, 0.1], GLND_m: [0.3, 0.1],
  CS_m: [0.55, 0.3], AKGD_SUCOAS_m: [0.65, 0], GLU_NET_Transport: [0.6, 0.1] };
// arrows start/stop at the edge of the node label (half-width ~0.075 units per character)
function nodeMargin(n, ux, uy) {
  const hw = NET.hidden.includes(n) ? 0.12 : n.length * 0.075 + 0.05, hh = NET.hidden.includes(n) ? 0.12 : 0.16;
  return Math.min(hw / Math.max(Math.abs(ux), 1e-6), hh / Math.max(Math.abs(uy), 1e-6)) + 0.06;
}
const bez = (p0, c, p2, t) => [(1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p2[0], (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p2[1]];

// ---------------------------------------------------------------------
// hover tooltips for the arrows of the flux and comparison maps
// ---------------------------------------------------------------------
const METAB_NAMES = { GLC_ext: "Glucose (external)", Glc_c: "Glucose", DHAP_c: "Dihydroxyacetone phosphate", GAP_c: "Glyceraldehyde-3-phosphate", G3P_c: "Glycerol-3-phosphate", G3P_e: "Glycerol-3-phosphate (exported)",
  Pyr_c: "Pyruvate (cytosol)", Pyr_m: "Pyruvate (mitochondria)", Lac_c: "Lactate", Lac_e: "Lactate (exported)", AcCoA_m: "Acetyl-CoA", Cit_m: "Citrate", OAC_m: "Oxaloacetate", AKG_m: "α-Ketoglutarate",
  Suc_m: "Succinate", Fum_m: "Fumarate", Mal_m: "Malate", Gln_m: "Glutamine", Glu_m: "Glutamate (mitochondria)", Glu_c: "Glutamate (cytosol)", Asp_m: "Aspartate (mitochondria)", Asp_c: "Aspartate (cytosol)" };
const REACTION_INFO = {
  GLC_total_input: { name: "Glucose input", note: "Total glucose entering the model (labeled + unlabeled); set to 100." },
  HEX_c: { name: "Upper glycolysis (lumped)", note: "Hexokinase to aldolase; fixed in the model." },
  TPI_c: { name: "Triose-phosphate isomerase" },
  G3PDH_c: { name: "Glycerol-3-phosphate dehydrogenase" },
  G3P_sink: { name: "Glycerol-3-phosphate sink", note: "Net exchange of glycerol-3-phosphate with the outside." },
  PYK_c: { name: "Lower glycolysis (lumped)", note: "Glyceraldehyde-3-phosphate to pyruvate, ending with pyruvate kinase." },
  LDH_c: { name: "Lactate dehydrogenase" },
  LAC_output: { name: "Lactate output", note: "Lactate leaving the tissue." },
  PYR_trans: { name: "Mitochondrial pyruvate transport" },
  PDH_m: { name: "Pyruvate dehydrogenase" },
  PC_m: { name: "Pyruvate carboxylase" },
  CS_m: { name: "Citrate synthase" },
  ACONT_ICDH_m: { name: "Aconitase + isocitrate dehydrogenase (lumped)" },
  AKGD_SUCOAS_m: { name: "α-Ketoglutarate dehydrogenase + succinyl-CoA synthetase (lumped)" },
  SUCD_m: { name: "Succinate dehydrogenase" },
  FUMH_m: { name: "Fumarase" },
  MDH_m: { name: "Malate dehydrogenase" },
  GLND_m: { name: "Glutaminase" },
  "ASPTA_m_net:AKG_m": { name: "Aspartate aminotransferase + glutamate dehydrogenase", note: "Combined flux from α-ketoglutarate to glutamate." },
  "ASPTA_m_net:Asp_m": { name: "Aspartate aminotransferase" },
  ASPGLU_m: { name: "Aspartate–glutamate carrier (mitochondrial)" },
  GLU_NET_Transport: { name: "Glutamate transport", note: "Combined glutamate transport between cytosol and mitochondria." },
};
function rxnTip(it) {
  const e = it.edge, info = REACTION_INFO[e.rxn + ":" + e.u] || REACTION_INFO[e.rxn] || {};
  const nm = (n) => METAB_NAMES[n] || n;
  const html = `<b>${info.name || e.rxn}</b><br><span style="color:#5b5b55">${e.rxn}</span><br>${nm(it.du)} → ${nm(it.dv)}${info.note ? `<br><span style="color:#5b5b55">${info.note}</span>` : ""}${it.stat ? `<br>${it.stat}` : ""}`;
  return html.replace(/"/g, "&quot;");
}
(function installTip() {
  if (document.getElementById("fx-tip")) return;
  const tip = document.createElement("div"); tip.id = "fx-tip";
  tip.style.cssText = "position:fixed;display:none;z-index:60;background:#fffdf9;border:1px solid #b9b3a6;border-radius:4px;padding:7px 10px;font:12px/1.45 Inter,Arial,sans-serif;color:#1f2420;box-shadow:0 2px 8px rgba(0,0,0,.18);pointer-events:none;max-width:300px";
  document.body.appendChild(tip);
  document.addEventListener("mousemove", (ev) => {
    const g = ev.target && ev.target.closest ? ev.target.closest("[data-tip]") : null;
    if (!g) { tip.style.display = "none"; return; }
    tip.innerHTML = g.getAttribute("data-tip"); tip.style.display = "block";
    tip.style.left = Math.max(8, Math.min(ev.clientX + 14, window.innerWidth - 320)) + "px"; tip.style.top = Math.min(ev.clientY + 16, window.innerHeight - 110) + "px";
  });
})();

function networkSvg(items, legend) {
  // items: [{edge, du, dv, color, width, label, mode}] ; legend: {kind, ...}
  const P = NET.nodes, parts = [], defs = [];
  items.forEach((it, i) => {
    const [x1, y1] = P[it.du], [x2, y2] = P[it.dv];
    const rad = NET.tca.includes(it.edge.rxn) ? -0.2 : 0;
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy), mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const arrow = 8 + 2.4 * it.width, aLen = arrow / VB.S, ux = dx / L, uy = dy / L;
    const t0 = nodeMargin(it.du, ux, uy) / L, t1 = Math.max(t0 + 0.05, 1 - (nodeMargin(it.dv, ux, uy) + aLen) / L);
    const C = [mx + rad * dy, my - rad * dx];
    const a = bez([x1, y1], C, [x2, y2], t0), b = bez([x1, y1], C, [x2, y2], t1);
    const d0 = [2 * ((1 - t0) * (C[0] - x1) + t0 * (x2 - C[0])), 2 * ((1 - t0) * (C[1] - y1) + t0 * (y2 - C[1]))];
    const ctrl = [a[0] + ((t1 - t0) / 2) * d0[0], a[1] + ((t1 - t0) / 2) * d0[1]];
    const d = rad === 0 ? `M${sx(a[0])},${sy(a[1])} L${sx(b[0])},${sy(b[1])}` : `M${sx(a[0])},${sy(a[1])} Q${sx(ctrl[0])},${sy(ctrl[1])} ${sx(b[0])},${sy(b[1])}`;
    defs.push(`<marker id="ah${i}" viewBox="0 0 10 10" refX="0" refY="5" markerUnits="userSpaceOnUse" markerWidth="${arrow}" markerHeight="${arrow}" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${it.color}"/></marker>`);
    parts.push(`<g class="fx-arrow" data-tip="${rxnTip(it)}"><path d="${d}" fill="none" stroke="${it.color}" stroke-width="${it.width}" marker-end="url(#ah${i})"/><path d="${d}" fill="none" stroke="transparent" stroke-width="${Math.max(it.width + 10, 16)}" pointer-events="stroke"/></g>`);
    if (it.label) {
      let lx, ly;
      if (it.mode === "offset") {
        const o = COMPARE_OFFSETS[it.edge.rxn] || [0, 0.25]; lx = mx + o[0]; ly = my + o[1];
      } else {
        const nxv = -dy / L, nyv = dx / L;
        let shift = rad === 0 ? 0.16 : rad * 1.3; if (it.edge.rxn === "TPI_c") shift = -0.24;
        lx = mx + nxv * shift; ly = my + nyv * shift;
        if (it.edge.rxn === "GLC_total_input") lx += 0.4;
        if (it.edge.rxn === "PDH_m") { lx += 0.22; ly += 0.22; }
      }
      parts.push(`<text x="${sx(lx)}" y="${sy(ly)}" text-anchor="middle" dominant-baseline="${it.mode === "offset" ? "text-after-edge" : "middle"}" class="fx-lab" data-tip="${rxnTip(it)}">${it.label}</text>`);
    }
  });
  Object.keys(P).forEach((n) => { if (!NET.hidden.includes(n)) parts.push(`<text x="${sx(P[n][0])}" y="${sy(P[n][1])}" text-anchor="middle" dominant-baseline="middle" class="fx-node">${n}</text>`); });
  // legend: arrow widths
  const lx0 = 4.2, ly0 = 10.35;
  parts.push(`<text x="${sx(lx0)}" y="${sy(ly0 + 0.15)}" class="fx-leg">${legend.widthTitle}</text>`);
  NET.width_bins.forEach((b, i) => {
    const yy = sy(ly0 - 0.42 * (i + 1));
    parts.push(`<line x1="${sx(lx0)}" y1="${yy}" x2="${sx(lx0 + 1.1)}" y2="${yy}" stroke="${INK}" stroke-width="${b.width}"/><path d="M${sx(lx0 + 1.1)},${yy - 5} L${sx(lx0 + 1.1) + 9},${yy} L${sx(lx0 + 1.1)},${yy + 5} z" fill="${INK}"/><text x="${sx(lx0 + 1.5)}" y="${yy}" dominant-baseline="middle" class="fx-leg">${b.label}</text>`);
  });
  // legend: color bar
  const cx0 = -1.6, cx1 = 2.6, cy = -2.35, ch = 0.22, stops = legend.stops;
  defs.push(`<linearGradient id="fxgrad" x1="0" x2="1" y1="0" y2="0">${Array.from({ length: 11 }, (_, k) => `<stop offset="${k * 10}%" stop-color="${stopColor(stops, legend.t0 + (legend.t1 - legend.t0) * (k / 10))}"/>`).join("")}</linearGradient>`);
  parts.push(`<rect x="${sx(cx0)}" y="${sy(cy)}" width="${sx(cx1) - sx(cx0)}" height="${ch * VB.S}" fill="url(#fxgrad)" stroke="${INK}" stroke-width="0.6"/>`);
  legend.ticks.forEach((tk) => { const xx = sx(cx0 + (cx1 - cx0) * tk.f); parts.push(`<line x1="${xx}" y1="${sy(cy) + ch * VB.S}" x2="${xx}" y2="${sy(cy) + ch * VB.S + 4}" stroke="${INK}" stroke-width="0.8"/><text x="${xx}" y="${sy(cy) + ch * VB.S + 16}" text-anchor="middle" class="fx-leg">${tk.text}</text>`); });
  parts.push(`<text x="${sx((cx0 + cx1) / 2)}" y="${sy(cy) - 6}" text-anchor="middle" class="fx-leg">${legend.title}</text>`);
  const W = (VB.x1 - VB.x0) * VB.S, H = (VB.y1 - VB.y0) * VB.S;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" style="max-width:980px;background:${PLOT_BG}" font-family="Inter, Arial, sans-serif">
    <style>.fx-node{font-size:14px;font-weight:700;fill:${INK}} .fx-lab{font-size:11px;fill:${INK};paint-order:stroke;stroke:${PLOT_BG};stroke-width:3px;stroke-linejoin:round} .fx-leg{font-size:11px;fill:${INK}} .fx-arrow{cursor:help}</style>
    <defs>${defs.join("")}</defs>${parts.join("")}</svg>`;
}
function svgDownloadButtons(block, svgHolder, name) {
  const bar = document.createElement("div"); bar.style.margin = "10px 0 0";
  bar.innerHTML = `<button class="btn-secondary" id="fx-svg">Download figure (SVG)</button> <button class="btn-secondary" id="fx-png">Download figure (PNG)</button>`;
  block.appendChild(bar);
  $("fx-svg").addEventListener("click", () => saveBlob(new Blob([svgHolder.innerHTML], { type: "image/svg+xml" }), name + ".svg"));
  $("fx-png").addEventListener("click", () => {
    const svg = svgHolder.querySelector("svg"), vb = svg.viewBox.baseVal, scale = 2;
    const img = new Image();
    img.onload = () => { const c = document.createElement("canvas"); c.width = vb.width * scale; c.height = vb.height * scale; const g = c.getContext("2d"); g.fillStyle = PLOT_BG; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); c.toBlob((b) => saveBlob(b, name + ".png")); };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgHolder.innerHTML);
  });
}

// ---------------------------------------------------------------------
// View 1: flux map of one tissue
// ---------------------------------------------------------------------
function fluxStats(t) {
  return NET.edges.map((e) => { const reps = edgeReps(e, t); return { e, reps, m: reps.length ? mean(reps) : null, sd: sdev(reps) }; });
}
function renderFlux() {
  const t = TISSUE_KEYS.indexOf(tissueSelect.value), info = CORE.tissues[t];
  const stats = fluxStats(t);
  const items = [];
  stats.forEach((s) => {
    if (s.m === null) return;
    const swap = s.m < 0, e = s.e, val = Math.abs(s.m);
    const du = swap ? e.v : e.u, dv = swap ? e.u : e.v;
    const skip = (e.rxn === "HEX_c" && dv === "GAP_c") || (e.rxn === "CS_m" && du === "OAC_m");
    items.push({ edge: e, du, dv, width: widthOf(val), color: val > 0.5 ? stopColor(MAGMA, 0.15 + 0.85 * Math.min(val / 100, 1)) : "#d9d9d9",
      label: val > 0.5 && !skip ? `${val.toFixed(0)}±${s.sd.toFixed(1)}` : null, mode: "normal",
      stat: `Net flux ${val.toFixed(1)} ± ${s.sd.toFixed(1)} (mean ± SD across ${s.reps.length} flies)` });
  });
  const legend = { widthTitle: "Net flux magnitude", title: "Net flux (glucose input = 100)", stops: MAGMA, t0: 0.15, t1: 1, ticks: [{ f: 0, text: "0" }, { f: 0.5, text: "50" }, { f: 1, text: "100" }] };
  container.innerHTML = "";
  const block = newBlock();
  block.insertAdjacentHTML("beforeend", `<h3 style="font-size:15px;font-weight:500;margin:0 0 8px">${info.key} — estimated flux map</h3>${info.n_flies < 4 ? `<p class="fx-sub">${info.n_flies < 2 ? "<strong>Only one fly has this tissue, so no SD can be shown.</strong>" : `This tissue is present in ${info.n_flies} of 4 flies.`}</p>` : ""}`);
  const holder = document.createElement("div"); holder.innerHTML = networkSvg(items, legend); block.appendChild(holder);
  svgDownloadButtons(block, holder, `sFMA_flux_map_${info.key}`);
}

// ---------------------------------------------------------------------
// View 2: comparison tissue A vs tissue B (reference)
// ---------------------------------------------------------------------
function compareStats(ti, ri) {
  return NET.edges.map((e) => {
    const vt = edgeReps(e, ti), vr = edgeReps(e, ri);
    if (!vt.length || !vr.length) return { e, ok: false };
    const mt = mean(vt), mr = mean(vr);
    const log2fc = Math.log2((Math.abs(mt) + 0.1) / (Math.abs(mr) + 0.1));
    const pcts = vt.map((v) => (v / (mr + 0.1) - 1) * 100);
    return { e, ok: true, vt, vr, mt, mr, log2fc, pct: mean(pcts), pctSd: vt.length > 1 ? sdev(pcts, COMPARE_SD_DDOF) : null };
  });
}
function renderCompare() {
  const ti = TISSUE_KEYS.indexOf(testSelect.value), ri = TISSUE_KEYS.indexOf(refSelect.value);
  const range = Math.max(0.05, parseFloat(rangeInput.value) || 0.5);
  if (ti === ri) { showMessage("Choose two different tissues."); return; }
  const stats = compareStats(ti, ri), A = CORE.tissues[ti], B = CORE.tissues[ri];
  const items = [];
  stats.forEach((s) => {
    if (!s.ok) return;
    const e = s.e, swap = s.mr < 0, du = swap ? e.v : e.u, dv = swap ? e.u : e.v;
    const isRef = NET.reference_reactions.includes(e.rxn);
    const skip = (e.rxn === "HEX_c" && dv === "GAP_c") || (e.rxn === "CS_m" && du === "OAC_m");
    const sgn = s.pct >= 0 ? "+" : "-";
    items.push({ edge: e, du, dv, width: widthOf(s.mr), color: isRef ? "black" : stopColor(RDBU_R, (s.log2fc + range) / (2 * range)),
      label: !isRef && !skip && Math.abs(s.mr) > 0.5 ? `${sgn}${Math.abs(s.pct).toFixed(0)}±${s.pctSd === null ? "–" : s.pctSd.toFixed(0)}%` : null, mode: "offset",
      stat: `${A.key}: ${s.mt.toFixed(1)}, ${B.key} (reference): ${s.mr.toFixed(1)}<br>log2 fold change ${s.log2fc.toFixed(2)}, difference ${sgn}${Math.abs(s.pct).toFixed(0)}%${isRef ? "<br>Fixed in the model (set to the same value in all tissues)" : ""}` });
  });
  const legend = { widthTitle: `Net flux in ${B.key} (reference)`, title: `log2 fold change (${A.key} / ${B.key})`, stops: RDBU_R, t0: 0, t1: 1,
    ticks: [{ f: 0, text: (-range).toString() }, { f: 0.5, text: "0" }, { f: 1, text: "+" + range }] };
  container.innerHTML = "";
  const block = newBlock();
  block.insertAdjacentHTML("beforeend", `<h3 style="font-size:15px;font-weight:500;margin:0 0 8px">${A.key} vs. ${B.key} (reference)</h3>
    <p class="fx-sub">Labels: mean ± SD across ${A.key} flies of the percentage difference from the ${B.key} mean. Red = higher in ${A.key}, blue = higher in ${B.key}.${(A.n_flies < 3 || B.n_flies < 3) ? " <strong>One of the tissues is present in fewer than 3 flies; interpret with caution.</strong>" : ""}</p>`);
  const holder = document.createElement("div"); holder.innerHTML = networkSvg(items, legend); block.appendChild(holder);
  svgDownloadButtons(block, holder, `sFMA_flux_comparison_${A.key}_vs_${B.key}`);
}

// ---------------------------------------------------------------------
// View 3 and 7: spatial maps (pixel level)
// ---------------------------------------------------------------------
function gridFor(fly, valueOf, textOf) {
  const nx = PIX.xmax - PIX.xmin + 1, ny = PIX.ymax - PIX.ymin + 1;
  const z = Array.from({ length: ny }, () => new Array(nx).fill(null)), tx = Array.from({ length: ny }, () => new Array(nx).fill(""));
  PIX.byFly[fly].forEach((i) => { const r = PIX.y[i] - PIX.ymin, c = PIX.x[i] - PIX.xmin; z[r][c] = valueOf(i); tx[r][c] = textOf(i); });
  return { z, tx };
}
function spatialPlot(div, valueOf, zmin, zmax, colorscale, cbTitle, hoverLabel, name) {
  const xs = Array.from({ length: PIX.xmax - PIX.xmin + 1 }, (_, i) => PIX.xmin + i), ys = Array.from({ length: PIX.ymax - PIX.ymin + 1 }, (_, i) => PIX.ymin + i);
  const traces = [], layout = baseLayout({ height: 640, margin: { t: 10, b: 10, l: 10, r: 20 }, showlegend: false, shapes: [], annotations: [] });
  const doms = [[[0, 0.46], [0.52, 0.97]], [[0.5, 0.96], [0.52, 0.97]], [[0, 0.46], [0.03, 0.48]], [[0.5, 0.96], [0.03, 0.48]]];
  const barUnits = SCALE_BAR_UM / UM_PER_GRID_UNIT;
  PIX.flies.forEach((lab, f) => {
    const g = gridFor(f, valueOf, (i) => PIX.tissues[PIX.tissue[i]]);
    const k = f + 1, sfx = k === 1 ? "" : String(k);
    traces.push({ type: "heatmap", x: xs, y: ys, z: g.z, text: g.tx, xaxis: "x" + sfx, yaxis: "y" + sfx, zmin, zmax, colorscale, hoverongaps: false,
      hovertemplate: `${lab}<br>%{text}<br>${hoverLabel}: %{z:.2f}<extra></extra>`, showscale: f === 0,
      colorbar: f === 0 ? { title: { text: cbTitle, side: "right" }, thickness: 14, len: 0.7, x: 1.0, y: 0.5, tickfont: { size: 11 } } : undefined });
    layout["xaxis" + sfx] = { domain: doms[f][0], visible: false, range: [PIX.xmin - 1, PIX.xmax + 1], constrain: "domain", anchor: "y" + sfx };
    layout["yaxis" + sfx] = { domain: doms[f][1], visible: false, range: [PIX.ymin - 1, PIX.ymax + 1], scaleanchor: "x" + sfx, scaleratio: 1, constrain: "domain", anchor: "x" + sfx };
    if (scaleToggle.checked) {
      const bx0 = PIX.xmin + 1, by = PIX.ymin + 1.5;
      layout.shapes.push({ type: "line", xref: "x" + sfx, yref: "y" + sfx, x0: bx0, x1: bx0 + barUnits, y0: by, y1: by, line: { color: INK, width: 3 } });
      layout.annotations.push({ xref: "x" + sfx, yref: "y" + sfx, x: bx0 + barUnits / 2, y: by + 1.2, text: `${SCALE_BAR_UM} µm`, showarrow: false, font: { size: 10, color: INK }, yanchor: "bottom" });
    }
  });
  Plotly.newPlot(div, traces, layout, PLOT_CFG(name));
}
async function renderSpatial() {
  await loadPixels();
  const m = PIX.maps.find((x) => x.id === rxnSelect.value), mode = modeSelect.value, p = parseFloat(pctSelect.value);
  const abs = m.values.map((v) => Math.abs(v));
  container.innerHTML = ""; const block = newBlock(); const div = document.createElement("div"); block.appendChild(div);
  block.insertAdjacentHTML("afterbegin", `<h3 style="font-size:15px;font-weight:500;margin:0 0 4px">${m.id} — ${mode === "mag" ? "flux magnitude" : "relative flux (z-score)"}</h3>`);
  if (mode === "mag") {
    const pos = abs.filter((v) => v > 0), vmax = pos.length ? percentile(pos, p) : 1;
    spatialPlot(div, (i) => abs[i], 0, vmax, MAGMA_SCALE, "Net flux (a.u.)", "flux", `sFMA_spatial_${m.id}`);
  } else {
    const mu = mean(abs), sd = sdev(abs) || 1, zs = abs.map((v) => (v - mu) / sd), lim = percentile(zs.map(Math.abs), p) || 1;
    spatialPlot(div, (i) => zs[i], -lim, lim, RDBU_R_SCALE, "z-score", "z", `sFMA_spatial_${m.id}_z`);
  }
}
async function renderSsrMap() {
  await loadPixels();
  const p = parseFloat(pctSelect.value), vmax = percentile(PIX.loss.filter((v) => v > 0), p);
  container.innerHTML = ""; const block = newBlock(); const div = document.createElement("div"); block.appendChild(div);
  block.insertAdjacentHTML("afterbegin", `<h3 style="font-size:15px;font-weight:500;margin:0 0 4px">Sum of squared residuals (SSR) per pixel</h3>`);
  spatialPlot(div, (i) => PIX.loss[i], 0, vmax, VIRIDIS_SCALE, "SSR", "SSR", "sFMA_flux_SSR_map");
}

// ---------------------------------------------------------------------
// View 4: tissue x reaction heatmap, View 5: tissue correlation
// ---------------------------------------------------------------------
function renderHeatmap() {
  const H = CORE.heatmap, clip = H.clip || 200;
  container.innerHTML = ""; const block = newBlock(); const div = document.createElement("div"); block.appendChild(div);
  block.insertAdjacentHTML("afterbegin", `<h3 style="font-size:15px;font-weight:500;margin:0 0 4px">Flux difference from the tissue mean (%)</h3>`);
  Plotly.newPlot(div, [{ type: "heatmap", x: H.tissues_short, y: H.fluxes, z: H.pct, zmin: -clip, zmax: clip, zmid: 0, colorscale: RDBU_R_SCALE, xgap: 0, ygap: 0,
    hovertemplate: "%{y}<br>%{x}<br>%{z:.1f} % from the tissue mean<extra></extra>", colorbar: { title: { text: "% difference", side: "right" }, thickness: 12, len: 0.35, y: 0.95, yanchor: "top" } }],
    baseLayout({ height: Math.max(420, 130 + 26 * H.fluxes.length), margin: { t: 20, b: 80, l: 150, r: 20 }, xaxis: { tickangle: -45, tickfont: { size: 12 } }, yaxis: { autorange: "reversed", tickfont: { size: 12 }, dtick: 1 } }), PLOT_CFG("sFMA_flux_heatmap_percent_difference"));
}
function renderCorr() {
  const C = CORE.correlation, n = C.tissues.length;
  const sel = corrSelect.value, selShort = tissueShort(sel);
  container.innerHTML = ""; const block = newBlock(); const div = document.createElement("div"); block.appendChild(div);
  block.insertAdjacentHTML("afterbegin", `<h3 style="font-size:15px;font-weight:500;margin:0 0 4px">Tissue–tissue correlation of flux profiles</h3><p class="fx-sub">Pearson r between z-scored flux profiles (${n} tissues).</p>`);
  Plotly.newPlot(div, [{ type: "heatmap", x: C.tissues_short, y: C.tissues_short, z: C.r, zmin: -1, zmax: 1, colorscale: MAGMA_SCALE, hovertemplate: "%{y} vs %{x}<br>r = %{z:.2f}<extra></extra>",
    colorbar: { title: { text: "Pearson r", side: "right" }, thickness: 12, len: 0.6 } }],
    baseLayout({ height: 640, margin: { t: 20, b: 90, l: 90, r: 20 }, xaxis: { tickangle: -45, tickfont: { size: 11 }, constrain: "domain" }, yaxis: { autorange: "reversed", tickfont: { size: 11 }, scaleanchor: "x", scaleratio: 1, constrain: "domain" } }), PLOT_CFG("sFMA_flux_tissue_correlation"));
}

// ---------------------------------------------------------------------
// View 6: MID comparison; View 8: SSR / residual distributions
// ---------------------------------------------------------------------
function renderMid() {
  if (!FIT.box) { showMessage("The MID comparison is not available (the raw fit files were not included when the data were built)."); return; }
  const g = groupSelect.value, sel = metSelect.value, mets = FIT.mets.filter((m) => m.key === sel);
  container.innerHTML = ""; const block = newBlock(); const div = document.createElement("div"); block.appendChild(div);
  const traces = [], layout = baseLayout({ boxmode: "group", showlegend: true, legend: { orientation: "h", x: 1, xanchor: "right", y: 1.0, yanchor: "bottom" }, margin: { t: 80, b: 50, l: 60, r: 20 }, annotations: [] });
  const ncol = mets.length > 1 ? 3 : 1, nrow = Math.ceil(mets.length / ncol);
  layout.height = mets.length > 1 ? 330 * nrow + 60 : 480;
  mets.forEach((m, i) => {
    const k = i + 1, sfx = k === 1 ? "" : String(k), r = Math.floor(i / ncol), c = i % ncol;
    const dx = 0.06, w = (1 - dx * (ncol - 1)) / ncol, dy = 0.14, h = (1 - dy * (nrow - 1)) / nrow;
    layout["xaxis" + sfx] = { domain: [c * (w + dx), c * (w + dx) + w], anchor: "y" + sfx };
    layout["yaxis" + sfx] = { domain: [1 - r * (h + dy) - h, 1 - r * (h + dy)], anchor: "x" + sfx, range: [-0.05, 1.05], title: c === 0 ? { text: "Fractional labeling" } : undefined, gridcolor: "#eceae4", zeroline: false };
    const b = FIT.box[g][m.key];
    [["exp", "Experimental", "#1f77b4"], ["sim", "Simulated", "#ff7f0e"]].forEach(([key, name, col]) => {
      const S = b[key];
      traces.push({ type: "box", name, legendgroup: name, showlegend: i === 0, x: m.isos, q1: S.map((s) => s[0]), median: S.map((s) => s[1]), q3: S.map((s) => s[2]),
        lowerfence: S.map((s) => s[3]), upperfence: S.map((s) => s[4]), mean: S.map((s) => s[5]), marker: { color: col }, line: { width: 1.2 }, xaxis: "x" + sfx, yaxis: "y" + sfx,
        customdata: S.map((s) => s[6]), hovertemplate: `${m.label} %{x}<br>${name}<br>median %{median:.3f} (IQR %{q1:.3f}–%{q3:.3f})<br>mean %{mean:.3f}, n = %{customdata}<extra></extra>` });
    });
    layout.annotations.push({ xref: "x" + sfx + " domain", yref: "y" + sfx + " domain", x: 0.5, y: 1.0, yshift: 12, text: `<b>${m.label}</b>`, showarrow: false, yanchor: "bottom", font: { size: 14, color: INK } });
  });
  const rs = FIT.resid_stats[g];
  block.insertAdjacentHTML("afterbegin", `<h3 style="font-size:15px;font-weight:500;margin:0 0 4px">Measured vs simulated MIDs — ${g === FIT.groups[0] ? "all flies combined" : g}</h3><p class="fx-sub">${rs.n_pixels.toLocaleString()} pixels. One value per pixel and isotopologue.</p>`);
  Plotly.newPlot(div, traces, layout, PLOT_CFG(`sFMA_flux_MID_${sel}`));
}
const FLY_COLORS = ["#1f77b4", "#d95f02", "#1b9e77", "#7570b3"];
function renderErr() {
  container.innerHTML = ""; const block = newBlock(); const d2 = document.createElement("div"), d1 = document.createElement("div"); block.appendChild(d2); block.appendChild(d1);
  const pooled = FIT.groups[0], flies = FIT.groups.slice(1);
  const lines = (counts, xs, total, g, i) => ({ type: "scatter", mode: "lines", x: xs, y: counts.map((c) => (100 * c) / total), name: g === pooled ? "All flies combined" : g, line: g === pooled ? { color: "rgba(60,60,60,0.9)", width: 1.5 } : { color: FLY_COLORS[i % 4], width: 1.4 },
    fill: g === pooled ? "tozeroy" : undefined, fillcolor: "rgba(120,120,120,0.22)", hovertemplate: `${g === pooled ? "All flies combined" : g}<br>%{x:.3f}<br>%{y:.2f}% of values<extra></extra>` });
  const order = [pooled, ...flies];
  if (FIT.resid_hist) {
    const RH = FIT.resid_hist, w2 = (RH.hi - RH.lo) / RH.n, x2 = Array.from({ length: RH.n }, (_, i) => RH.lo + w2 * (i + 0.5));
    const tr = order.map((g, i) => lines(RH.counts[g], x2, FIT.resid_stats[g].n_values, g, i - 1));
    Plotly.newPlot(d2, tr, baseLayout({ height: 380, margin: { t: 40, b: 55, l: 70, r: 20 }, title: { text: "Residuals (simulated − measured)", font: { size: 14 } }, xaxis: { title: { text: "Residual" }, range: [-0.4, 0.4] }, yaxis: { title: { text: "Values per bin (%)" } }, legend: { orientation: "h", y: -0.25, x: 0.5, xanchor: "center" },
      shapes: [{ type: "line", xref: "x", yref: "paper", x0: 0, x1: 0, y0: 0, y1: 1, line: { color: INK, width: 1.2, dash: "dash" } }] }), PLOT_CFG("sFMA_flux_residual_hist"));
  } else d2.innerHTML = `<p style="padding:14px">The residual distribution is not available (raw fit files not included).</p>`;
  const E = FIT.ssr_edges, mid = E.slice(0, -1).map((v, i) => (v + E[i + 1]) / 2);
  const tr1 = order.map((g, i) => lines(FIT.ssr_counts[g], mid, FIT.ssr_stats[g].n, g, i - 1));
  Plotly.newPlot(d1, tr1, baseLayout({ height: 380, margin: { t: 40, b: 55, l: 70, r: 20 }, title: { text: "SSR per pixel", font: { size: 14 } }, xaxis: { title: { text: "Sum of squared residuals (SSR)" } }, yaxis: { title: { text: "Pixels per bin (%)" } }, legend: { orientation: "h", y: -0.25, x: 0.5, xanchor: "center" } }), PLOT_CFG("sFMA_flux_SSR_hist"));
}

// ---------------------------------------------------------------------
// control flow
// ---------------------------------------------------------------------
function fillSelect(sel, options, value) {
  sel.innerHTML = ""; options.forEach((o) => { const el = document.createElement("option"); el.value = o.value; el.textContent = o.text; sel.appendChild(el); });
  if (value !== undefined && options.some((o) => o.value === value)) sel.value = value;
}
function showControls(view) {
  fluxControls.style.display = view === "flux" ? "" : "none";
  compareControls.style.display = view === "compare" ? "" : "none";
  spatialControls.style.display = view === "spatial" ? "" : "none";
  pctControls.style.display = (view === "spatial" || view === "ssr") ? "" : "none";
  corrControls.style.display = "none";
  midControls.style.display = view === "mid" ? "" : "none";
  groupControls.style.display = view === "mid" ? "" : "none";
  scaleControls.style.display = (view === "spatial" || view === "ssr") ? "" : "none";
}
async function render() {
  if (!CORE) return;
  const view = viewSelect.value, token = ++renderToken;
  showControls(view);
  const excl = (CORE.meta.heatmap_dropped_tissues || []).join(", ");
  const hm = CORE.heatmap || {};
  noteEl.textContent = (VIEW_NOTES[view] || "").replace("{EXCL}", excl).replace("{MINPCT}", hm.min_pct || 5).replace(/\{CLIP\}/g, hm.clip || 200);
  try {
    if (view === "flux") renderFlux();
    else if (view === "compare") renderCompare();
    else if (view === "heatmap") renderHeatmap();
    else if (view === "corr") renderCorr();
    else if (view === "spatial") await renderSpatial();
    else if (view === "ssr") await renderSsrMap();
    else if (view === "mid" || view === "err") {
      try { await loadFit(); } catch (e) { showMessage("Could not load data/flux/flux_fit.json."); return; }
      if (token !== renderToken) return;
      if (groupSelect.options.length !== FIT.groups.length) fillSelect(groupSelect, FIT.groups.map((g, i) => ({ value: g, text: i === 0 ? "All flies combined" : g })), FIT.groups[0]);
      if (view === "mid") {
        if (FIT.mets) { const keep = metSelect.value; fillSelect(metSelect, FIT.mets.map((m) => ({ value: m.key, text: m.label })), keep || (FIT.mets.some((m) => m.key === "G3P") ? "G3P" : FIT.mets[0].key)); }
        renderMid();
      } else renderErr();
    }
  } catch (e) { console.error(e); showMessage("Could not draw this view: " + e.message); }
}

async function init() {
  try {
    const res = await fetch("data/flux/flux_core.json");
    if (!res.ok) throw new Error(res.status);
    CORE = await res.json();
  } catch (e) { showMessage("Could not load data/flux/flux_core.json. Run notebook 05_spatial_flux.ipynb first."); return; }
  buildIndex();
  const opts = CORE.tissues.map((t) => ({ value: t.key, text: t.key }));
  const has = (k) => TISSUE_KEYS.includes(k);
  fillSelect(tissueSelect, opts, has("Fat_body") ? "Fat_body" : TISSUE_KEYS[0]);
  fillSelect(refSelect, opts, has("Fat_body") ? "Fat_body" : TISSUE_KEYS[0]);
  fillSelect(testSelect, opts, has("Muscle") ? "Muscle" : TISSUE_KEYS[1]);
  const heatTissues = CORE.correlation.tissues.map((t) => ({ value: t, text: tissueShort(t) === t ? t : `${t} (${tissueShort(t)})` }));
  fillSelect(corrSelect, heatTissues, has("Muscle") ? "Muscle" : heatTissues[0].value);
  fillSelect(rxnSelect, CORE.maps.filter((m) => !["GLC_total_input", "HEX_c"].includes(m.id)).map((m) => ({ value: m.id, text: m.id })), "PYK_c");
  $("fx-meta-flies").textContent = CORE.flies.length;
  $("fx-meta-pixels").textContent = CORE.meta.n_pixels.toLocaleString();
  $("fx-meta-tissues").textContent = CORE.tissues.length;
  [viewSelect, tissueSelect, refSelect, testSelect, rxnSelect, modeSelect, pctSelect, corrSelect, metSelect, groupSelect, scaleToggle].forEach((c) => c.addEventListener("change", render));
  rangeInput.addEventListener("change", render);
  render();
}
init();