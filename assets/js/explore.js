const UM_PER_GRID_UNIT = 20;
const SCALE_BAR_UM = 500;
const PANEL_PADDING_FRAC = 0.15;

let FLIES_INDEX = null;
let currentFly = null;

const flySelect = document.getElementById("fly-select");
const metSelect = document.getElementById("metabolite-select");
const scaleBarToggle = document.getElementById("scale-bar-toggle");
const tissueMapToggle = document.getElementById("tissue-map-toggle");
const violinToggle = document.getElementById("violin-toggle");
const violinSortToggle = document.getElementById("violin-sort-toggle");
const metaPixels = document.getElementById("meta-pixels");
const metaTracer = document.getElementById("meta-tracer");
const tissueRow = document.getElementById("tissue-row");
const violinRow = document.getElementById("violin-row");

init();

async function init() {
  const res = await fetch("data/explore/flies_index.json");
  if (!res.ok) { showError(`Could not load data/explore/flies_index.json (${res.status}).`); return; }
  FLIES_INDEX = await res.json();

  FLIES_INDEX.flies.forEach((fly) => {
    const opt = document.createElement("option");
    opt.value = fly.label; opt.textContent = fly.label;
    flySelect.appendChild(opt);
  });
  FLIES_INDEX.metabolites.forEach((met) => {
    const opt = document.createElement("option");
    opt.value = met; opt.textContent = met;
    metSelect.appendChild(opt);
  });

  flySelect.addEventListener("change", onFlyChange);
  metSelect.addEventListener("change", render);
  scaleBarToggle.addEventListener("change", render);
  tissueMapToggle.addEventListener("change", render);
  violinToggle.addEventListener("change", render);
  violinSortToggle.addEventListener("change", render);

  await onFlyChange();
}

async function onFlyChange() {
  const label = flySelect.value;
  const res = await fetch(`data/explore/flies/${encodeURIComponent(label)}.json`);
  if (!res.ok) { showError(`Could not load data/explore/flies/${label}.json (${res.status}).`); return; }
  currentFly = await res.json();

  const xsSet = new Set(currentFly.x);
  const ysSet = new Set(currentFly.y);
  currentFly._xs = Array.from(xsSet).sort((a, b) => a - b);
  currentFly._ys = Array.from(ysSet).sort((a, b) => a - b);
  currentFly._xIndex = new Map(currentFly._xs.map((v, i) => [v, i]));
  currentFly._yIndex = new Map(currentFly._ys.map((v, i) => [v, i]));

  render();
}

function buildGrid(values) {
  const { _xs: xs, _ys: ys, _xIndex: xIndex, _yIndex: yIndex, x, y } = currentFly;
  const z = Array.from({ length: ys.length }, () => new Array(xs.length).fill(null));
  for (let i = 0; i < x.length; i++) z[yIndex.get(y[i])][xIndex.get(x[i])] = values[i];
  return { xs, ys, z };
}

function discreteColorscale(colors) {
  const n = colors.length, scale = [];
  for (let i = 0; i < n; i++) { scale.push([i / n, colors[i]]); scale.push([(i + 1) / n, colors[i]]); }
  return scale;
}

function hexToRgba(hex, alpha) {
  const h = hex.replace("#", "");
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function paddedRange() {
  const xs = currentFly._xs, ys = currentFly._ys;
  const minX = xs[0], maxX = xs[xs.length - 1];
  const minY = ys[0], maxY = ys[ys.length - 1];
  const padX = (maxX - minX) * PANEL_PADDING_FRAC;
  const padY = (maxY - minY) * PANEL_PADDING_FRAC;
  return {
    minX, maxX, minY, maxY, padX, padY,
    xRange: [minX - padX, maxX + padX],
    yRangeReversed: [maxY + padY, minY - padY],
  };
}

function scaleBarShapeAndAnnotation(bounds) {
  if (!scaleBarToggle.checked) return { shapes: [], annotations: [] };
  const { minX, maxX, maxY, padY } = bounds;
  const insetX = (maxX - minX) * 0.05;
  const yPos = maxY + padY * 0.62;
  const barLengthUnits = SCALE_BAR_UM / UM_PER_GRID_UNIT;
  const x0 = minX + insetX, x1 = x0 + barLengthUnits;
  return {
    shapes: [{ type: "line", x0, x1, y0: yPos, y1: yPos, line: { color: "#1f2420", width: 3 } }],
    annotations: [{ x: (x0 + x1) / 2, y: yPos, text: `${SCALE_BAR_UM} µm`, showarrow: false, yshift: -12, font: { size: 11, color: "#1f2420" } }],
  };
}

function render() {
  if (!currentFly) return;
  renderMetaboliteChart();
  tissueRow.style.display = tissueMapToggle.checked ? "" : "none";
  if (tissueMapToggle.checked) renderTissueChart();
  violinRow.style.display = violinToggle.checked ? "" : "none";
  if (violinToggle.checked) renderViolinChart();
}

function renderMetaboliteChart() {
  const met = metSelect.value;
  const flyMeta = FLIES_INDEX.flies.find((f) => f.label === currentFly.label);
  metaPixels.textContent = flyMeta?.n_pixels ?? currentFly.x.length;
  metaTracer.textContent = flyMeta?.tracer_full ?? "—";

  const bounds = paddedRange();
  const values = currentFly.values[met];
  const { xs, ys, z } = buildGrid(values);
  const { z: zTissueNames } = buildGrid(currentFly.tissue_type_f);
  const maxVal = Math.max(...values.filter((v) => v !== null && !Number.isNaN(v)));

  const trace = {
    type: "heatmap", x: xs, y: ys, z,
    colorscale: "Viridis", zmin: 0, zmax: maxVal,
    hoverongaps: false, text: zTissueNames,
    hovertemplate: "x: %{x}<br>y: %{y}<br>Normalized intensity: %{z:.3f}<br>tissue: %{text}<extra></extra>",
    colorbar: { title: { text: "Normalized intensity", side: "right" }, thickness: 13 },
  };

  const sb = scaleBarShapeAndAnnotation(bounds);

  const layout = {
    title: { text: `${currentFly.label} — ${met}`, font: { size: 16, color: "#1f2420" } },
    xaxis: { anchor: "y", scaleanchor: "y", constrain: "domain", visible: false, range: bounds.xRange },
    yaxis: { anchor: "x", visible: false, range: bounds.yRangeReversed },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9",
    height: 520, margin: { l: 20, r: 90, t: 60, b: 20 },
    font: { color: "#1f2420" },
    shapes: sb.shapes, annotations: sb.annotations,
    showlegend: false,
  };

  Plotly.react("map", [trace], layout, { responsive: true, displaylogo: false });
}

function renderTissueChart() {
  const bounds = paddedRange();
  const { xs, ys } = buildGrid(currentFly.values[metSelect.value]);
  const { z: zTissueNames } = buildGrid(currentFly.tissue_type_f);

  const order = FLIES_INDEX.tissue_order;
  const colors = FLIES_INDEX.tissue_colors;
  const codeByName = new Map(order.map((name, idx) => [name, idx]));
  const codes = currentFly.tissue_type_f.map((name) => codeByName.get(name) ?? null);
  const { z: zTissue } = buildGrid(codes);

  const traces = [{
    type: "heatmap", x: xs, y: ys, z: zTissue,
    colorscale: discreteColorscale(colors), zmin: 0, zmax: order.length - 1,
    showscale: false, hoverongaps: false, text: zTissueNames,
    hovertemplate: "x: %{x}<br>y: %{y}<br>tissue: %{text}<extra></extra>",
  }];
  order.forEach((name, idx) => traces.push({
    type: "scatter", mode: "markers", x: [null], y: [null],
    marker: { size: 11, color: colors[idx], symbol: "square" },
    name, showlegend: true, hoverinfo: "skip",
  }));

  const sb = scaleBarShapeAndAnnotation(bounds);

  const layout = {
    title: { text: `${currentFly.label} — Tissue annotation`, font: { size: 16, color: "#1f2420" } },
    xaxis: { anchor: "y", scaleanchor: "y", constrain: "domain", visible: false, range: bounds.xRange },
    yaxis: { anchor: "x", visible: false, range: bounds.yRangeReversed },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9",
    height: 520, margin: { l: 20, r: 170, t: 60, b: 20 },
    font: { color: "#1f2420" },
    shapes: sb.shapes, annotations: sb.annotations,
    legend: { x: 1.02, y: 1, xanchor: "left" }, showlegend: true,
  };

  Plotly.react("tissue-map", traces, layout, { responsive: true, displaylogo: false });
}

function renderViolinChart() {
  const met = metSelect.value;
  const values = currentFly.values[met];
  const order = FLIES_INDEX.tissue_order;
  const colors = FLIES_INDEX.tissue_colors;

  const byTissue = {};
  currentFly.tissue_type_f.forEach((t, idx) => { (byTissue[t] ??= []).push(values[idx]); });
  let presentOrder = order.filter((t) => byTissue[t]);

  if (violinSortToggle.checked) {
    presentOrder = presentOrder.slice().sort((a, b) => median(byTissue[b]) - median(byTissue[a]));
  }

  // Same cap already baked into the exported data — reusing it here keeps
  // the violin's KDE from overshooting past the real (already-capped) range,
  // which is what was causing the fake negative tail.
  const maxVal = Math.max(...values.filter((v) => v !== null && !Number.isNaN(v)));

  const traces = presentOrder.map((t) => {
    const colorIdx = order.indexOf(t);
    const color = colors[colorIdx];
    return {
      type: "violin",
      x: new Array(byTissue[t].length).fill(t),
      y: byTissue[t],
      name: t,
      box: { visible: true }, meanline: { visible: true }, points: false,
      line: { color }, fillcolor: hexToRgba(color, 0.4),
     // spanmode: "manual", span: [0, maxVal],
      showlegend: true,
    };
  });

  const layout = {
    title: { text: `${currentFly.label} — ${met} across tissues`, font: { size: 15, color: "#1f2420" } },
    xaxis: { categoryorder: "array", categoryarray: presentOrder, tickangle: -45, tickfont: { size: 10 }, automargin: true },
  //  yaxis: { title: { text: "normalized intensity" }, range: [0, maxVal * 1.05] },
    yaxis: { title: { text: "normalized intensity" } },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9",
    font: { color: "#1f2420" },
    height: 420, margin: { t: 50, b: 120, l: 60, r: 170 },
    legend: { x: 1.02, y: 1, xanchor: "left" }, showlegend: true,
  };

  Plotly.react("violin-map", traces, layout, { responsive: true, displaylogo: false });
}

function showError(msg) {
  document.getElementById("map").innerHTML = `<p style="padding:20px;color:#1f2420">${msg}</p>`;
}