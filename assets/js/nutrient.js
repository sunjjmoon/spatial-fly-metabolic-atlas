// =====================================================================
// sFMA — Nutrient Contribution (nutrient.html)
// Data written by 04_nutrient_contribution.ipynb into data/nutrient/nutrient.json
// =====================================================================

const PLOT_BG = "#fffdf9";
const INK = "#1f2420";
const $ = (id) => document.getElementById(id);

let D = null;            // nutrient.json
let CELLS = {};          // "tracer|met|tissue" -> {mean, sem, sd, n, cov, ...}
let FLIES = {};          // "tracer|met|tissue" -> [{fly, v, cov}]
let renderToken = 0;

const viewSelect = $("nc-view-select"), metSelect = $("nc-met-select");
const container = $("nc-container"), noteEl = $("nc-note");
const dotControls = $("nc-dot-controls"), barControls = $("nc-bar-controls"), scatterControls = $("nc-scatter-controls"), n3Controls = $("nc-n3-controls");
const colorMode = $("nc-color-mode"), clipInput = $("nc-clip"), clipLabel = $("nc-clip-label");
const starsToggle = $("nc-stars-toggle"), barOptions = $("nc-bar-options");
const STAR_MIN_FLIES = 3, STAR_MIN_COV = 0.15;   // stars need median flies per tissue >= 3 and median coverage >= 0.15
const tracerSelect = $("nc-tracer-select"), sortToggle = $("nc-sort-toggle");
const xSelect = $("nc-x-select"), ySelect = $("nc-y-select"), n3Toggle = $("nc-n3-toggle");
const metGroup = $("nc-met-group"), dcaControls = $("nc-dca-controls"), netControls = $("nc-net-controls");
const dcaMetSelect = $("nc-dca-met"), dcaErrToggle = $("nc-dca-err"), netThr = $("nc-net-thr");
let DCA = null;          // dca.json (loaded when a direct-contribution view is first opened)
let N15 = null;          // n15_hemolymph.json (loaded when the circulating-nitrogen view is first opened)

const VIEW_NOTES = {
  n15: "Circulating nitrogen after feeding each [15N] amino acid (rows, source). Each cell is the weighted fractional labeling (wFL) of a circulating nutrient in hemolymph (columns, target), divided by the wFL of the supplied nutrient in the same experiment.",
  dot: "Each dot is one tissue for one [U-13C] nutrient tracer, for the metabolite chosen on the left. Color = labeling relative to that tracer's median across tissues, or weighted fractional labeling (wFL); dot area = mean coverage (fraction of the tissue's pixels with signal). Stars show the one-way ANOVA across tissues and appear only when the data pass the threshold (median flies per tissue ≥ 3 and median coverage ≥ 0.15). Colors above the range are saturated at the limit.",
  bar: "Weighted fractional labeling (wFL) of one metabolite across tissues for one tracer. Bars are the mean across flies of the per-fly tissue mean; error bars are SEM; dots are individual flies. The ANOVA p-value (across tissues) is in the title.",
  scatter: "Each dot is a tissue; the axes are the tissue-mean wFL of two tracers for the chosen metabolite. High correlation means the two nutrients label the metabolite in a similar tissue pattern. The solid line is the linear fit (R² = squared Pearson correlation); the dotted line is y = x. p-values are not corrected for multiple testing.",
  dca: "Estimated direct fractional contribution of each circulating nutrient to the chosen tissue metabolite, accounting for interconversion among circulating nutrients (direct contribution analysis). Only the nutrient tracers that passed QC for this analysis (Glc, Gln, Pro, Ala, Lac, Val) are included, using hemolymph-normalized labeling. Bars are the mean of 5,000 Monte Carlo iterations; error bars are the SD and reflect measurement uncertainty only. Other = 1 − the sum of the modelled contributions.",
  network: "Direct contribution of each circulating nutrient (source) to every other circulating nutrient (target) in hemolymph, estimated from the labeling of circulating nutrients after feeding each tracer. Arrows point from source to target and their width is the mean fractional contribution; only contributions at or above the threshold are drawn. Because the underlying reactions are reversible, these estimates describe carbon exchange among pools and do not by themselves establish net transfer.",
  table: "Tissue-level values behind the plots (mean across flies of the per-fly tissue mean). Download as CSV. Where coverage is low, the mean can be driven by a few pixels or by noise, so interpret those values with caution.",
};

// ---------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------
const fmtP = (p) => (p === null || p === undefined ? "n/a" : p === 0 ? "< 1e-300" : p < 0.001 ? p.toExponential(2) : p.toFixed(3));
const fmtNum = (v, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : Number(v).toFixed(d));
const median = (a) => { const v = a.filter((x) => x !== null && Number.isFinite(x)).sort((p, q) => p - q); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const mean = (a) => a.reduce((p, q) => p + q, 0) / a.length;
const tracerLabel = (k) => (D.tracers.find((t) => t.key === k) || {}).label || k;
const trFull = (k) => `[U-<sup>13</sup>C]${tracerLabel(k)}`;   // for Plotly titles / HTML
const metLabel = (k) => (D.metabolites.find((m) => m.key === k) || {}).label || k;
const tissueMeta = (k) => D.tissues.find((t) => t.key === k) || { key: k, short: k, color: "#d3d3d3" };
function hexToRgba(hex, alpha) { const h = hex.replace("#", ""); return `rgba(${parseInt(h.substring(0, 2), 16)},${parseInt(h.substring(2, 4), 16)},${parseInt(h.substring(4, 6), 16)},${alpha})`; }
function showMessage(html) { container.innerHTML = `<p style="padding:20px;color:${INK}">${html}</p>`; }
function newBlock() { const b = document.createElement("div"); b.className = "chart-block"; container.appendChild(b); return b; }
function starsOf(p) { return p === null || p === undefined ? "" : p <= 0.0001 ? "****" : p <= 0.001 ? "***" : p <= 0.01 ? "**" : p <= 0.05 ? "*" : ""; }

function downloadCsv(filename, header, rows) {
  const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const text = [header, ...rows].map((r) => r.map(esc).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// one-way ANOVA p (groups with <= 1 value ignored, as in the pipeline) and correlation p-values: regularized incomplete beta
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
function ibeta(x, a, b) {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
function anovaP(groups) {
  const g = groups.filter((v) => v.length > 1);
  const k = g.length, N = g.reduce((a, v) => a + v.length, 0);
  if (k < 2 || N - k < 1) return null;
  const grand = g.reduce((a, v) => a + v.reduce((p, q) => p + q, 0), 0) / N;
  let ssb = 0, ssw = 0;
  g.forEach((v) => { const m = mean(v); ssb += v.length * (m - grand) ** 2; v.forEach((q) => { ssw += (q - m) ** 2; }); });
  if (ssw === 0) return null;
  const d1 = k - 1, d2 = N - k, F = (ssb / d1) / (ssw / d2);
  return ibeta(d2 / (d2 + d1 * F), d2 / 2, d1 / 2);
}
function pearson(x, y) {
  const n = x.length; if (n < 3) return { r: null, p: null };
  const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  if (sxx === 0 || syy === 0) return { r: null, p: null };
  const r = sxy / Math.sqrt(sxx * syy), df = n - 2;
  const p = Math.abs(r) >= 1 ? 0 : ibeta(df / (df + (r * r * df) / (1 - r * r)), df / 2, 0.5);
  return { r, p };
}
function ranks(a) {
  const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]); const r = new Array(a.length);
  for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = avg; i = j + 1; }
  return r;
}
const spearman = (x, y) => pearson(ranks(x), ranks(y));

// ---------------------------------------------------------------------
// data access
// ---------------------------------------------------------------------
const cellOf = (tr, met, ti) => CELLS[`${tr}|${met}|${ti}`];
function tissuesFor(tr, met) { return D.tissues.map((t) => t.key).filter((t) => cellOf(tr, met, t)); }
function tracerSupport(tr, met) {   // numbers behind the stars rule and the support table
  const ts = tissuesFor(tr, met);
  const cs = ts.map((t) => cellOf(tr, met, t));
  const p = (D.anova[`${tr}|${met}`] || {}).p ?? null;
  return {
    n_tissues: ts.length, min_flies: cs.length ? Math.min(...cs.map((c) => c.n)) : null, median_flies: median(cs.map((c) => c.n)),
    max_flies: cs.length ? Math.max(...cs.map((c) => c.n)) : null, median_cov: median(cs.map((c) => c.cov)), p,
  };
}
function starDecision(tr, met) {
  const s = tracerSupport(tr, met);
  const passFlies = s.median_flies !== null && s.median_flies >= STAR_MIN_FLIES;
  const passCov = s.median_cov !== null && s.median_cov >= STAR_MIN_COV;
  const shown = s.p !== null && passFlies && passCov;      // stars drawn on the dot plot
  return { stars: starsOf(s.p), shown, passFlies, s };
}

// ---------------------------------------------------------------------
// init
// ---------------------------------------------------------------------
init();
async function init() {
  try {
    const res = await fetch("data/nutrient/nutrient.json");
    if (!res.ok) throw new Error(res.status);
    D = await res.json();
  } catch (e) { showMessage("Could not load data/nutrient/nutrient.json. Run 04_nutrient_contribution.ipynb first."); return; }

  const cc = D.cells.columns; const ix = (n) => cc.indexOf(n);
  D.cells.rows.forEach((r) => { CELLS[`${r[ix("tracer")]}|${r[ix("metabolite")]}|${r[ix("tissue")]}`] = {
    mean: r[ix("mean")], median: r[ix("median")], sd: r[ix("sd")], sem: r[ix("sem")], n: r[ix("n_flies")], cov: r[ix("mean_coverage")], cov_med: r[ix("median_coverage")] }; });
  const fc = D.flies.columns; const fx = (n) => fc.indexOf(n);
  D.flies.rows.forEach((r) => { (FLIES[`${r[fx("tracer")]}|${r[fx("metabolite")]}|${r[fx("tissue")]}`] ||= []).push({ fly: r[fx("fly")], v: r[fx("value")], cov: r[fx("coverage")] }); });

  D.metabolites.forEach((m) => metSelect.add(new Option(m.label, m.key)));
  if (D.metabolites.some((m) => m.key === "malate")) metSelect.value = "malate";
  D.tracers.forEach((t) => { if (["glc", "gln", "pro"].includes(t.key)) tracerSelect.add(new Option(t.label, t.key)); xSelect.add(new Option(t.label, t.key)); ySelect.add(new Option(t.label, t.key)); });
  xSelect.value = D.tracers[0].key; ySelect.value = (D.tracers[1] || D.tracers[0]).key;

  $("nc-meta-tracers").textContent = D.tracers.length;
  $("nc-meta-tissues").textContent = D.tissues.length;
  $("nc-meta-qc").textContent = `≥ ${D.qc.min_signal_pixels} px, ≥ ${Math.round(D.qc.min_coverage_fraction * 100)}% coverage`;

  // [15N] circulating nitrogen view (added here so nutrient.html needs no edit)
  const og = document.createElement("optgroup"); og.label = "[15N] hemolymph";
  og.appendChild(new Option("Circulating nitrogen", "n15")); viewSelect.appendChild(og);

  [viewSelect, metSelect, starsToggle, tracerSelect, sortToggle, xSelect, ySelect, n3Toggle, dcaMetSelect, dcaErrToggle, netThr].forEach((c) => c.addEventListener("change", render));
  clipInput.addEventListener("change", () => { clipTouched = true; render(); });
  colorMode.addEventListener("change", () => { clipTouched = false; render(); });
  metSelect.addEventListener("change", () => { clipTouched = false; });
  render();
}

let clipTouched = false;
function absoluteDefaultClip(met) {
  const v = []; D.tracers.forEach((t) => tissuesFor(t.key, met).forEach((ti) => v.push(cellOf(t.key, met, ti).mean)));
  v.sort((a, b) => a - b); const p95 = v.length ? v[Math.min(v.length - 1, Math.floor(0.95 * (v.length - 1)))] : 0.3;
  return Math.max(0.01, Math.round(p95 * 100) / 100);
}

function render() {
  const view = viewSelect.value, met = metSelect.value;
  const token = ++renderToken;
  noteEl.innerHTML = (VIEW_NOTES[view] || "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  dotControls.style.display = view === "dot" ? "" : "none";
  barControls.style.display = view === "bar" ? "" : "none";
  barOptions.style.display = view === "bar" ? "" : "none";
  scatterControls.style.display = view === "scatter" ? "" : "none";
  const isDca = view === "dca" || view === "network";
  const isN15 = view === "n15";
  metGroup.style.display = (isDca || isN15) ? "none" : "";
  $("nc-meta-panel").style.display = (isDca || isN15) ? "none" : "";
  dcaControls.style.display = view === "dca" ? "" : "none";
  netControls.style.display = view === "network" ? "" : "none";
  n3Controls.style.display = (view === "bar" || view === "scatter") ? "" : "none";
  const rel = colorMode.value === "relative";
  clipLabel.textContent = rel ? "Color range ± (relative)" : "Color range max (wFL)";
  if (!clipTouched) clipInput.value = rel ? 0.6 : absoluteDefaultClip(met);
  container.innerHTML = "";
  try {
    if (view === "dot") renderDot(met);
    else if (view === "bar") renderBar(met);
    else if (view === "scatter") renderScatter(met);
    else if (isN15) {
      showMessage("Loading…");
      ensureN15().then(() => { if (token !== renderToken) return; container.innerHTML = ""; renderN15(); })
        .catch((e) => { console.error(e); if (token === renderToken) showMessage("Could not load data/nutrient/n15_hemolymph.json. Run 04c_hemolymph_15N.ipynb first."); });
    }
    else if (isDca) {
      showMessage("Loading…");
      ensureDca().then(() => { if (token !== renderToken) return; container.innerHTML = ""; if (view === "dca") renderDca(); else renderNetwork(); })
        .catch((e) => { console.error(e); if (token === renderToken) showMessage("Could not load data/nutrient/dca.json. Run 04b_direct_contribution.ipynb first."); });
    }
    else renderDot(met);
  } catch (e) { console.error(e); if (token === renderToken) showMessage(`Something went wrong loading this view (${e.message}).`); }
}

// ---------------------------------------------------------------------
// Dot plot: tracers (rows) x tissues (columns)
// ---------------------------------------------------------------------
function dotRows(met) {   // one record per tracer x tissue with value, relative value, coverage, n
  const out = [];
  D.tracers.forEach((tr) => {
    const ts = tissuesFor(tr.key, met); if (!ts.length) return;
    const med = median(ts.map((t) => cellOf(tr.key, met, t).mean));
    ts.forEach((t) => {
      const c = cellOf(tr.key, met, t);
      out.push({ tracer: tr.key, tissue: t, mean: c.mean, sem: c.sem, n: c.n, cov: c.cov, rel: med ? (c.mean - med) / med : 0, med });
    });
  });
  return out;
}

function renderDot(met) {
  const rows = dotRows(met);
  if (!rows.length) { showMessage("No data for this metabolite."); return; }
  const tracers = D.tracers.filter((t) => rows.some((r) => r.tracer === t.key));
  const tIndex = Object.fromEntries(D.tissues.map((t, i) => [t.key, i]));
  const yIndex = Object.fromEntries(tracers.map((t, i) => [t.key, i]));
  const rel = colorMode.value === "relative";
  const clip = Math.max(0.001, Number(clipInput.value) || (rel ? 0.6 : 0.3));
  const decisions = Object.fromEntries(tracers.map((t) => [t.key, starDecision(t.key, met)]));
  const showStars = starsToggle.checked;
  const yText = tracers.map((t) => (showStars && decisions[t.key].shown && decisions[t.key].stars ? `${decisions[t.key].stars} ${t.label}` : t.label));

  const SIZE_MAX_PX = 26, sizeref = (2 * 100) / (SIZE_MAX_PX ** 2);
  const area = (cov) => 1 + 99 * Math.max(0, Math.min(1, cov));
  const colors = rows.map((r) => (rel ? Math.max(-clip, Math.min(clip, r.rel)) : r.mean));
  const main = {
    type: "scatter", mode: "markers",
    x: rows.map((r) => tIndex[r.tissue]), y: rows.map((r) => yIndex[r.tracer]),
    marker: {
      size: rows.map((r) => area(r.cov)), sizemode: "area", sizeref, sizemin: 2,
      color: colors, cmin: rel ? -clip : 0, cmax: clip,
      colorscale: rel ? "RdBu" : "Viridis",   // relative: red = high, blue = low;  wFL: viridis, yellow = high
      colorbar: { title: { text: rel ? "Relative wFL" : "Mean wFL", side: "top" }, thickness: 13, len: 0.45, y: 1, yanchor: "top", x: 1.02, xanchor: "left" },
      line: { color: "#000", width: 0.4 }, opacity: 0.95,
    },
    text: rows.map((r) => `${tracerLabel(r.tracer)} → ${metLabel(met)}<br>${tissueMeta(r.tissue).key}<br>mean wFL: ${fmtNum(r.mean, 4)}<br>relative: ${fmtNum(r.rel, 2)}<br>coverage: ${Math.round(r.cov * 100)}%<br>flies: ${r.n}`),
    hovertemplate: "%{text}<extra></extra>", showlegend: false,
  };
  const legend = [0.2, 0.5, 0.8].map((f) => ({
    type: "scatter", mode: "markers", x: [null], y: [null], name: `${Math.round(f * 100)}%`,
    marker: { size: area(f), sizemode: "area", sizeref, sizemin: 2, color: "#9a9890", line: { color: "#000", width: 0.4 } }, hoverinfo: "skip", showlegend: true,
  }));
  const w = 150 + 44 * D.tissues.length;
  const block = newBlock(); const div = document.createElement("div"); block.appendChild(div);
  Plotly.newPlot(div, [main, ...legend], {
    title: { text: `[U-¹³C] nutrients → ${metLabel(met)}`, font: { size: 15, color: INK } },
    xaxis: { tickmode: "array", tickvals: D.tissues.map((_, i) => i), ticktext: D.tissues.map((t) => t.short), tickangle: -45, range: [-0.7, D.tissues.length - 0.3], automargin: true, zeroline: false, showgrid: false },
    yaxis: { tickmode: "array", tickvals: tracers.map((_, i) => i), ticktext: yText, autorange: "reversed", range: [tracers.length - 0.4, -0.6], automargin: true, zeroline: false, showgrid: false },
    paper_bgcolor: PLOT_BG, plot_bgcolor: PLOT_BG, font: { color: INK },
    height: Math.max(420, 130 + 44 * tracers.length), margin: { t: 50, b: 90, l: 20, r: 20 },
    legend: { title: { text: "Coverage" }, x: 1.02, y: 0.38, xanchor: "left", yanchor: "top", bgcolor: "rgba(0,0,0,0)" }, showlegend: true,
  }, { responsive: true, displaylogo: false, toImageButtonOptions: { format: "png", scale: 2, filename: `sFMA_nutrients_to_${met}` } });

  // stars explanation + support table (one row per tracer)
    const cap = document.createElement("p");
  cap.style.cssText = "font-size:12px;color:var(--ink-dim);margin:10px 4px 0;line-height:1.55";
  cap.innerHTML = `Stars: one-way ANOVA across tissues (* P ≤ 0.05, ** ≤ 0.01, *** ≤ 0.001, **** ≤ 0.0001), shown when median flies per tissue ≥ ${STAR_MIN_FLIES} and median coverage ≥ ${STAR_MIN_COV}.`;
  block.appendChild(cap);

}

// ---------------------------------------------------------------------
// Bar plot: one tracer, tissues on x
// ---------------------------------------------------------------------
function renderBar(met) {
  const tr = tracerSelect.value;
  const minN = n3Toggle.checked ? 3 : 0;
  let ts = tissuesFor(tr, met).filter((t) => cellOf(tr, met, t).n >= minN);
  if (!ts.length) { showMessage(minN ? "No tissue has at least 3 flies for this tracer and metabolite." : "No data for this tracer and metabolite."); return; }
  if (sortToggle.checked) ts.sort((a, b) => cellOf(tr, met, b).mean - cellOf(tr, met, a).mean);
  const idx = ts.map((_, i) => i);
  const bars = {
    type: "bar", x: idx, y: ts.map((t) => cellOf(tr, met, t).mean), width: 0.7,
    marker: { color: ts.map((t) => hexToRgba(tissueMeta(t).color, 0.55)), line: { color: ts.map((t) => tissueMeta(t).color), width: 1.2 } },
    error_y: { type: "data", array: ts.map((t) => cellOf(tr, met, t).sem || 0), visible: true, color: "#444", thickness: 1.2, width: 3 },
    text: ts, textposition: "none", hovertemplate: "%{text}<br>mean %{y:.4f}<extra></extra>", showlegend: false,
  };
  const px = [], py = [], pt = [];
  ts.forEach((t, i) => { const fl = FLIES[`${tr}|${met}|${t}`] || []; fl.forEach((f, k) => { px.push(i + (k - (fl.length - 1) / 2) * 0.12); py.push(f.v); pt.push(`${f.fly}<br>${t}<br>coverage ${Math.round(f.cov * 100)}%`); }); });
  const dots = { type: "scatter", mode: "markers", x: px, y: py, text: pt, marker: { size: 6, color: "#2a2a2a", line: { color: PLOT_BG, width: 0.8 } }, hovertemplate: "%{text}<br>%{y:.4f}<extra></extra>", showlegend: false };

  let p = (D.anova[`${tr}|${met}`] || {}).p ?? null;
  if (minN) p = anovaP(ts.map((t) => (FLIES[`${tr}|${met}|${t}`] || []).map((f) => f.v)));
  const sup = tracerSupport(tr, met);
  const block = newBlock(); const div = document.createElement("div"); block.appendChild(div);
  Plotly.newPlot(div, [bars, dots], {
    title: { text: `${trFull(tr)} → ${metLabel(met)}${p !== null ? `, ANOVA p = ${fmtP(p)}${minN ? " (tissues with ≥ 3 flies)" : ""}` : ""}`, font: { size: 14, color: INK } },
    xaxis: { tickmode: "array", tickvals: idx, ticktext: ts.map((t) => t), tickangle: -45, automargin: true, range: [-0.6, ts.length - 0.4] },
    yaxis: { title: { text: "Weighted fractional labeling" }, rangemode: "tozero" },
    paper_bgcolor: PLOT_BG, plot_bgcolor: PLOT_BG, font: { color: INK }, height: 500, margin: { t: 60, b: 130, l: 70, r: 20 }, bargap: 0.2,
  }, { responsive: true, displaylogo: false, toImageButtonOptions: { format: "png", scale: 2, filename: `sFMA_${tr}_to_${met}_bar` } });

  const lowCov = sup.median_cov !== null && sup.median_cov < STAR_MIN_COV;
  const info = document.createElement("div");
  info.className = lowCov ? "lb-warning" : "lb-info"; info.style.marginTop = "14px";
  info.innerHTML = (lowCov ? "<strong>Low coverage.</strong> " : "") +
    (lowCov ? "Where only a small fraction of a tissue has signal, the mean can be driven by a few pixels or by noise or artifacts — interpret with caution." : "");
  if (lowCov) block.appendChild(info);
}

// ---------------------------------------------------------------------
// Tracer vs tracer scatter
// ---------------------------------------------------------------------
function renderScatter(met) {
  const a = xSelect.value, b = ySelect.value, minN = n3Toggle.checked ? 3 : 0;
  if (a === b) { showMessage("Pick two different tracers."); return; }
  const ts = D.tissues.map((t) => t.key).filter((t) => cellOf(a, met, t) && cellOf(b, met, t) && cellOf(a, met, t).n >= minN && cellOf(b, met, t).n >= minN);
  if (ts.length < 3) { showMessage(`Only ${ts.length} tissue(s) have data for both tracers, so no correlation is shown. Try other tracers${minN ? " or untick the ≥ 3 flies option" : ""}.`); return; }
  const x = ts.map((t) => cellOf(a, met, t).mean), y = ts.map((t) => cellOf(b, met, t).mean);
  const sp = spearman(x, y), pr = pearson(x, y);
  const r2 = pr.r === null ? null : pr.r * pr.r;
  const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0;
  x.forEach((v, i) => { sxy += (v - mx) * (y[i] - my); sxx += (v - mx) ** 2; });
  const slope = sxx ? sxy / sxx : 0, icpt = my - slope * mx;                 // ordinary least-squares line
  const xa = Math.min(...x), xb = Math.max(...x);
  const lo = Math.min(0, ...x, ...y), hi = Math.max(...x, ...y) * 1.08;      // same range on both axes
  const trace = {
    type: "scatter", mode: "markers+text", x, y, text: ts.map((t) => tissueMeta(t).short), textposition: "top center", textfont: { size: 11, color: INK },
    marker: { size: 12, color: ts.map((t) => tissueMeta(t).color), line: { color: "#000", width: 0.5 } },
    customdata: ts.map((t) => `${t}<br>${tracerLabel(a)}: ${fmtNum(cellOf(a, met, t).mean, 4)} (n=${cellOf(a, met, t).n})<br>${tracerLabel(b)}: ${fmtNum(cellOf(b, met, t).mean, 4)} (n=${cellOf(b, met, t).n})`),
    hovertemplate: "%{customdata}<extra></extra>", showlegend: false,
  };
  const diag = { type: "scatter", mode: "lines", x: [lo, hi], y: [lo, hi], line: { color: "#8a8780", width: 1.2, dash: "dot" }, hoverinfo: "skip", name: "y = x", showlegend: true };
  const fit = { type: "scatter", mode: "lines", x: [xa, xb], y: [icpt + slope * xa, icpt + slope * xb], line: { color: "#8C1D2F", width: 1.6 }, hoverinfo: "skip", name: "linear fit", showlegend: true };
  const block = newBlock(); const div = document.createElement("div"); block.appendChild(div);
  Plotly.newPlot(div, [diag, fit, trace], {
    title: { text: `${trFull(a)} vs. ${trFull(b)} → ${metLabel(met)}<br><span style="font-size:12px">Spearman ρ = ${fmtNum(sp.r, 2)} (p = ${fmtP(sp.p)}), R² = ${fmtNum(r2, 2)}</span>`, font: { size: 14, color: INK } },
    xaxis: { title: { text: `${tracerLabel(a)} → ${metLabel(met)} (wFL)` }, zeroline: false, range: [lo, hi], constrain: "domain" },
    yaxis: { title: { text: `${tracerLabel(b)} → ${metLabel(met)} (wFL)` }, zeroline: false, range: [lo, hi], scaleanchor: "x", scaleratio: 1, constrain: "domain" },
    paper_bgcolor: PLOT_BG, plot_bgcolor: PLOT_BG, font: { color: INK }, height: 620, margin: { t: 80, b: 70, l: 80, r: 30 },
    legend: { x: 0.02, y: 0.98, xanchor: "left", yanchor: "top", bgcolor: "rgba(255,253,249,0.8)" }, showlegend: true,
  }, { responsive: true, displaylogo: false, toImageButtonOptions: { format: "png", scale: 2, filename: `sFMA_${a}_vs_${b}_${met}` } });
}

// ---------------------------------------------------------------------
// Results table (selected metabolite, all tracers)
// ---------------------------------------------------------------------
function renderTable(met) {
  const rows = dotRows(met);
  if (!rows.length) { showMessage("No data for this metabolite."); return; }
  const header = ["Tracer", "Tissue", "Mean wFL", "SEM", "N flies", "Mean coverage", "Relative to tracer median"];
  const disp = rows.map((r) => [tracerLabel(r.tracer), r.tissue, fmtNum(r.mean, 4), fmtNum(r.sem, 4), r.n, `${Math.round(r.cov * 100)}%`, fmtNum(r.rel, 2)]);
  const raw = rows.map((r) => [tracerLabel(r.tracer), r.tissue, r.mean, r.sem, r.n, r.cov, r.rel]);
  const block = newBlock();
  tableBlock(block, `${metLabel(met)} — all tracers and tissues`, `sFMA_nutrient_${met}.csv`, disp, header, raw, true);
  const all = document.createElement("div"); all.style.margin = "14px 0 4px";
  all.innerHTML = `<button class="btn-secondary" id="nc-dl-all">Download all metabolites (CSV)</button>`; block.appendChild(all);
  $("nc-dl-all").addEventListener("click", () => {
    const out = []; D.metabolites.forEach((m) => dotRows(m.key).forEach((r) => out.push([m.label, tracerLabel(r.tracer), r.tissue, r.mean, r.sem, r.n, r.cov, r.rel])));
    downloadCsv("sFMA_nutrient_all_metabolites.csv", ["Metabolite", "Tracer", "Tissue", "Mean wFL", "SEM", "N flies", "Mean coverage", "Relative to tracer median"], out);
  });
}

function tableBlock(block, title, filename, dispRows, header, rawRows, noMargin) {
  const id = "nc-dl-" + Math.random().toString(36).slice(2, 7);
  const head = document.createElement("div"); head.className = "lb-table-head"; if (!noMargin) head.style.marginTop = "18px";
  head.innerHTML = `<div>${title ? `<h3>${title}</h3>` : ""}</div><div><button class="btn-secondary" id="${id}">Download table (CSV)</button></div>`;
  block.appendChild(head);
  const wrap = document.createElement("div"); wrap.className = "lb-table-scroll";
  wrap.innerHTML = `<table class="lb-table"><thead><tr>${header.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${dispRows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  block.appendChild(wrap);
  $(id).addEventListener("click", () => downloadCsv(filename, header, rawRows));
}

// ---------------------------------------------------------------------
// [15N] circulating nitrogen heatmap (data: n15_hemolymph.json, written by 04c_hemolymph_15N.ipynb)
// ---------------------------------------------------------------------
async function ensureN15() {
  if (N15) return N15;
  const res = await fetch("data/nutrient/n15_hemolymph.json");
  if (!res.ok) throw new Error(res.status);
  N15 = await res.json();
  return N15;
}

function renderN15() {
  const T = N15.tracers, n = T.length;
  const xs = T.map((t) => t.short), ys = T.map((t) => t.short);
  const z = N15.A.map((r) => r.map((v) => (v === null ? null : v)));
  const text = N15.A.map((r, i) => r.map((v, j) => (v === null ? "" : v.toFixed(2))));
  const hover = N15.A.map((r, i) => r.map((v, j) => {
    const sem = N15.A_sem[i][j];
    return `Source: ${T[i].label}<br>Target: ${T[j].nutrient}<br>Normalized labeling: ${v === null ? "—" : v.toFixed(3)}${sem ? " ± " + sem.toFixed(3) + " (SEM)" : ""}<br>Target wFL: ${fmtNum(N15.target_wfl[i][j], 4)}<extra></extra>`;
  }));
  const trace = {
    type: "heatmap", x: xs, y: ys, z, text, texttemplate: "%{text}", textfont: { size: 12 }, hovertemplate: "%{customdata}", customdata: hover,
    zmin: 0, zmax: 1, xgap: 2, ygap: 2,
    colorscale: [[0, "#440154"], [0.25, "#3b528b"], [0.5, "#21908d"], [0.75, "#5dc863"], [1, "#fde725"]],
    colorbar: { title: { text: "Normalized labeling (target / source)", side: "right" }, thickness: 12, len: 0.75, x: 1.02, xpad: 4 },
    showscale: true,
  };
  const block = newBlock();
  const div = document.createElement("div"); div.style.width = "520px"; div.style.maxWidth = "100%"; div.style.margin = "0 auto"; block.appendChild(div);
  Plotly.newPlot(div, [trace], {
    xaxis: { title: { text: "Target (circulating nutrient)" }, type: "category", side: "bottom", tickangle: -45, automargin: true },
    yaxis: { title: { text: "Source ([15N] tracer fed)" }, type: "category", autorange: "reversed", automargin: true, scaleanchor: "x", scaleratio: 1 },
    paper_bgcolor: PLOT_BG, plot_bgcolor: PLOT_BG, font: { color: INK },
    width: 520, height: 430, margin: { t: 20, b: 80, l: 70, r: 10 },
  }, { responsive: false, displaylogo: false, toImageButtonOptions: { format: "png", scale: 3, filename: "sFMA_circulating_nitrogen_heatmap" } });

}

// ---------------------------------------------------------------------
// Direct contribution analysis (data: dca.json, written by 04b_direct_contribution.ipynb)
// ---------------------------------------------------------------------
async function ensureDca() {
  if (DCA) return DCA;
  const res = await fetch("data/nutrient/dca.json");
  if (!res.ok) throw new Error(res.status);
  DCA = await res.json();
  DCA.metabolites.forEach((m) => dcaMetSelect.add(new Option(m.label, m.key)));
  const mal = DCA.metabolites.find((m) => m.key === "malate"); if (mal) dcaMetSelect.value = "malate";   // as in the main figure
  return DCA;
}
const srcInfo = (k) => DCA.sources.find((s) => s.key === k) || { label: k, color: "#808080" };

function renderDca() {
  const m = DCA.metabolites.find((x) => x.key === dcaMetSelect.value) || DCA.metabolites[0];
  const order = D.tissues.map((t) => t.key);   // same tissue order as the other views
  const rows = m.tissues.slice().sort((a, b) => (order.indexOf(a.tissue) + 1 || 99) - (order.indexOf(b.tissue) + 1 || 99));
  const idx = rows.map((_, i) => i);
  const showErr = dcaErrToggle.checked;
  const traces = m.source_order.map((s) => {
    const info = srcInfo(s);
    const v = rows.map((r) => (r.values[s] ? r.values[s][0] : 0)), sd = rows.map((r) => (r.values[s] ? r.values[s][1] : 0));
    return {
      type: "bar", name: info.label, x: idx, y: v, width: 0.75,
      marker: { color: info.color, line: { color: "#000", width: 0.4 } },
      customdata: rows.map((r, i) => `${r.tissue}<br>${info.label}: ${fmtNum(v[i], 3)} ± ${fmtNum(sd[i], 3)} (mean ± SD)`),
      hovertemplate: "%{customdata}<extra></extra>",
    };
  });
  const otherTrace = { type: "bar", name: "Other", x: idx, y: rows.map((r) => r.other), width: 0.75, marker: { color: "#d3d3d3", line: { color: "#000", width: 0.4 } },
    customdata: rows.map((r) => `${r.tissue}<br>Other: ${fmtNum(r.other, 3)}`), hovertemplate: "%{customdata}<extra></extra>" };
  traces.push(otherTrace);
  // error bars: drawn as separate invisible points at the top of each segment, so no bar covers them (upper-only, as in the manuscript figure)
  if (showErr) {
    const cum = rows.map(() => 0);
    m.source_order.forEach((s) => {
      const ey = rows.map((r, i) => { const x = r.values[s]; cum[i] += x ? x[0] : 0; return cum[i]; });
      const arr = rows.map((r) => { const x = r.values[s]; return x && x[0] > 0 && x[1] > 0 ? x[1] : 0; });
      traces.push({ type: "scatter", mode: "markers", x: idx, y: ey, marker: { size: 0.1, opacity: 0, color: "#000" }, hoverinfo: "skip", showlegend: false,
        error_y: { type: "data", symmetric: false, array: arr, arrayminus: arr.map(() => 0), color: "#000", thickness: 0.9, width: 3 } });
    });
  }
  let top = 1.02;
  if (showErr) rows.forEach((r) => { let cum = 0; m.source_order.forEach((s) => { const x = r.values[s]; if (!x) return; cum += x[0]; if (x[0] > 0) top = Math.max(top, (cum + (x[1] || 0)) * 1.0); }); });
  const block = newBlock(); const div = document.createElement("div"); block.appendChild(div);
  Plotly.newPlot(div, traces, {
    barmode: "stack",
    xaxis: { tickmode: "array", tickvals: idx, ticktext: rows.map((r) => tissueMeta(r.tissue).short), tickangle: -45, automargin: true, range: [-0.6, rows.length - 0.4] },
    yaxis: { title: { text: `Direct contribution to ${m.label}` }, range: [0, Math.max(1.02, top * 1.05)], zeroline: false },
    paper_bgcolor: PLOT_BG, plot_bgcolor: PLOT_BG, font: { color: INK }, height: 540, margin: { t: 30, b: 90, l: 70, r: 20 },
    legend: { x: 1.01, y: 1, xanchor: "left" }, showlegend: true,
  }, { responsive: true, displaylogo: false, toImageButtonOptions: { format: "png", scale: 2, filename: `sFMA_direct_contribution_to_${m.key}` } });

}

function renderNetwork() {
  const N = DCA.network, thr = Math.max(0.02, Number(netThr.value) || 0.02);
  const pos = Object.fromEntries(N.nodes.map((n) => [n.key, n]));
  const edges = N.edges.filter((e) => e.mean >= thr && pos[e.source] && pos[e.target]).sort((a, b) => a.mean - b.mean);
  if (!edges.length) { showMessage("No contribution reaches this threshold."); return; }
  const used = N.nodes.filter((n) => edges.some((e) => e.source === n.key || e.target === n.key));
  const W = 640, H = 600, PAD = 90, R = 30, GAP = 3, ARROW_LEN = 17, K = 14, RAD = 0.2;   // K: line width (px) per unit fraction
  const P = (n) => [PAD + n.x * (W - 2 * PAD), PAD + n.y * (H - 2 * PAD)];
  const col = "#555555";
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;background:${PLOT_BG};font-family:Inter,Arial,sans-serif"><style>.nc-edge:hover path,.nc-edge:hover polygon{stroke:#8C1D2F;fill:#8C1D2F}.nc-edge path{fill:none}</style>`;
  edges.forEach((e) => {
    const p0 = P(pos[e.source]), p1 = P(pos[e.target]), dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    const c = [(p0[0] + p1[0]) / 2 + RAD * dy, (p0[1] + p1[1]) / 2 - RAD * dx];
    const B = (t) => [(1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p1[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p1[1]];
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let tS = 0; while (tS < 1 && dist(B(tS), p0) < R + GAP) tS += 0.005;
    let tTip = 1; while (tTip > 0 && dist(B(tTip), p1) < R + GAP) tTip -= 0.005;
    let tBase = tTip; while (tBase > 0 && dist(B(tBase), B(tTip)) < ARROW_LEN) tBase -= 0.005;
    if (tBase <= tS) return;
    const w = Math.max(0.7, e.mean * K), pts = []; for (let i = 0; i <= 30; i++) pts.push(B(tS + (tBase - tS) * i / 30));
    const tip = B(tTip), base = B(tBase), ux = (tip[0] - base[0]) / (dist(tip, base) || 1), uy = (tip[1] - base[1]) / (dist(tip, base) || 1), aw = Math.max(14, w * 1.9) / 2;
    const tipTxt = `${srcInfo(e.source).label} → ${srcInfo(e.target).label}: ${fmtNum(e.mean, 3)} ± ${fmtNum(e.sd, 3)} (mean ± SD)`;
    svg += `<g class="nc-edge"><title>${tipTxt}</title><path d="M${pts.map((q) => q[0].toFixed(1) + "," + q[1].toFixed(1)).join(" L")}" stroke="${col}" stroke-width="${w.toFixed(2)}" stroke-opacity="0.9" stroke-linejoin="round"/>` +
      `<polygon points="${tip[0].toFixed(1)},${tip[1].toFixed(1)} ${(base[0] - uy * aw).toFixed(1)},${(base[1] + ux * aw).toFixed(1)} ${(base[0] + uy * aw).toFixed(1)},${(base[1] - ux * aw).toFixed(1)}" fill="${col}" fill-opacity="0.9"/></g>`;
  });
  used.forEach((n) => { const [x, y] = P(n); svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${R}" fill="#fff" stroke="#2C3E50" stroke-width="1.5"/><text x="${x.toFixed(1)}" y="${(y + 5).toFixed(1)}" text-anchor="middle" font-size="15" fill="#1f2420">${n.label}</text>`; });
  svg += `<text x="22" y="${H - 86}" font-size="13" fill="#1f2420">Fraction</text>`;
  [0.1, 0.3, 0.5].forEach((f, i) => { const y = H - 66 + i * 20; svg += `<line x1="22" x2="62" y1="${y}" y2="${y}" stroke="${col}" stroke-width="${f * K}"/><text x="70" y="${y + 4}" font-size="12" fill="#1f2420">${f.toFixed(1)}</text>`; });
  svg += `</svg>`;

  const block = newBlock();
  block.innerHTML = `<div style="text-align:center">${svg}</div>`;
  const btns = document.createElement("div"); btns.style.cssText = "margin:8px 0 0"; btns.innerHTML = `<button class="btn-secondary" id="nc-net-png">Download PNG</button> <button class="btn-secondary" id="nc-net-svg">Download SVG</button>`; block.appendChild(btns);
  $("nc-net-png").addEventListener("click", () => {
    const el = block.querySelector("svg").cloneNode(true); el.setAttribute("width", W); el.setAttribute("height", H);
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(el)], { type: "image/svg+xml" }));
    const img = new Image();
    img.onload = () => {
      const S = 3, cv = document.createElement("canvas"); cv.width = W * S; cv.height = H * S;
      const cx = cv.getContext("2d"); cx.fillStyle = PLOT_BG; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
      cv.toBlob((b) => { const u = URL.createObjectURL(b); const a = document.createElement("a"); a.href = u; a.download = "sFMA_circulating_nutrient_network.png"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000); }, "image/png");
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
  $("nc-net-svg").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([block.querySelector("svg").outerHTML], { type: "image/svg+xml" }));
    const a = document.createElement("a"); a.href = url; a.download = "sFMA_circulating_nutrient_network.svg"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}