// =====================================================================
// sFMA — Labeling (labeling.html)
// Data written by 03_labeling_all_tracers.ipynb into data/labeling/
// =====================================================================

const PLOT_BG = "#fffdf9";
const INK = "#1f2420";
const MISSING_GRAY = "#E6E6E6";
const PANEL_PADDING_FRAC = 0.15;

let INDEX = null;        // data/labeling/labeling_index.json
let TRACER = null;       // current tracer entry from INDEX.tracers
let STATS = null;        // data/labeling/<tracer>/stats.json
let SUMMARY_ROWS = null; // STATS.summary as objects
const flyCache = {};     // "<tracer>/<fly>" -> fly payload
let renderToken = 0;

const $ = (id) => document.getElementById(id);
const tracerSelect = $("lb-tracer-select");
const viewSelect = $("lb-view-select");
const container = $("lb-container");
const noteEl = $("lb-note");
const spatialControls = $("lb-spatial-controls");
const featureControls = $("lb-feature-controls");
const sortWrap = $("lb-sort-wrap");
const varSelect = $("lb-var-select");
const flySelect = $("lb-fly-select");
const colsSelect = $("lb-cols-select");
const colsWrap = $("lb-cols-wrap");
const flyWrap = $("lb-fly-wrap");
const capSelect = $("lb-cap-select");
const scaleBarToggle = $("lb-scalebar-toggle");
const metSelect = $("lb-met-select");
const isoSelect = $("lb-iso-select");
const sortToggle = $("lb-sort-toggle");
const n3Toggle = $("lb-n3-toggle");
const exclToggle = $("lb-excl-toggle");
const EXCLUDE_TISSUES = ["Unannotated", "Hemolymph_crop"];   // left out of the bar plot / ANOVA by default, as in the manuscript figures
const n3Wrap = $("lb-n3-wrap");
const exclWrap = $("lb-excl-wrap");
const heatmapControls = $("lb-heatmap-controls");
const heatmapSelect = $("lb-heatmap-select");

const VIEW_NOTES = {
  spatial: "Pixel-level 13C labeling maps. Gray pixels are tissue with no valid value for that variable. Color scale starts at 0 and is capped at the chosen percentile of valid pixels (per fly in 'One fly', shared across flies in 'All flies').",
  tissue_map: "Tissue annotation of each fly in the labeling cohort, using the same tissue colors as the rest of the site.",
  //bar: "Pick any metabolite and isotopologue. Tick \"Only tissues with ≥ 3 flies\" to hide tissues measured in fewer than 3 flies (the ANOVA p-value is then recomputed on the tissues shown). Each bar is the mean across flies of the per-fly tissue mean; error bars are SEM across flies; dots are individual flies. The ANOVA p-value (across tissues) is in the title. No pixels, tissues, or flies are filtered.",
  // bar: "Pick any metabolite and isotopologue. Each bar is the mean across flies of the per-fly tissue mean; error bars are SEM across flies; dots are individual flies. The ANOVA p-value (across tissues) is in the title. All tissues are shown by default; select \"Only tissues with ≥ 3 flies\" to focus on the best-replicated tissues, and the ANOVA p-value is then recomputed on the tissues shown.",
  bar: "Pick any metabolite and isotopologue. Each bar is the mean across flies of the per-fly tissue mean; error bars are SEM across flies; dots are individual flies. The ANOVA p-value (across tissues) is in the title. Select \"Only tissues with ≥ 3 flies\" and the ANOVA is recomputed.",
  heatmap: "Mean fractional labeling per tissue (mean of per-fly means). Tissues are clustered (Euclidean, average linkage) on row-scaled values; stars show the one-way ANOVA across tissues for each row. M+0 (unlabeled fraction) is omitted from the per-metabolite heatmaps.",
  table: "Per-fly, per-tissue summary behind the plots, with the ANOVA and significant Tukey comparisons. Download as CSV. Coverage is the fraction of a tissue's pixels with signal; where coverage is low, the mean can be driven by a few pixels or by noise or artifacts, so please interpret those values with caution.",
};

// ---------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------
function percentile(arr, p) {
  const v = [];
  for (let i = 0; i < arr.length; i++) { const a = arr[i]; if (a !== null && Number.isFinite(a)) v.push(a); }
  if (!v.length) return 0;
  v.sort((a, b) => a - b);
  return v[Math.max(0, Math.min(v.length - 1, Math.floor((p / 100) * (v.length - 1))))];
}

function minMax(arr) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < arr.length; i++) { const a = arr[i]; if (a !== null && Number.isFinite(a)) { if (a < lo) lo = a; if (a > hi) hi = a; } }
  return [lo, hi];
}

const VIRIDIS = [
  [0.00, [68, 1, 84]], [0.13, [72, 40, 120]], [0.25, [62, 74, 137]], [0.38, [49, 104, 142]],
  [0.50, [38, 130, 142]], [0.63, [31, 158, 137]], [0.75, [53, 183, 121]], [0.88, [110, 206, 88]], [1.00, [253, 231, 37]],
];
function viridis(t) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 0; i < VIRIDIS.length - 1; i++) {
    const [t0, c0] = VIRIDIS[i], [t1, c1] = VIRIDIS[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return `rgb(${Math.round(c0[0] + f * (c1[0] - c0[0]))},${Math.round(c0[1] + f * (c1[1] - c0[1]))},${Math.round(c0[2] + f * (c1[2] - c0[2]))})`;
    }
  }
  return "rgb(253,231,37)";
}

function hexToRgba(hex, alpha) {
  const h = hex.replace("#", "");
  return `rgba(${parseInt(h.substring(0, 2), 16)},${parseInt(h.substring(2, 4), 16)},${parseInt(h.substring(4, 6), 16)},${alpha})`;
}

function fmtP(p) {
  if (p === null || p === undefined) return "n/a";
  return p < 0.001 ? p.toExponential(2) : p.toFixed(3);
}
function fmtNum(v, d = 3) { return v === null || v === undefined ? "—" : Number(v).toFixed(d); }

function tissueColor(name) {
  const i = INDEX.tissue_order.indexOf(name);
  return i >= 0 ? INDEX.tissue_colors[i] : "#d3d3d3";
}

const titleOf = (key) => { const m = varMeta(key); return m && m.group === "wFL" ? `${m.label} (wFL)` : (m ? m.label : key); };
function varMeta(key) { return TRACER.spatial_vars.find((v) => v.key === key); }
function featureMeta(key) { return TRACER.features.find((f) => f.key === key); }
function currentFeatureKey() { return `${metSelect.value}_${isoSelect.value}`; }
const statsOn = () => !!(STATS && STATS.stats_enabled);
const isWflOnly = () => !!(TRACER && TRACER.kind === "wfl_only");   // 15N tracers: wFL only (no M+n, no heatmap)
const currentIsWfl = () => { try { const m = featureMeta(currentFeatureKey()); return !!m && m.iso === "wFL"; } catch (e) { return false; } };
function wflNote(view) {
  const qc = TRACER.wfl_qc || TRACER.qc || {};
  const px = qc.min_signal_pixels ?? (isWflOnly() ? 3 : 5), cov = Math.round((qc.min_coverage_fraction ?? 0.05) * 100);
  const atom = TRACER.isotope === "15N" ? "nitrogen" : "carbon";
  const def = `Weighted fractional labeling (wFL) = Σ j × FL_j / n, where FL_j is the fractional abundance of isotopologue M+j and n is the number of ${atom} atoms in the metabolite.`;
  const qcText = `Only tissue values with at least ${px} signal pixels and ${cov}% coverage are included (QC).`;
  if (view === "table") return `Per-fly, per-tissue summary behind the plots, with the ANOVA and significant Tukey comparisons. Download as CSV. ${def} ${qcText} Coverage is the fraction of a tissue's pixels with signal; where coverage is low, the mean can be driven by a few pixels or by noise or artifacts, so please interpret those values with caution.`;
  return `${def} Each bar is the mean across flies of the per-fly tissue mean; error bars are SEM across flies; dots are individual flies. The ANOVA p-value (across tissues) is in the title. Select "Only tissues with ≥ 3 flies" and the ANOVA is recomputed. ${qcText}`;
}
const WFL_ONLY_NOTES = {
  bar: "Pick a metabolite. Each bar is the mean across flies of the per-fly tissue mean of weighted fractional labeling (wFL); the wFL denominator is the number of nitrogen atoms in the metabolite. Error bars are SEM across flies; dots are individual flies. The ANOVA p-value (across tissues) is in the title. Select \"Only tissues with ≥ 3 flies\" and the ANOVA is recomputed. Only tissue values with at least 3 signal pixels and 5% coverage are included (QC).",
  table: "Per-fly, per-tissue summary behind the plots, with the ANOVA and significant Tukey comparisons. Download as CSV. Only tissue values with at least 3 signal pixels and 5% coverage are included (QC). Coverage is the fraction of a tissue's pixels with signal; where coverage is low, the mean can be driven by a few pixels or by noise or artifacts, so please interpret those values with caution.",
};


// wFL (weighted fractional labeling) per fly x tissue for a metabolite, from stats.json "wfl" (may be absent in older data)
function wflLookup(met) {
  const W = STATS && STATS.wfl;
  if (!W || !W.columns.includes(met)) return null;
  if (!W._map) { W._map = {}; W.rows.forEach((r) => { W._map[r[0] + "|" + r[1]] = r; }); }
  const ci = W.columns.indexOf(met);
  return (fly, tissue) => { const r = W._map[fly + "|" + tissue]; return r ? r[ci] : null; };
}
const LABEL_OF = (met) => { const m = (TRACER.metabolites || []).find((x) => x.name === met); return m ? m.label : met; };

function addBanner() { /* no banner: tracer info is shown in the left panel */ }
function cbarTitle(key) {
  const m = varMeta(key);
  return m && m.group === "wFL" ? "Weighted fractional labeling" : "Fractional labeling";
}

function showMessage(html) { container.innerHTML = `<p style="padding:20px;color:${INK}">${html}</p>`; }

function downloadCsv(filename, header, rows) {
  const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const text = [header, ...rows].map((r) => r.map(esc).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------
// init
// ---------------------------------------------------------------------
init();

async function init() {
  try {
    const res = await fetch("data/labeling/labeling_index.json");
    if (!res.ok) throw new Error(res.status);
    INDEX = await res.json();
  } catch (e) {
    showMessage("Could not load data/labeling/labeling_index.json. Run 03_labeling_all_tracers.ipynb first.");
    return;
  }
  const tracerGroups = {};   // 13C tracers first, then 15N (INDEX.tracers keeps that order)
  Object.values(INDEX.tracers).forEach((t) => {
    const o = document.createElement("option");
    o.value = t.abbr; o.textContent = t.label;
    (tracerGroups[t.isotope || "13C"] ||= []).push(o);
  });
  const groupTitles = { "13C": "[U-13C] tracers", "15N": "[15N] tracers" };
  Object.keys(tracerGroups).forEach((g) => {
    if (Object.keys(tracerGroups).length === 1) { tracerGroups[g].forEach((o) => tracerSelect.appendChild(o)); return; }
    const og = document.createElement("optgroup"); og.label = groupTitles[g] || g;
    tracerGroups[g].forEach((o) => og.appendChild(o)); tracerSelect.appendChild(og);
  });
  tracerSelect.addEventListener("change", () => loadTracer(tracerSelect.value));
  viewSelect.addEventListener("change", render);
  [varSelect, flySelect, colsSelect, capSelect, scaleBarToggle, isoSelect, sortToggle, n3Toggle, exclToggle, heatmapSelect].forEach((c) => c.addEventListener("change", render));
  metSelect.addEventListener("change", () => { fillIsoSelect(isoSelect.value); render(); });
  document.querySelectorAll('input[name="lb-spatial-mode"]').forEach((r) => r.addEventListener("change", render));
  await loadTracer(tracerSelect.value);
}

async function loadTracer(abbr) {
  TRACER = INDEX.tracers[abbr];
  showMessage("Loading…");
  const res = await fetch(`data/labeling/${abbr}/stats.json`);
  if (!res.ok) { showMessage(`Could not load data/labeling/${abbr}/stats.json (${res.status}).`); return; }
  STATS = await res.json();
  const cols = STATS.summary.columns;
  SUMMARY_ROWS = STATS.summary.rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));

  // spatial variable dropdown, grouped
  varSelect.innerHTML = "";
  const groups = {};
  TRACER.spatial_vars.forEach((v) => { (groups[v.group] ||= []).push(v); });
  const groupTitle = { "M+n": "Targeted isotopologues (M+n)", "wFL": "Weighted fractional labeling (wFL)" };
  ["M+n", "wFL"].filter((g) => groups[g]).forEach((g) => {
    const og = document.createElement("optgroup"); og.label = groupTitle[g] || g;
    groups[g].forEach((v) => { const o = document.createElement("option"); o.value = v.key; o.textContent = v.label; og.appendChild(o); });
    varSelect.appendChild(og);
  });
  if (TRACER.default_feature && TRACER.spatial_vars.some((v) => v.key === TRACER.default_feature)) varSelect.value = TRACER.default_feature;   // 15N: glutamate (Fig. 4B)

  flySelect.innerHTML = "";
  TRACER.flies.forEach((f) => { const o = document.createElement("option"); o.value = f.label; o.textContent = f.label; flySelect.appendChild(o); });

  // metabolite + isotopologue pickers (all isotopologues), default = INDEX.default_feature when available
  metSelect.innerHTML = "";
  TRACER.metabolites.forEach((m) => {
    const o = document.createElement("option");
    o.value = m.name; o.textContent = m.label === m.name ? m.name : `${m.label} (${m.name})`; metSelect.appendChild(o);
  });
  const defKey = TRACER.default_feature || INDEX.default_feature;
  const def = (defKey && TRACER.features.find((f) => f.key === defKey)) || TRACER.features[0];
  metSelect.value = def.metabolite;
  fillIsoSelect(def.iso);

  // wFL-only tracers (15N): no isotopologue picker, no heatmap
  const wflOnly = isWflOnly();
  isoSelect.style.display = wflOnly ? "none" : "";
  if (isoSelect.previousElementSibling) isoSelect.previousElementSibling.style.display = wflOnly ? "none" : "";
  Array.from(viewSelect.options).forEach((o) => { if (o.value === "heatmap") { o.hidden = wflOnly; o.disabled = wflOnly; } });
  if (wflOnly && viewSelect.value === "heatmap") viewSelect.value = "spatial";

  // heatmap row sets
  heatmapSelect.innerHTML = "";
  (STATS.heatmap_options || []).forEach((h0) => {
    const h = { ...h0, label: String(h0.label).replace(/ \(\d+ isotopologues\)/, "").replace(/ — all isotopologues/, "") };
    const o = document.createElement("option"); o.value = h.key; o.textContent = h.label; heatmapSelect.appendChild(o);
  });

  // sidebar meta
  $("lb-meta-flies").textContent = TRACER.n_flies;
  $("lb-meta-pixels").textContent = TRACER.flies.reduce((a, f) => a + f.n_pixels, 0).toLocaleString();
  const ms = $("lb-meta-stats");
  ms.textContent = statsOn() ? "ANOVA + Tukey" : `not computed (n=${TRACER.n_flies})`;
  ms.className = "";

  render();
}

function fillIsoSelect(preferred) {
  const m = TRACER.metabolites.find((x) => x.name === metSelect.value);
  isoSelect.innerHTML = "";
  m.isos.forEach((iso) => { const o = document.createElement("option"); o.value = iso; o.textContent = iso === "wFL" ? "wFL" : iso; isoSelect.appendChild(o); });
  const fallback = m.isos.find((i) => i !== "M+0") || m.isos[0];
  isoSelect.value = (preferred && m.isos.includes(preferred)) ? preferred : fallback;
}

async function getFly(label) {
  const key = `${TRACER.abbr}/${label}`;
  if (flyCache[key]) return flyCache[key];
  const res = await fetch(`data/labeling/${TRACER.abbr}/flies/${encodeURIComponent(label)}.json`);
  if (!res.ok) throw new Error(`fly ${label}: ${res.status}`);
  const fly = await res.json();
  // grid helpers for Plotly heatmaps
  fly._xs = Array.from(new Set(fly.x)).sort((a, b) => a - b);
  fly._ys = Array.from(new Set(fly.y)).sort((a, b) => a - b);
  fly._xi = new Map(fly._xs.map((v, i) => [v, i]));
  fly._yi = new Map(fly._ys.map((v, i) => [v, i]));
  flyCache[key] = fly;
  return fly;
}

function buildGrid(fly, values) {
  const z = Array.from({ length: fly._ys.length }, () => new Array(fly._xs.length).fill(null));
  for (let i = 0; i < fly.x.length; i++) z[fly._yi.get(fly.y[i])][fly._xi.get(fly.x[i])] = values[i];
  return z;
}

// ---------------------------------------------------------------------
// render dispatcher
// ---------------------------------------------------------------------
async function render() {
  if (!TRACER || !STATS) return;
  const view = viewSelect.value;
  const token = ++renderToken;
  noteEl.textContent = (((view === "bar" || view === "table") && currentIsWfl()) ? wflNote(view)
      : ((isWflOnly() && WFL_ONLY_NOTES[view]) || (VIEW_NOTES[view] || "").replace("13C", TRACER.isotope || "13C"))) +
    ((!statsOn() && (view === "bar" || view === "heatmap" || view === "table"))
      ? ` For this tracer (n = ${TRACER.n_flies} flies) no error bars, stars or tests are shown — values are descriptive only.` : "");
  spatialControls.style.display = view === "spatial" ? "" : "none";
  featureControls.style.display = (view === "bar" || view === "table") ? "" : "none";
  heatmapControls.style.display = view === "heatmap" ? "" : "none";
  sortWrap.style.display = view === "bar" ? "" : "none";
  n3Wrap.style.display = (view === "bar" && statsOn()) ? "" : "none";
  exclWrap.style.display = (view === "bar") ? "" : "none";
  const mode = document.querySelector('input[name="lb-spatial-mode"]:checked').value;
  flyWrap.style.display = mode === "single" ? "" : "none";
  colsWrap.style.display = ((view === "spatial" && mode === "all") || view === "tissue_map") ? "" : "none";

  container.innerHTML = "";
  addBanner();
  try {
    if (view === "spatial") await (mode === "single" ? renderSpatialSingle(token) : renderSpatialAll(token));
    else if (view === "tissue_map") await renderTissueMap(token);
    else if (view === "bar") renderBar();
    else if (view === "heatmap") renderHeatmap();
    else if (view === "table") renderTable();
  } catch (e) {
    console.error(e);
    if (token === renderToken) showMessage(`Something went wrong loading this view (${e.message}).`);
  }
}

function newBlock() {
  const b = document.createElement("div");
  b.className = "chart-block";
  container.appendChild(b);
  return b;
}

// ---------------------------------------------------------------------
// Spatial: one fly (Plotly heatmap, gray base + valid pixels on top)
// ---------------------------------------------------------------------
function scaleBarLengthUnits() { return (INDEX.scale_bar_um / INDEX.um_per_unit) * (TRACER.grid_step || 1); }

async function renderSpatialSingle(token) {
  const key = varSelect.value;
  const fly = await getFly(flySelect.value);
  if (token !== renderToken) return;

  const values = fly.values[key];
  const cap = percentile(values, Number(capSelect.value));
  const z = buildGrid(fly, values);
  const zBase = buildGrid(fly, new Array(fly.x.length).fill(0));
  const zTissue = buildGrid(fly, fly.tissue_code.map((c) => (c >= 0 ? INDEX.tissue_order[c] : "")));

  const xs = fly._xs, ys = fly._ys;
  const minX = xs[0], maxX = xs[xs.length - 1], minY = ys[0], maxY = ys[ys.length - 1];
  const padX = (maxX - minX) * PANEL_PADDING_FRAC, padY = (maxY - minY) * PANEL_PADDING_FRAC;

  const base = {
    type: "heatmap", x: xs, y: ys, z: zBase, showscale: false, hoverinfo: "skip", hoverongaps: false,
    colorscale: [[0, MISSING_GRAY], [1, MISSING_GRAY]], zmin: 0, zmax: 1,
  };
  const main = {
    type: "heatmap", x: xs, y: ys, z, text: zTissue, hoverongaps: false,
    colorscale: "Viridis", zmin: 0, zmax: cap > 0 ? cap : 1,
    hovertemplate: "x: %{x}<br>y: %{y}<br>value: %{z:.3f}<br>tissue: %{text}<extra></extra>",
    colorbar: { title: { text: cbarTitle(key), side: "right" }, thickness: 13 },
  };

  const shapes = [], annotations = [];
  if (scaleBarToggle.checked) {
    const len = scaleBarLengthUnits();
    const x0 = minX + (maxX - minX) * 0.05, x1 = x0 + len, yPos = maxY + padY * 0.62;
    shapes.push({ type: "line", x0, x1, y0: yPos, y1: yPos, line: { color: INK, width: 3 } });
    annotations.push({ x: (x0 + x1) / 2, y: yPos, text: `${INDEX.scale_bar_um} µm`, showarrow: false, yshift: -12, font: { size: 11, color: INK } });
  }

  const block = newBlock();
  const div = document.createElement("div");
  div.style.height = "560px";
  block.appendChild(div);
  const layout = {
    title: { text: `${TRACER.label} → ${titleOf(key)} · ${fly.label}`, font: { size: 16, color: INK } },
    xaxis: { anchor: "y", scaleanchor: "y", constrain: "domain", visible: false, range: [minX - padX, maxX + padX] },
    yaxis: { anchor: "x", visible: false, range: [maxY + padY, minY - padY] },
    paper_bgcolor: PLOT_BG, plot_bgcolor: PLOT_BG, font: { color: INK },
    margin: { l: 20, r: 90, t: 60, b: 20 }, shapes, annotations, showlegend: false,
  };
  Plotly.newPlot(div, [base, main], layout, { responsive: true, displaylogo: false });
}

// ---------------------------------------------------------------------
// Spatial: all flies (canvas gallery, shared color cap)
// ---------------------------------------------------------------------
function flyTransform(fly, canvas) {
  const [minX, maxX] = minMax(fly.x), [minY, maxY] = minMax(fly.y);
  const rangeX = (maxX - minX) || 1, rangeY = (maxY - minY) || 1;
  const pad = 10;
  const scale = Math.min((canvas.width - pad * 2) / rangeX, (canvas.height - pad * 2) / rangeY);
  return { minX, minY, scale, offX: (canvas.width - rangeX * scale) / 2, offY: (canvas.height - rangeY * scale) / 2, cell: Math.max(1, scale) };
}

function drawScaleBarCanvas(ctx, canvas, scale) {
  const len = scaleBarLengthUnits() * scale;
  const x0 = 12, y0 = canvas.height - 14;
  ctx.globalAlpha = 1; ctx.strokeStyle = INK; ctx.fillStyle = INK; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + len, y0); ctx.stroke();
  ctx.font = "11px Inter, sans-serif"; ctx.textAlign = "left";
  ctx.fillText(`${INDEX.scale_bar_um} µm`, x0, y0 - 6);
}

function makeFlyCanvasItem(grid, label) {
  const wrap = document.createElement("div");
  wrap.className = "gallery-item";
  const canvas = document.createElement("canvas");
  canvas.width = 460; canvas.height = 320;
  wrap.appendChild(canvas);
  const lab = document.createElement("div");
  lab.className = "gallery-label"; lab.textContent = label;
  wrap.appendChild(lab);
  grid.appendChild(wrap);
  return canvas;
}

async function renderSpatialAll(token) {
  const key = varSelect.value;
  const flies = await Promise.all(TRACER.flies.map((f) => getFly(f.label)));
  if (token !== renderToken) return;

  const all = [];
  flies.forEach((f) => f.values[key].forEach((v) => { if (v !== null) all.push(v); }));
  const cap = percentile(all, Number(capSelect.value)) || 1;

  const block = newBlock();
  const title = document.createElement("p");
  title.style.cssText = "font-size:13px;color:var(--ink-dim);margin:0 0 10px";
  title.textContent = `${TRACER.label} → ${titleOf(key)}`;
  block.appendChild(title);

  const grid = document.createElement("div");
  grid.className = "label-grid";
  grid.style.gridTemplateColumns = `repeat(${colsSelect.value}, 1fr)`;
  block.appendChild(grid);

  flies.forEach((fly) => {
    const canvas = makeFlyCanvasItem(grid, fly.label);
    drawSpatialPanel(canvas.getContext("2d"), canvas, fly, key, cap, scaleBarToggle.checked);
    // click a panel to open that fly in the zoomable single-fly view
    canvas.style.cursor = "pointer"; canvas.title = "Click to open this fly (zoomable)";
    canvas.addEventListener("click", () => {
      document.querySelector('input[name="lb-spatial-mode"][value="single"]').checked = true;
      flySelect.value = fly.label; render();
    });
  });

  // gradient colorbar
  const stops = Array.from({ length: 9 }, (_, i) => viridis(i / 8)).join(",");
  const bar = document.createElement("div");
  bar.className = "lb-cbar";
  bar.innerHTML = `<span class="lb-cbar-title">${cbarTitle(key)}</span>
    <div class="lb-cbar-row"><span>0</span><div class="lb-cbar-grad" style="background:linear-gradient(to right,${stops})"></div><span>${cap.toFixed(2)}${Number(capSelect.value) < 100 ? "+" : ""}</span></div>`;
  block.appendChild(bar);

  const dl = document.createElement("button");
  dl.className = "btn-secondary"; dl.style.marginTop = "14px"; dl.textContent = "Download image (PNG)";
  dl.addEventListener("click", () => downloadAllFliesPng(flies, key, cap));
  block.appendChild(dl);
}

// One spatial panel, drawn in "logical" 460x320 units (so it can also be re-drawn 2x for the PNG download)
function drawSpatialPanel(ctx, logical, fly, key, cap, withScaleBar) {
  const T = flyTransform(fly, logical);
  const vals = fly.values[key];
  for (let i = 0; i < fly.x.length; i++) {
    ctx.fillStyle = vals[i] === null ? MISSING_GRAY : viridis(vals[i] / cap);
    ctx.fillRect(T.offX + (fly.x[i] - T.minX) * T.scale, T.offY + (fly.y[i] - T.minY) * T.scale, T.cell, T.cell);
  }
  if (withScaleBar) drawScaleBarCanvas(ctx, logical, T.scale);
}

// All flies in one PNG: title, panels (same columns as on screen), gradient colorbar
function downloadAllFliesPng(flies, key, cap) {
  const cols = Number(colsSelect.value), S = 2, W = 460, H = 320, gap = 14, top = 46, foot = 74;
  const rows = Math.ceil(flies.length / cols);
  const cw = cols * W + (cols + 1) * gap, chh = top + rows * (H + gap) + foot;
  const out = document.createElement("canvas");
  out.width = cw * S; out.height = chh * S;
  const ctx = out.getContext("2d"); ctx.scale(S, S);
  ctx.fillStyle = "#fffdf9"; ctx.fillRect(0, 0, cw, chh);
  ctx.fillStyle = INK; ctx.font = "600 16px Inter, sans-serif"; ctx.textAlign = "left";
  ctx.fillText(`${TRACER.label} → ${titleOf(key)}`, gap, 28);
  flies.forEach((fly, i) => {
    const x = gap + (i % cols) * (W + gap), y = top + Math.floor(i / cols) * (H + gap);
    ctx.save(); ctx.translate(x, y); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    drawSpatialPanel(ctx, { width: W, height: H }, fly, key, cap, scaleBarToggle.checked);
    ctx.restore();
    ctx.strokeStyle = "#ddd4c2"; ctx.lineWidth = 1; ctx.strokeRect(x, y, W, H);
    ctx.fillStyle = INK; ctx.font = "11px Inter, sans-serif"; ctx.fillText(fly.label, x + 6, y + 14);
  });
  const by = top + rows * (H + gap) + 18, bw = Math.min(360, cw - 2 * gap - 80), bx = gap + 22;
  const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
  for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, viridis(i / 8));
  ctx.fillStyle = INK; ctx.font = "12px Inter, sans-serif"; ctx.fillText(cbarTitle(key), gap, by - 6);
  ctx.fillText("0", gap, by + 12);
  ctx.fillStyle = g; ctx.fillRect(bx, by, bw, 14);
  ctx.fillStyle = INK; ctx.fillText(cap.toFixed(2) + (Number(capSelect.value) < 100 ? "+" : ""), bx + bw + 8, by + 12);
  out.toBlob((blob) => {
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `sFMA_${TRACER.abbr}_${key.replace(/[^A-Za-z0-9_.+-]/g, "_")}_all_flies.png`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, "image/png");
}

// ---------------------------------------------------------------------
// Tissue map (all flies)
// ---------------------------------------------------------------------
async function renderTissueMap(token) {
  const flies = await Promise.all(TRACER.flies.map((f) => getFly(f.label)));
  if (token !== renderToken) return;
  const block = newBlock();
  const title = document.createElement("p");
  title.style.cssText = "font-size:13px;color:var(--ink-dim);margin:0 0 10px";
  title.textContent = `Tissue annotation — ${TRACER.label} flies`;
  block.appendChild(title);
  const grid = document.createElement("div");
  grid.className = "label-grid";
  grid.style.gridTemplateColumns = `repeat(${colsSelect.value}, 1fr)`;
  block.appendChild(grid);

  const present = new Set();
  flies.forEach((fly) => {
    const canvas = makeFlyCanvasItem(grid, fly.label);
    const ctx = canvas.getContext("2d");
    const T = flyTransform(fly, canvas);
    for (let i = 0; i < fly.x.length; i++) {
      const c = fly.tissue_code[i];
      if (c >= 0) present.add(c);
      ctx.fillStyle = c >= 0 ? INDEX.tissue_colors[c] : MISSING_GRAY;
      ctx.fillRect(T.offX + (fly.x[i] - T.minX) * T.scale, T.offY + (fly.y[i] - T.minY) * T.scale, T.cell, T.cell);
    }
    if (scaleBarToggle.checked) drawScaleBarCanvas(ctx, canvas, T.scale);
  });

  const legend = document.createElement("div");
  legend.className = "lb-legend";
  INDEX.tissue_order.forEach((t, i) => {
    if (!present.has(i)) return;
    const chip = document.createElement("span");
    chip.className = "lb-chip";
    chip.innerHTML = `<i style="background:${INDEX.tissue_colors[i]}"></i>${t}`;
    legend.appendChild(chip);
  });
  block.appendChild(legend);
}

// ---------------------------------------------------------------------
// Bar plot: mean ± SEM across flies, fly dots, ANOVA p, sort option
// ---------------------------------------------------------------------

// ---- one-way ANOVA p-value (for the "only tissues with >= 3 flies" view) ----
function lnGamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015; for (let j = 0; j < 6; j++) ser += c[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}
function betacf(a, b, x) {
  const MAXIT = 300, EPS = 3e-14, FPMIN = 1e-300;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d;
    const del = d * c; h *= del; if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function ibeta(x, a, b) {   // regularized incomplete beta I_x(a, b)
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
function anovaP(groups) {   // groups: array of arrays of numbers; groups with <= 1 value are ignored (as in the pipeline)
  const g = groups.filter((v) => v.length > 1);
  const k = g.length, N = g.reduce((a, v) => a + v.length, 0);
  if (k < 2 || N - k < 1) return null;
  const grand = g.reduce((a, v) => a + v.reduce((p, q) => p + q, 0), 0) / N;
  let ssb = 0, ssw = 0;
  g.forEach((v) => { const m = v.reduce((p, q) => p + q, 0) / v.length; ssb += v.length * (m - grand) ** 2; v.forEach((q) => { ssw += (q - m) ** 2; }); });
  if (ssw === 0) return null;
  const d1 = k - 1, d2 = N - k, F = (ssb / d1) / (ssw / d2);
  return ibeta(d2 / (d2 + d1 * F), d2 / 2, d1 / 2);
}

function renderBar() {
  const key = currentFeatureKey();
  const meta = featureMeta(key);
  const per = STATS.bar[key];
  if (!per) { showMessage("No data for this isotopologue."); return; }

  const minN = (n3Toggle.checked && statsOn()) ? (STATS.min_flies_for_stats || 3) : 0;   // optional: only tissues measured in >= 3 flies
  const excl = exclToggle.checked;
  let tissues = Object.keys(per).filter((t) => per[t].n >= minN && !(excl && EXCLUDE_TISSUES.includes(t))).sort(); // alphabetical (matches the script_07 bar function)
  if (!tissues.length) { showMessage(`No tissue has at least ${minN} flies for this isotopologue.`); return; }
  if (sortToggle.checked) tissues.sort((a, b) => per[b].mean - per[a].mean);

  const idx = tissues.map((_, i) => i);
  const bars = {
    type: "bar", x: idx, y: tissues.map((t) => per[t].mean),
    width: 0.7, name: "mean ± SEM",
    marker: { color: tissues.map((t) => hexToRgba(tissueColor(t), 0.55)), line: { color: tissues.map(tissueColor), width: 1.2 } },
    error_y: { type: "data", array: tissues.map((t) => per[t].sem || 0), visible: statsOn(), color: "#444", thickness: 1.2, width: 3 },
    text: tissues, textposition: "none", hovertemplate: "%{text}<br>mean %{y:.3f}<extra></extra>", showlegend: false,
  };

  const px = [], py = [], ptext = [];
  tissues.forEach((t, i) => per[t].points.forEach((p) => {
    const k = Math.max(0, TRACER.flies.findIndex((f) => f.label === p.fly)) + 1;
    px.push(i + (k - (TRACER.flies.length + 1) / 2) * 0.12);
    py.push(p.v); ptext.push(`${p.fly}<br>${t}`);
  }));
  const dots = {
    type: "scatter", mode: "markers", x: px, y: py, text: ptext,
    marker: { size: 6, color: "#2a2a2a", line: { color: "#fffdf9", width: 0.8 } },
    hovertemplate: "%{text}<br>%{y:.3f}<extra></extra>", showlegend: false,
  };

  const an = STATS.anova[key];
  let anovaText;
  if (!statsOn()) anovaText = ` — n = ${TRACER.n_flies} flies, descriptive only`;
  else if (minN > 0 || excl) {   // recompute the one-way ANOVA on the tissues that are shown (same rule as the pipeline: groups with > 1 value)
    const p = anovaP(tissues.map((t) => per[t].points.map((q) => q.v).filter((v) => v !== null)));
    anovaText = p === null ? "" : ` — ANOVA p = ${fmtP(p)}`;
  } else anovaText = (an && an.p !== null ? ` — ANOVA p = ${fmtP(an.p)}` : "");
  const block = newBlock();
  const div = document.createElement("div");
  block.appendChild(div);
  Plotly.newPlot(div, [bars, dots], {
    title: { text: `${TRACER.label} → ${meta.label}${anovaText}`, font: { size: 14, color: INK } },
    xaxis: { tickmode: "array", tickvals: idx, ticktext: tissues, tickangle: -45, automargin: true, range: [-0.6, tissues.length - 0.4] },
    yaxis: { title: { text: meta.iso === "wFL" ? "Weighted fractional labeling" : "Fractional labeling" }, rangemode: "tozero" },
    paper_bgcolor: PLOT_BG, plot_bgcolor: PLOT_BG, font: { color: INK },
    height: 500, margin: { t: 60, b: 130, l: 70, r: 20 }, bargap: 0.2,
  }, { responsive: true, displaylogo: false, toImageButtonOptions: { format: "png", scale: 2, filename: `sFMA_${TRACER.abbr}_${key.replace(/[^A-Za-z0-9_.+-]/g, "_")}_bar` } });

}

// ---------------------------------------------------------------------
// Heatmap: clustered tissues (columns), isotopologue rows, ANOVA stars
// ---------------------------------------------------------------------
function renderHeatmap() {
  const H = STATS.heatmaps[heatmapSelect.value];
  if (!H) { showMessage("No heatmap available for this selection."); return; }
  const n = H.tissues.length;
  const flat = H.z.flat().filter((v) => v !== null);
  const zmin = Math.min(...flat), zmax = Math.max(...flat);
  const xIdx = H.tissues.map((_, i) => i);
  const hoverText = H.z.map(() => H.tissues);

  const zBase = H.z.map((r) => r.map(() => 0));
  const baseTrace = { type: "heatmap", x: xIdx, y: H.rows, z: zBase, xaxis: "x", yaxis: "y", showscale: false, hoverinfo: "skip",
                      colorscale: [[0, "#f0f0f0"], [1, "#f0f0f0"]], zmin: 0, zmax: 1 };
  const heat = {
    type: "heatmap", x: xIdx, y: H.rows, z: H.z, text: hoverText, xaxis: "x", yaxis: "y",
    colorscale: "Viridis", zmin, zmax, hoverongaps: false, xgap: 1, ygap: 1,
    hovertemplate: "%{y}<br>%{text}<br>mean labeling %{z:.3f}<extra></extra>",
    colorbar: { title: { text: `Mean Fractional Labeling (n=${H.n_flies})`, side: "right" }, thickness: 13, x: 1.07, len: 0.78, y: 0, yanchor: "bottom" },
  };

  // dendrogram segments (x: 5,15,25… -> 0,1,2…)
  const dx = [], dy = []; let dmax = 0;
  H.dendrogram.icoord.forEach((ic, i) => {
    const dc = H.dendrogram.dcoord[i];
    ic.forEach((v, j) => { dx.push((v - 5) / 10); dy.push(dc[j]); dmax = Math.max(dmax, dc[j]); });
    dx.push(null); dy.push(null);
  });
  const dendro = { type: "scatter", mode: "lines", x: dx, y: dy, xaxis: "x2", yaxis: "y2", line: { color: "#444", width: 1 }, hoverinfo: "skip", showlegend: false };

  const annotations = (statsOn() ? H.stars : []).map((s, i) => ({ x: n - 0.5, y: H.rows[i], xref: "x", yref: "y", text: s, showarrow: false, xanchor: "left", xshift: 6, font: { size: 11, color: INK } }));

  const height = Math.max(380, 200 + H.rows.length * 30);
  const block = newBlock();
  const div = document.createElement("div");
  block.appendChild(div);
  Plotly.newPlot(div, [baseTrace, heat, dendro], {
    title: { text: `${TRACER.label} → ${heatmapSelect.options[heatmapSelect.selectedIndex].text}`, font: { size: 14, color: INK } },
    xaxis: { domain: [0, 1], range: [-0.5, n - 0.5], tickmode: "array", tickvals: xIdx, ticktext: H.tissues, tickangle: -45, automargin: true, anchor: "y" },
    yaxis: { domain: [0, 0.78], type: "category", autorange: "reversed", automargin: true, anchor: "x" },
    xaxis2: { domain: [0, 1], matches: "x", visible: false, anchor: "y2" },
    yaxis2: { domain: [0.8, 1], range: [0, dmax * 1.05], visible: false, anchor: "x2" },
    annotations,
    paper_bgcolor: PLOT_BG, plot_bgcolor: PLOT_BG, font: { color: INK },
    height, margin: { t: 60, b: 130, l: 90, r: 150 },
  }, { responsive: true, displaylogo: false });

  const note = document.createElement("p");
  note.style.cssText = "font-size:12px;color:var(--ink-dim);margin:10px 4px 0";
  note.textContent = statsOn()
    ? "Stars: * p ≤ 0.05, ** p ≤ 0.01, *** p ≤ 0.001, **** p ≤ 0.0001, ns = not significant (one-way ANOVA across tissues)."
    : `No significance stars: only ${TRACER.n_flies} flies for this tracer, so statistical tests are not computed.`;
  block.appendChild(note);
}

// ---------------------------------------------------------------------
// Results table (+ CSV download)
// ---------------------------------------------------------------------
function renderTable() {
  const key = currentFeatureKey();
  const meta = featureMeta(key);
  const rows = SUMMARY_ROWS.filter((r) => r.feature === key)
    .sort((a, b) => a.cluster.localeCompare(b.cluster) || a.fly_label.localeCompare(b.fly_label));
  const an = STATS.anova[key];

  const block = newBlock();
  const head = document.createElement("div");
  head.className = "lb-table-head";
  head.innerHTML = `<div><h3>${TRACER.label} → ${meta.label}</h3>
    <p>${!statsOn() ? `n = ${TRACER.n_flies} flies — statistical tests not computed (descriptive data only)`
        : (an && an.F !== null ? `One-way ANOVA across tissues: F = ${an.F.toFixed(2)}, p = ${fmtP(an.p)} (${an.stars})` : "ANOVA not available")}</p></div>
    <div><button class="btn-secondary" id="lb-dl-feature">Download this table (CSV)</button>
    <button class="btn-secondary" id="lb-dl-all">Download all isotopologues (CSV)</button></div>`;
  block.appendChild(head);

  const table = document.createElement("table");
  table.className = "lb-table";
  const wf = meta.iso === "wFL" ? null : wflLookup(meta.metabolite);
  table.innerHTML = `<thead><tr><th>Fly</th><th>Tissue</th><th>Pixels</th><th>Signal px</th><th>Coverage</th><th>Mean</th><th>Median</th><th>SEM</th>${wf ? `<th>wFL (${LABEL_OF(meta.metabolite)})</th>` : ""}</tr></thead>`;
  const tb = document.createElement("tbody");
  rows.forEach((r) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${r.fly_label}</td><td>${r.cluster}</td><td>${r.n_total_pixels}</td><td>${r.n_signal_pixels}</td><td>${r.coverage_fraction === null ? "—" : (r.coverage_fraction * 100).toFixed(0) + "%"}</td><td>${fmtNum(r.mean_FL)}</td><td>${fmtNum(r.median_FL)}</td><td>${fmtNum(r.sem_FL)}</td>${wf ? `<td>${fmtNum(wf(r.fly_label, r.cluster))}</td>` : ""}`;
    tb.appendChild(tr);
  });
  table.appendChild(tb);
  const scroll = document.createElement("div");
  scroll.className = "lb-table-scroll"; scroll.appendChild(table);
  block.appendChild(scroll);

  // significant Tukey pairs
  const tc = STATS.tukey.columns;
  const tk = statsOn() ? STATS.tukey.rows.map((r) => Object.fromEntries(tc.map((c, i) => [c, r[i]]))).filter((r) => r.feature === key && r.significant)
    .sort((a, b) => a.p_adj - b.p_adj) : [];
  if (statsOn()) {
    const tHead = document.createElement("h3");
    tHead.className = "lb-sub"; tHead.textContent = `Significant Tukey HSD comparisons (p-adj < 0.05): ${tk.length}`;
    block.appendChild(tHead);
  }
  if (tk.length) {
    const t2 = document.createElement("table");
    t2.className = "lb-table";
    t2.innerHTML = `<thead><tr><th>Tissue 1</th><th>Tissue 2</th><th>Mean diff</th><th>p-adj</th></tr></thead>`;
    const b2 = document.createElement("tbody");
    tk.forEach((r) => { const tr = document.createElement("tr"); tr.innerHTML = `<td>${r.cluster_1}</td><td>${r.cluster_2}</td><td>${fmtNum(r.mean_diff)}</td><td>${fmtP(r.p_adj)}</td>`; b2.appendChild(tr); });
    t2.appendChild(b2);
    const s2 = document.createElement("div"); s2.className = "lb-table-scroll"; s2.appendChild(t2);
    block.appendChild(s2);
  }

  const header = ["fly", "tissue", "feature", "n_pixels", "n_total_pixels", "n_signal_pixels", "coverage_fraction", "mean_FL", "median_FL", "std_FL", "sem_FL", "wFL_of_metabolite"];
  const toRow = (r) => { const w = wflLookup(r.feature.split("_M+")[0]); return [r.fly_label, r.cluster, r.feature, r.n_pixels, r.n_total_pixels, r.n_signal_pixels, r.coverage_fraction, r.mean_FL, r.median_FL, r.std_FL, r.sem_FL, w ? w(r.fly_label, r.cluster) : null]; };
  $("lb-dl-feature").addEventListener("click", () => downloadCsv(`sFMA_${TRACER.abbr}_${key}_fly_level.csv`, header, rows.map(toRow)));
  $("lb-dl-all").addEventListener("click", () => downloadCsv(`sFMA_${TRACER.abbr}_all_fly_level.csv`, header, SUMMARY_ROWS.map(toRow)));
}