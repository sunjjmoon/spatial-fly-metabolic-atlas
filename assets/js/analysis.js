let ANALYSIS = null;
let N_FLIES = 0;           // number of flies in the atlas, read from the data (used in notes and hover text)

const viewSelect = document.getElementById("view-select");
const tissueSelect = document.getElementById("tissue-select");
const rankingControls = document.getElementById("ranking-controls");
const viewContainer = document.getElementById("view-container");
const viewNote = document.getElementById("view-note");
const smControls = document.getElementById("single-metabolite-controls");
const smMetSelect = document.getElementById("sm-metabolite-select");

let UMAP_SAMPLE = null;      // shared {x, y} coordinates, fetched once
let smCache = {};            // metabolite name -> fetched per-metabolite payload

const VIEW_NOTES = {
  proportion: "Mean percentage of total pixels occupied by each tissue type, averaged across the {N} flies (top), and the tissue composition of each individual fly (bottom; every bar sums to 100%). Flies are ordered by fly number.",
  tissue_annotation: "UMAP embedding and per-fly spatial maps, both colored by tissue type across the whole atlas. Use the highlight dropdown to isolate one tissue in both views at once.",
  ranking: "The top metabolites distinguishing the selected tissue from all others, from a differential test across the pooled atlas.",
  dotplot_all: "Every tissue's mean normalized intensity per metabolite, scaled 0–1 per metabolite, ordered by metabolic similarity (dendrogram).",
  dotplot_markers: "Selected metabolites per tissue. Dot size = fraction of pixels with nonzero signal; color = scaled mean intensity (0–1 per metabolite).",
  moran: "Moran's I measures how spatially structured each metabolite's distribution is — higher values mean a stronger, non-random spatial pattern.",
  correlation: "Spearman correlation between every pair of metabolites across all pixels, reordered by hierarchical clustering so co-varying metabolites sit near each other.",
  nhood: "Z-scores for whether two tissue types are spatially adjacent more or less often than expected by chance.",
  single_metabolite: "Pick any metabolite to see it across the whole atlas: UMAP (all pixels), Spatial (all {N} flies), or Boxplot (per-fly mean per tissue, with ANOVA across tissues).",
};

init();

async function init() {
  const res = await fetch("data/analysis/analysis.json");
  if (!res.ok) {
    viewContainer.innerHTML = `<p style="padding:20px;color:#1f2420">Could not load data/analysis/analysis.json (${res.status}). Run the export cells first.</p>`;
    return;
  }
  ANALYSIS = await res.json();
  N_FLIES = (ANALYSIS.tissue_gallery && ANALYSIS.tissue_gallery.flies) ? ANALYSIS.tissue_gallery.flies.length : 0;

  (ANALYSIS.dotplot?.tissue_order || []).forEach((t) => {
    const opt = document.createElement("option");
    opt.value = t; opt.textContent = t;
    tissueSelect.appendChild(opt);
  });

  Object.keys(ANALYSIS.single_metabolite_index || {}).sort().forEach((m) => {
    const opt = document.createElement("option");
    opt.value = m; opt.textContent = m;
    smMetSelect.appendChild(opt);
  });

  viewSelect.addEventListener("change", onViewChange);
  tissueSelect.addEventListener("change", renderRanking);
  smMetSelect.addEventListener("change", renderSingleMetabolite);
  document.querySelectorAll('input[name="sm-mode"]').forEach((r) =>
    r.addEventListener("change", renderSingleMetabolite)
  );
  document.getElementById("sm-sort-toggle")?.addEventListener("change", renderSingleMetabolite);

  onViewChange();
}

function onViewChange() {
  const view = viewSelect.value;
  rankingControls.style.display = view === "ranking" ? "" : "none";
  smControls.style.display = view === "single_metabolite" ? "" : "none";
  viewNote.textContent = (VIEW_NOTES[view] || "").replace(/\{N\}/g, N_FLIES);

  viewContainer.innerHTML = "";

  if (view === "tissue_annotation") {
    buildTissueAnnotationLayout();
    renderTissueAnnotation();
    return;
  }

  if (view === "single_metabolite") {
    const div = document.createElement("div");
    div.id = "chart-single_metabolite";
    div.className = "chart-block";
    viewContainer.appendChild(div);
    renderSingleMetabolite();
    return;
  }

  const div = document.createElement("div");
  div.id = "chart-" + view;
  div.className = "chart-block";
  viewContainer.appendChild(div);

  const renderers = {
    proportion: renderProportion,
    ranking: renderRanking,
    dotplot_all: renderDotplotAll,
    dotplot_markers: renderDotplotMarkers,
    moran: renderMoran,
    correlation: renderCorrelation,
    nhood: renderNhood,
  };
  renderers[view]?.();
}

function buildTissueAnnotationLayout() {
  const controlRow = document.createElement("div");
  controlRow.className = "chart-block";
  controlRow.innerHTML = `
    <label for="tissue-highlight-select" style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;color:var(--ink-dim);display:block;margin-bottom:7px;">Highlight tissue</label>
    <select id="tissue-highlight-select" style="max-width:260px"><option value="">— show all —</option></select>
  `;
  viewContainer.appendChild(controlRow);

  const umapOuter = document.createElement("div");
  umapOuter.className = "chart-block umap-center";
  const umapDiv = document.createElement("div");
  umapDiv.id = "chart-tissue-umap";
  umapOuter.appendChild(umapDiv);
  viewContainer.appendChild(umapOuter);

  const galleryBlock = document.createElement("div");
  galleryBlock.className = "chart-block";
  galleryBlock.innerHTML = `<p style="font-size:13px;color:var(--ink-dim);margin:0 0 10px">${N_FLIES}-fly spatial tissue annotation</p><div id="tissue-gallery-grid" class="gallery-grid"></div>`;
  viewContainer.appendChild(galleryBlock);

  const order = ANALYSIS.umap.tissue_order;
  const sel = document.getElementById("tissue-highlight-select");
  order.forEach((t) => {
    const opt = document.createElement("option");
    opt.value = t; opt.textContent = t;
    sel.appendChild(opt);
  });
  sel.addEventListener("change", renderTissueAnnotation);
}

function renderTissueAnnotation() {
  const { tissue_order, tissue_colors, traces } = ANALYSIS.umap;
  const highlight = document.getElementById("tissue-highlight-select").value;

  const plotTraces = tissue_order.map((t, i) => ({
    type: "scattergl", mode: "markers",
    x: traces[t].x, y: traces[t].y,
    name: t,
    // Non-highlighted points go MORE transparent (lower opacity), the
    // highlighted one goes fully opaque, for stronger contrast.
    marker: { size: 1, color: tissue_colors[i], opacity: (!highlight || highlight === t) ? 1 : 0.10 },
    hoverinfo: "skip",
  }));
  const layout = {
    title: { text: "UMAP — colored by tissue type", font: { size: 15, color: "#1f2420" } },
    // Fixed, non-stretched, roughly-square aspect ratio — not full-width.
    xaxis: { visible: false, scaleanchor: "y", constrain: "domain" },
    yaxis: { visible: false },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9", font: { color: "#1f2420" },
   // width: 620, height: 560,
   // width: 1600, height: 700,
    autosize:true, height: 700,
    margin: { t: 50, b: 20, l: 20, r: 170 },
    legend: { x: 1.02, y: 1, xanchor: "left",itemsizing: "constant" }, showlegend: true,
  };
  Plotly.react("chart-tissue-umap", plotTraces, layout, { responsive: false, displaylogo: false });

  renderTissueGallery(highlight);
}

function renderTissueGallery(highlight) {
  const { tissue_order, tissue_colors, flies } = ANALYSIS.tissue_gallery;
  const container = document.getElementById("tissue-gallery-grid");
  container.innerHTML = "";
  flies.forEach((fly) => {
    const wrap = document.createElement("div");
    wrap.className = "gallery-item";
    const canvas = document.createElement("canvas");
    canvas.width = 220; canvas.height = 140; // higher native res, less blur when scaled by CSS
    wrap.appendChild(canvas);
    const label = document.createElement("div");
    label.className = "gallery-label";
    label.textContent = fly.label;
    wrap.appendChild(label); // CSS positions this top-left, overlaid on the canvas
    container.appendChild(wrap);
    drawFlyThumbnail(canvas, fly, tissue_order, tissue_colors, highlight);
  });
}

function drawFlyThumbnail(canvas, fly, tissue_order, tissue_colors, highlight) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const xs = fly.x, ys = fly.y;
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const rangeX = (maxX - minX) || 1, rangeY = (maxY - minY) || 1;
  const pad = 6;
  const scale = Math.min((canvas.width - pad * 2) / rangeX, (canvas.height - pad * 2) / rangeY);
  const offX = (canvas.width - rangeX * scale) / 2;
  const offY = (canvas.height - rangeY * scale) / 2;
  const highlightIdx = highlight ? tissue_order.indexOf(highlight) : -1;
  const cell = Math.max(1, scale);

  for (let i = 0; i < xs.length; i++) {
    const code = fly.tissue_code[i];
    if (code < 0) continue;
    ctx.globalAlpha = (highlightIdx >= 0 && code !== highlightIdx) ? 0.15 : 1;
    ctx.fillStyle = tissue_colors[code];
    ctx.fillRect(offX + (xs[i] - minX) * scale, offY + (ys[i] - minY) * scale, cell, cell);
  }
  ctx.globalAlpha = 1;
}

function renderProportion() {
  const { tissue, mean_pct, presence_in_n_flies } = ANALYSIS.proportion;
  const { tissue_order, tissue_colors } = ANALYSIS.tissue_gallery;
  const colorOf = (t) => { const k = tissue_order.indexOf(t); return k >= 0 ? tissue_colors[k] : "#d3d3d3"; };

  // --- top: mean % per tissue, colored by tissue (same colors as the rest of the site) ---
  const trace = {
    type: "bar", orientation: "h",
    y: tissue, x: mean_pct,
    marker: { color: tissue.map(colorOf), line: { color: "#2a2a2a", width: 0.6 } },
    customdata: presence_in_n_flies,
    hovertemplate: "%{y}<br>%{x:.2f}% of pixels<br>present in %{customdata} of " + N_FLIES + " flies<extra></extra>",
  };
  const layout = {
    title: { text: "Mean percentage of total pixels per tissue", font: { size: 15, color: "#1f2420" } },
    xaxis: { title: { text: "Percentage of total pixels (%)" } },
    yaxis: { autorange: "reversed", automargin: true },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9",
    font: { color: "#1f2420" },
    margin: { t: 50, b: 50, l: 140, r: 20 },
    height: 480,
  };
  Plotly.react("chart-proportion", [trace], layout, { responsive: true, displaylogo: false });

  // --- bottom: tissue composition of every individual fly (each bar = 100%) ---
  const P = ANALYSIS.proportion_by_fly;
  if (!P) return;
  const block = document.createElement("div");
  block.className = "chart-block";
  const div = document.createElement("div");
  div.id = "chart-proportion-fly";
  block.appendChild(div);
  viewContainer.appendChild(block);

  const flyNum = (f) => parseInt(String(f.label).split("_").pop(), 10) || 0;
  const flies = P.flies.slice().sort((a, b) => flyNum(a) - flyNum(b));   // Fly_1 ... Fly_68
  const nF = flies.length;
  const x = flies.map((_, k) => k);
  const hoverLabel = flies.map((f) => `${f.label} · ${f.tracer}`);
  const order = tissue.map((t) => P.tissues.indexOf(t)).filter((k) => k >= 0);   // same order as the bars above (largest first)
  const traces = order.map((ti) => ({
    type: "bar", x, y: flies.map((f) => f.pct[ti]), name: P.tissues[ti],
    marker: { color: colorOf(P.tissues[ti]) }, opacity: 0.92,
    customdata: hoverLabel,
    hovertemplate: "%{customdata}<br>" + P.tissues[ti] + ": %{y:.1f}%<extra></extra>",
  }));
  Plotly.react(div, traces, {
    barmode: "stack", bargap: 0.12,
    title: { text: "Tissue composition of each fly", font: { size: 15, color: "#1f2420" } },
    xaxis: { title: { text: `Individual flies (n = ${nF})` }, showticklabels: false, showgrid: false, zeroline: false, range: [-0.6, nF - 0.4] },
    yaxis: { title: { text: "Percentage of total pixels (%)" }, range: [0, 100], showgrid: false },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9", font: { color: "#1f2420" },
    legend: { traceorder: "reversed" },
    margin: { t: 50, b: 50, l: 70, r: 10 }, height: 440,
  }, { responsive: true, displaylogo: false });
}

function renderRanking() {
  const tissue = tissueSelect.value;
  const rows = ANALYSIS.ranking[tissue];
  if (!rows) return;
  const trace = {
    type: "scatter", mode: "markers+text",
    x: rows.map((_, i) => i), y: rows.map((r) => r.score),
    text: rows.map((r) => r.metabolite),
    textposition: "top center",
    textfont: { size: 13, color: "#1f2420" },
    marker: { size: 10, color: "#8C1D2F" },
    hovertemplate: "%{text}<br>score: %{y:.2f}<extra></extra>",
  };
  const layout = {
    title: { text: `${tissue} vs. rest — top metabolites`, font: { size: 15, color: "#1f2420" } },
    xaxis: { title: { text: "ranking" }, tickmode: "linear", dtick: 1, zeroline: false },
    yaxis: { title: { text: "score" } },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9",
    font: { color: "#1f2420" },
    margin: { t: 60, b: 50, l: 60, r: 20 },
    height: 420,
  };
  Plotly.react("chart-ranking", [trace], layout, { responsive: true, displaylogo: false });

  // --- table under the plot (same numbers as the plot, plus fold change and adjusted p-value) ---
  document.getElementById("ranking-table-block")?.remove();
  const fmtP = (p) => (p === null || p === undefined ? "—" : p === 0 ? "< 1e-300" : p < 0.001 ? p.toExponential(2) : p.toFixed(3));
  const fmtN = (v, d = 3) => (v === null || v === undefined ? "—" : Number(v).toFixed(d));
  const block = document.createElement("div");
  block.className = "chart-block"; block.id = "ranking-table-block";
  block.innerHTML = `
    <div class="lb-table-head">
      <div><h3>${tissue} vs. rest — top ${rows.length} metabolites</h3></div>
      <div><button class="btn-secondary" id="ranking-dl">Download table (CSV)</button></div>
    </div>
    <div class="lb-table-scroll"><table class="lb-table">
      <thead><tr><th>Rank</th><th>Metabolite</th><th>Score</th><th>Log fold change</th><th>Adj. p-value</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${r.metabolite}</td><td>${fmtN(r.score, 2)}</td><td>${fmtN(r.logfoldchange, 2)}</td><td>${fmtP(r.pval_adj)}</td></tr>`).join("")}</tbody>
    </table></div>`;
  viewContainer.appendChild(block);
  document.getElementById("ranking-dl").addEventListener("click", () => {
    const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const text = [["rank", "metabolite", "score", "log_fold_change", "adj_p_value"], ...rows.map((r, i) => [i + 1, r.metabolite, r.score, r.logfoldchange, r.pval_adj])]
      .map((r) => r.map(esc).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.download = `sFMA_ranking_${tissue}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}

function renderDotplotAll() {
  const { tissue_order, metabolites, scaled_mean } = ANALYSIS.dotplot;
  const trace = {
    type: "heatmap",
    x: metabolites, y: tissue_order, z: scaled_mean,
    colorscale: "Viridis",
    colorbar: { title: { text: "Scaled mean intensity (per metabolite)", side: "right" }, thickness: 13 },
    hovertemplate: "tissue: %{y}<br>metabolite: %{x}<br>scaled mean: %{z:.2f}<extra></extra>",
  };
  const layout = {
    title: { text: "Dotplot — all tissues × all metabolites (dendrogram-ordered rows)", font: { size: 15, color: "#1f2420" } },
    xaxis: { tickangle: -60, tickfont: { size: 9 }, automargin: true },
    yaxis: { tickfont: { size: 11 }, automargin: true },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9",
    font: { color: "#1f2420" },
    margin: { t: 50, b: 160, l: 160, r: 20 },
    height: 480,
    width: Math.max(1400, metabolites.length * 16),
  };
  Plotly.react("chart-dotplot_all", [trace], layout, { responsive: false, displaylogo: false });
}

function renderDotplotMarkers() {
  const { row_order, metabolites, scaled_mean, fraction } = ANALYSIS.dotplot_markers;

  const sizeForFrac = (f) => 3 + f * 14; // smaller overall than before

  const xAll = [], yAll = [], sizeAll = [], colorAll = [], textAll = [];
  row_order.forEach((tissue, ri) => {
    metabolites.forEach((met, ci) => {
      const frac = fraction[ri][ci];
      const scaled = scaled_mean[ri][ci];
      xAll.push(met); yAll.push(tissue);
      sizeAll.push(sizeForFrac(frac));
      colorAll.push(scaled);
      textAll.push(`${tissue}<br>${met}<br>fraction nonzero: ${(frac * 100).toFixed(0)}%<br>scaled mean: ${scaled.toFixed(2)}`);
    });
  });

  const mainTrace = {
    type: "scattergl", mode: "markers",
    x: xAll, y: yAll,
    marker: {
      size: sizeAll,
      color: colorAll,
      colorscale: [[0, "#3b4cc0"], [0.5, "#dddddd"], [1, "#b40426"]],
      colorbar: { title: { text: "Scaled mean intensity", side: "right" }, thickness: 13, x: 1.02 },
      line: { width: 0.5, color: "#ffffff" },
    },
    text: textAll,
    hovertemplate: "%{text}<extra></extra>",
    showlegend: false,
  };

  // Dot-size legend: a few reference dots showing what size = what coverage
  const sizeLegendTraces = [0.25, 0.5, 0.75, 1.0].map((f) => ({
    type: "scattergl", mode: "markers", x: [null], y: [null],
    marker: { size: sizeForFrac(f), color: "#9a9890" },
    name: `${Math.round(f * 100)}% coverage`,
    showlegend: true, hoverinfo: "skip",
  }));

  const layout = {
    // title: { text: "Dotplot — curated tissue markers", font: { size: 15, color: "#1f2420" } },
    xaxis: { type: "category", categoryorder: "array", categoryarray: metabolites, tickangle: -60, tickfont: { size: 9 }, automargin: true },
    // Reversed so the first row_order entry (Muscle) sits at the top
    yaxis: { type: "category", categoryorder: "array", categoryarray: row_order, autorange: "reversed", automargin: true },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9", font: { color: "#1f2420" },
    margin: { t: 20, b: 160, l: 150, r: 190 },
    height: 580,
    legend: { x: 1.1, y: 1, xanchor: "left", title: { text: "Dot size" } },
    showlegend: true,
  };

  Plotly.react("chart-dotplot_markers", [mainTrace, ...sizeLegendTraces], layout, { responsive: true, displaylogo: false });
}


function renderMoran() {
  const { metabolite, columns } = ANALYSIS.moran;
  const iVals = columns.I;
  const top = metabolite.slice(0, 30);
  const topI = iVals.slice(0, 30);
  const trace = {
    type: "bar", orientation: "h",
    y: top, x: topI,
    marker: { color: "rgba(140,29,47,0.55)" },
    hovertemplate: "%{y}<br>Moran's I: %{x:.3f}<extra></extra>",
  };
  const layout = {
    title: { text: "Top 30 metabolites by spatial structure (Moran's I)", font: { size: 15, color: "#1f2420" } },
    xaxis: { title: { text: "Moran's I" } },
    yaxis: { autorange: "reversed", automargin: true, tickfont: { size: 10 } },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9",
    font: { color: "#1f2420" },
    margin: { t: 50, b: 50, l: 180, r: 20 },
    height: 700,
  };
  Plotly.react("chart-moran", [trace], layout, { responsive: true, displaylogo: false });

  // --- table under the plot: Moran's I only ---
  document.getElementById("moran-table-block")?.remove();
  const colNames = ["I"];
  const niceName = (k) => (k === "I" ? "Moran's I" : k);
  const fmt = (v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : typeof v !== "number" ? v : v !== 0 && Math.abs(v) < 0.001 ? v.toExponential(2) : v.toFixed(3));
  const block = document.createElement("div");
  block.className = "chart-block"; block.id = "moran-table-block";
  block.innerHTML = `
    <div class="lb-table-head">
      <div><h3>Top ${top.length} metabolites by Moran's I</h3></div>
      <div><button class="btn-secondary" id="moran-dl">Download table (CSV)</button></div>
    </div>
    <div class="lb-table-scroll"><table class="lb-table">
      <thead><tr><th>Rank</th><th>Metabolite</th>${colNames.map((k) => `<th>${niceName(k)}</th>`).join("")}</tr></thead>
      <tbody>${top.map((m, i) => `<tr><td>${i + 1}</td><td>${m}</td>${colNames.map((k) => `<td>${fmt(columns[k][i])}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`;
  viewContainer.appendChild(block);
  document.getElementById("moran-dl").addEventListener("click", () => {
    const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const text = [["rank", "metabolite", ...colNames], ...top.map((m, i) => [i + 1, m, ...colNames.map((k) => columns[k][i])])]
      .map((r) => r.map(esc).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.download = "sFMA_moran_top30.csv";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}

function renderCorrelation() {
  const { metabolites, matrix, cluster_order } = ANALYSIS.correlation;
  const indexByName = new Map(metabolites.map((m, i) => [m, i]));
  const orderedIdx = cluster_order.map((m) => indexByName.get(m));
  const z = orderedIdx.map((ri) => orderedIdx.map((ci) => matrix[ri][ci]));

  const trace = {
    type: "heatmap",
    x: cluster_order, y: cluster_order, z,
    colorscale: "RdBu", zmid: 0, reversescale: false,
    colorbar: { title: { text: "Spearman correlation", side: "right" }, thickness: 13 },
    hovertemplate: "%{y} × %{x}<br>r = %{z:.2f}<extra></extra>",
  };
  const layout = {
    title: { text: "Metabolite co-abundance correlation (clustered)", font: { size: 15, color: "#1f2420" } },
    xaxis: { tickangle: -60, tickfont: { size: 8 }, automargin: true },
    yaxis: { tickfont: { size: 8 }, automargin: true },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9",
    font: { color: "#1f2420" },
    margin: { t: 50, b: 170, l: 170, r: 20 },
    height: Math.max(850, cluster_order.length * 12),
    width: Math.max(1100, cluster_order.length * 12),
  };
  Plotly.react("chart-correlation", [trace], layout, { responsive: false, displaylogo: false });
}

function renderNhood() {
  const { tissue_order, zscore } = ANALYSIS.nhood;
  const trace = {
    type: "heatmap",
    x: tissue_order, y: tissue_order, z: zscore,
    colorscale: "RdBu", zmid: 0, reversescale: false, zmin:-100, zmax:100,
    colorbar: { title: { text: "Enrichment z-score", side: "right" }, thickness: 13 },
    hovertemplate: "%{y} × %{x}<br>z = %{z:.1f}<extra></extra>",
  };
  const layout = {
    title: { text: "Spatial neighborhood enrichment", font: { size: 15, color: "#1f2420" } },
    xaxis: { tickangle: -45, automargin: true },
    yaxis: { automargin: true },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9",
    font: { color: "#1f2420" },
    margin: { t: 50, b: 120, l: 140, r: 20 },
    height: 560,
  };
  Plotly.react("chart-nhood", [trace], layout, { responsive: true, displaylogo: false });
}
// ---------------------------------------------------------------------
// Single Metabolite: UMAP (shared 45k-point sample) / Spatial (68 flies,
// full resolution) / Boxplot (per-fly replicate means + ANOVA)
// ---------------------------------------------------------------------

// Small Viridis approximation for continuous coloring on <canvas> (the
// gallery thumbnails are plain canvas, not Plotly, so they need their own
// colormap — these stops are a close visual match to Plotly's Viridis).
// Safe percentile (never spreads a huge array into Math.max/min — that
// silently crashes past ~100k elements, which was exactly the Spatial bug).
function percentile(arr, p) {
  const sorted = Array.from(arr).sort((a, b) => a - b);
  const idx = Math.max(0, Math.floor((p / 100) * (sorted.length - 1)));
  return sorted[idx];
}

const MAGMA_STOPS = [
  [0.00, [0, 0, 4]],
  [0.25, [81, 18, 124]],
  [0.50, [183, 55, 121]],
  [0.75, [252, 137, 97]],
  [1.00, [252, 253, 191]],
];
function magmaColor(t) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 0; i < MAGMA_STOPS.length - 1; i++) {
    const [t0, c0] = MAGMA_STOPS[i];
    const [t1, c1] = MAGMA_STOPS[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0);
      const r = Math.round(c0[0] + f * (c1[0] - c0[0]));
      const g = Math.round(c0[1] + f * (c1[1] - c0[1]));
      const b = Math.round(c0[2] + f * (c1[2] - c0[2]));
      return `rgb(${r},${g},${b})`;
    }
  }
  return "rgb(252,253,191)";
}

async function fetchUmapSampleOnce() {
  if (UMAP_SAMPLE) return UMAP_SAMPLE;
  const res = await fetch("data/analysis/umap_sample_coords.json");
  UMAP_SAMPLE = await res.json();
  return UMAP_SAMPLE;
}

async function fetchSingleMetabolite(met) {
  if (smCache[met]) return smCache[met];
  const fname = ANALYSIS.single_metabolite_index[met];
  const res = await fetch(`data/analysis/single_metabolite/${fname}`);
  const payload = await res.json();
  smCache[met] = payload;
  return payload;
}

async function renderSingleMetabolite() {
  const met = smMetSelect.value;
  if (!met) return;
  const mode = document.querySelector('input[name="sm-mode"]:checked').value;
  const container = document.getElementById("chart-single_metabolite");
  container.innerHTML = `<p style="padding:20px;color:var(--ink-dim)">Loading ${met}…</p>`;

  const [coords, payload] = await Promise.all([fetchUmapSampleOnce(), fetchSingleMetabolite(met)]);
  container.innerHTML = "";

  if (mode === "umap") renderSmUmap(container, met, coords, payload);
  else if (mode === "spatial") renderSmSpatial(container, met, payload);
  else renderSmBoxplot(container, met, payload);
}

function renderSmUmap(container, met, coords, payload) {
  const div = document.createElement("div");
  div.className = "umap-center";
  const inner = document.createElement("div");
  div.appendChild(inner);
  container.appendChild(div);

  const values = payload.umap_values;
  const zmax = percentile(values, 98); // was raw max — a few outlier pixels were blowing out the whole scale

  const trace = {
    type: "scattergl", mode: "markers",
    x: coords.x, y: coords.y,
    marker: {
      size: 1, color: values, colorscale: "Magma", cmin: 0, cmax: zmax,
      colorbar: { title: { text: "Normalized intensity", side: "right" }, thickness: 13 },
    },
    hoverinfo: "skip",
  };
  const layout = {
    title: { text: met, font: { size: 14, color: "#1f2420" } },
    xaxis: { visible: false, scaleanchor: "y", constrain: "domain" },
    yaxis: { visible: false },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9", font: { color: "#1f2420" },
    width: 620, height: 560,
    margin: { t: 50, b: 20, l: 20, r: 90 },
  };
  Plotly.newPlot(inner, [trace], layout, { responsive: false, displaylogo: false });
}

function renderSmSpatial(container, met, payload) {
  const note = document.createElement("p");
  note.style.cssText = "font-size:13px;color:var(--ink-dim);margin:0 0 10px";
  note.textContent = met;
  container.appendChild(note);

  const grid = document.createElement("div");
  grid.className = "gallery-grid";
  container.appendChild(grid);

  const { flies } = ANALYSIS.tissue_gallery; // reuse x/y
  const allVals = Object.values(payload.gallery_values).flat();
  const globalMax = percentile(allVals, 98); // was Math.max(...allVals) — crashed on ~238k elements

  flies.forEach((fly) => {
    const wrap = document.createElement("div");
    wrap.className = "gallery-item";
    const canvas = document.createElement("canvas");
    canvas.width = 220; canvas.height = 140;
    wrap.appendChild(canvas);
    const label = document.createElement("div");
    label.className = "gallery-label";
    label.textContent = fly.label;
    wrap.appendChild(label);
    grid.appendChild(wrap);

    const values = payload.gallery_values[fly.label];
    drawContinuousThumbnail(canvas, fly.x, fly.y, values, globalMax);
  });
}

function drawContinuousThumbnail(canvas, xs, ys, values, globalMax) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const rangeX = (maxX - minX) || 1, rangeY = (maxY - minY) || 1;
  const pad = 6;
  const scale = Math.min((canvas.width - pad * 2) / rangeX, (canvas.height - pad * 2) / rangeY);
  const offX = (canvas.width - rangeX * scale) / 2;
  const offY = (canvas.height - rangeY * scale) / 2;
  const cell = Math.max(1, scale);

  for (let i = 0; i < xs.length; i++) {
    const t = globalMax > 0 ? values[i] / globalMax : 0;
    ctx.fillStyle = magmaColor(t);
    ctx.fillRect(offX + (xs[i] - minX) * scale, offY + (ys[i] - minY) * scale, cell, cell);
  }
}

function renderSmBoxplot(container, met, payload) {
  // Reuse the SAME tissue color scheme as everywhere else (Tissue Annotation,
  // Explore's tissue map/violin), for a consistent look across the whole site.
  const colorOrder = ANALYSIS.tissue_gallery.tissue_order;
  const colorList = ANALYSIS.tissue_gallery.tissue_colors;
  const colorFor = (t) => colorList[colorOrder.indexOf(t)] || "#8C1D2F";

  const sortToggle = document.getElementById("sm-sort-toggle");
  let tissues = Object.keys(payload.replicate_means);
  if (sortToggle && sortToggle.checked) {
    tissues.sort((a, b) => payload.summary[b].mean - payload.summary[a].mean);
  } else {
    tissues.sort(); // alphabetical, matching the original notebook function
  }

  const div = document.createElement("div");
  container.appendChild(div);

  const traces = tissues.map((t) => {
    const color = colorFor(t);
    return {
      type: "box",
      y: payload.replicate_means[t].map((r) => r.mean),
      x: new Array(payload.replicate_means[t].length).fill(t),
      name: t,
      boxpoints: "all", jitter: 0.5, pointpos: 0,
      marker: { size: 4, color },
      line: { color },
      // fillcolor: color,
      fillcolor: "rgba(0, 0, 0, 0)",
      showlegend: false,
    };
  });

  const anovaText = payload.anova_p !== null && payload.anova_p !== undefined
    ? `ANOVA p = ${payload.anova_p < 0.001 ? payload.anova_p.toExponential(2) : payload.anova_p.toFixed(3)}`
    : "";

  const layout = {
    title: { text: `${met}${anovaText ? " — " + anovaText : ""}`, font: { size: 14, color: "#1f2420" } },
    xaxis: { categoryorder: "array", categoryarray: tissues, tickangle: -45, automargin: true },
    yaxis: { title: { text: "normalized intensity" } },
    paper_bgcolor: "#fffdf9", plot_bgcolor: "#fffdf9", font: { color: "#1f2420" },
    height: 480, margin: { t: 60, b: 120, l: 60, r: 20 },
  };
  Plotly.newPlot(div, traces, layout, { responsive: true, displaylogo: false });

  const table = document.createElement("table");
  table.id = "sm-summary-table";
  table.innerHTML = `<thead><tr><th>Tissue</th><th>Mean</th><th>Median</th><th>Std</th><th>N flies</th></tr></thead>`;
  const tbody = document.createElement("tbody");
  tissues
    .slice()
    .sort((a, b) => payload.summary[b].mean - payload.summary[a].mean)
    .forEach((t) => {
      const s = payload.summary[t];
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${t}</td><td>${s.mean}</td><td>${s.median}</td><td>${s.std}</td><td>${s.n}</td>`;
      tbody.appendChild(tr);
    });
  table.appendChild(tbody);
  const tableWrap = document.createElement("div");
  tableWrap.style.marginTop = "16px";
  tableWrap.appendChild(table);
  container.appendChild(tableWrap);
}