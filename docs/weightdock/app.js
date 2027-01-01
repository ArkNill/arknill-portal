import { buildDeepLinksWithConfig,                      } from "./core/deeplinks-core.js";
import { createSyntheticDemoModels } from "./core/demo-model.js";
import { diffModels } from "./core/diff.js";
import { lintModelWithPacks } from "./core/linter-core.js";
import {
  baseNameOnly,
  parseGgufReader,
  parseHeadersJsonObject,
  parseHfVirtualDir,
  parseSafetensorsReader,
                  
                      
                  
} from "./core/parser-core.js";
import { compileRegexSafe, estimateVramBudget, RECIPE_PRESETS, simulateRecipe } from "./core/recipe.js";
import {
  compareBaselineSnapshots,
  parseAndValidateBaselineSnapshot,
  validateSmokeReport,
} from "./core/smoke-core.js";
import { buildTensorMapGrid } from "./core/topology.js";
             
              
             
              
              
                  
           
                        
              
             
                
                    

                          
               
              
                   
                
 

                          
                   
                           
                          
                        
                            
                                          
                         
                         
                                    
                               
 

                             
                         
                                    
                               
 

                          
                
                                  
 

function esc(s         )         {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHttpUrl(raw         )         {
  const s = String(raw ?? "").trim();
  if (/^https?:\/\//i.test(s) || s.startsWith("/")) return s;
  return "#";
}

function fmtGiB(bytes        )         {
  return (bytes / 1024 ** 3).toFixed(2) + " GiB";
}

function fmtMiB(bytes        )         {
  return (bytes / 1024 ** 2).toFixed(1) + " MiB";
}

function fmtParams(n        )         {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(n);
}

function makeEl(tag        , text                , cls         )              {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

/**
 * Browser zero-copy File.prototype.slice() ByteReader.
 * Never reads weight payloads; slices only header bytes on demand.
 */
class BrowserFileByteReader                       {
                   file      ;
           size        ;

  constructor(file      ) {
    this.file = file;
    this.size = file.size;
  }

  async readSlice(offset        , length        )                      {
    const end = Math.min(this.size, offset + length);
    const ab = await this.file.slice(offset, end).arrayBuffer();
    return new Uint8Array(ab);
  }
}

function createBrowserVirtualDir(dirName        , fileMap                   )             {
  return {
    name: baseNameOnly(dirName),
    async listFiles()                    {
      return [...fileMap.keys()].sort();
    },
    async openReader(relPath        )                      {
      const f = fileMap.get(relPath);
      if (!f) throw new Error(`File not found in bundle: ${baseNameOnly(relPath)}`);
      return new BrowserFileByteReader(f);
    },
    async readText(relPath        )                  {
      const f = fileMap.get(relPath);
      if (!f) throw new Error(`File not found in bundle: ${baseNameOnly(relPath)}`);
      return await f.text();
    },
  };
}

const HF_BUNDLE_NAMES = new Set([
  "config.json",
  "adapter_config.json",
  "tokenizer_config.json",
  "chat_template.jinja",
  "model.safetensors.index.json",
]);

function normalizeExportedModel(raw             )              {
  // Normalize compact exported tensors (where sha may be under `sha` instead of `payloadSha256`)
  const tensors               = (raw.tensors ?? []).map((t) => {
    const rec = t                                 ;
    return {
      ...rec,
      payloadSha256: rec.payloadSha256 ?? rec.sha,
    };
  });
  return {
    ...raw,
    sourceName: baseNameOnly(raw.sourceName || raw.id),
    tensors,
  };
}

                         
                  
                       
               
                                                                     
                                                                                                                     
 

async function readAllDirectoryEntries(entry               , prefix = "")                                              {
  const out                                     = [];
  if (entry.isFile && entry.file) {
    const f = await new Promise      ((resolve, reject) => entry.file (resolve, reject));
    out.push({ rel: prefix ? `${prefix}/${entry.name}` : entry.name, file: f });
    return out;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // Chromium returns at most 100 entries per readEntries() call — loop until empty.
    while (true) {
      const batch = await new Promise                 ((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch || batch.length === 0) break;
      for (const child of batch) {
        const subPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        const sub = await readAllDirectoryEntries(child, subPrefix);
        out.push(...sub);
      }
    }
  }
  return out;
}

export function initWeightdockApp()       {
  const dataEl = document.getElementById("preflight-data");
  const boot                 = dataEl?.textContent ? (JSON.parse(dataEl.textContent)                  ) : {};
  const globalRules = (globalThis                                                ).__WEIGHTDOCK_RULES__ ?? {};

  const rulePacks             = boot.rulePacks ?? globalRules.rulePacks ?? [];
  const deepLinksConfig                              = boot.deepLinksConfig ?? globalRules.deepLinksConfig;
  const directory                   = boot.directory ?? globalRules.directory ?? [];

  const initialModels =
    Array.isArray(boot.models) && boot.models.length > 0
      ? boot.models.map(normalizeExportedModel)
      : createSyntheticDemoModels();
  const isDemoBoot = !Array.isArray(boot.models) || boot.models.length === 0;

  const state   
                          
                  
                      
                                                         
                                    
                                
                                   
    = {
    models: initialModels.slice(),
    armId: boot.initialArmId && initialModels.some((m) => m.id === boot.initialArmId)
      ? boot.initialArmId
      : initialModels[0]?.id ?? "",
    compareId: boot.initialCompareId && initialModels.some((m) => m.id === boot.initialCompareId)
      ? boot.initialCompareId
      : initialModels.length > 1
        ? initialModels[1].id
        : "",
    selectedCell: null,
    smokeReport: boot.initialSmokeReport ?? null,
    baselines: [],
    recipeRules: RECIPE_PRESETS["protect-gdn"].map((r) => ({ ...r })),
  };

  const setStatusChip = (text        , cls                                     = "info")       => {
    const chip = document.getElementById("loadStatusChip");
    if (!chip) return;
    chip.textContent = text;
    chip.className = `pill ${cls}`;
  };

  if (isDemoBoot) {
    setStatusChip("Synthetic Demo Loaded — Drop your own GGUF / Safetensors / HF Folder", "info");
  } else {
    setStatusChip(`${state.models.length} model(s) loaded`, "pass");
  }

  const getModel = (id        )                          => state.models.find((m) => m.id === id);

  const upsertModel = (model             )       => {
    const idx = state.models.findIndex((m) => m.id === model.id);
    if (idx >= 0) state.models[idx] = model;
    else state.models.push(model);
    state.armId = model.id;
  };

  const getDeepLinks = (m             )                     => {
    const existing = (m                                             ).deepLinks;
    if (existing) return existing;
    if (!deepLinksConfig) return null;
    return buildDeepLinksWithConfig(m, deepLinksConfig);
  };

  const activateTab = (tabName        )       => {
    document.querySelectorAll             (".tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });
    document.querySelectorAll             (".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${tabName}`);
    });
  };

  const populateSelects = ()       => {
    const armSel = document.getElementById("armSelect")                     ;
    const cmpSel = document.getElementById("compareSelect")                     ;
    armSel.innerHTML = state.models
      .map((m) => `<option value="${esc(m.id)}">${esc(m.label)} (${fmtGiB(m.totalBytes)})</option>`)
      .join("");
    cmpSel.innerHTML =
      `<option value="">— None —</option>` +
      state.models.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join("");
    if (state.armId) armSel.value = state.armId;
    cmpSel.value = state.compareId || "";
  };

  const parseHwPreset = ()                                           => {
    const val = (document.getElementById("hwPreset")                     ).value;
    if (val === "128-uma") return { gpuVramGib: [128], isUma: true };
    return { gpuVramGib: val.split(",").map(Number), isUma: false };
  };

  const readLintOptions = ()              => {
    const hw = parseHwPreset();
    const otPatterns = state.recipeRules
      .filter((r) => r.mode === "offload" && r.pattern.trim().length > 0)
      .map((r) => `${r.pattern}=${r.targetType}`);
    const mergeDt = (document.getElementById("lintMergeDt")                     ).value;
    return {
      engine: (document.getElementById("lintEngine")                     ).value,
      kvCacheType: (document.getElementById("lintKv")                     ).value,
      targetSm: Number((document.getElementById("lintSm")                     ).value),
      backend: (document.getElementById("lintBackend")                     ).value                          ,
      flashAttention: (document.getElementById("lintFa")                     ).value === "true",
      jinjaFlag: (document.getElementById("lintJinja")                     ).value === "true",
      mergeBaseDtype: mergeDt || undefined,
      repeatPenalty: Number((document.getElementById("lintRepeat")                    ).value),
      gpuVramGib: hw.gpuVramGib,
      gpuCount: hw.gpuVramGib.length,
      isUma: hw.isUma,
      contextLength: Number((document.getElementById("vramCtx")                     ).value),
      parallelSlots: Math.max(1, Number((document.getElementById("vramSlots")                    ).value) || 1),
      otPatterns,
    };
  };

  const renderDrawer = (m             , cmp                         , grid               )       => {
    const drawer = document.getElementById("inspectorDrawer") ;
    if (!state.selectedCell) {
      drawer.innerHTML =
        `<h3>Tensor Cell Inspector</h3>` +
        `<p style="color:var(--muted)">Click any cell in the 2D Layer × Module grid to inspect tensor shapes, exact GGML byte footprints, payload SHA diffs, and one-click protection/offload rules.</p>`;
      return;
    }
    const row = grid.rows.find((r) => r.layer === state.selectedCell .layer);
    const cell = row ? row.cells[state.selectedCell.role] : undefined;
    if (!row || !cell) {
      drawer.innerHTML = `<h3>Tensor Cell Inspector</h3><p style="color:var(--muted)">Selected cell is empty in this model.</p>`;
      return;
    }
    const cmpMap = new Map((cmp?.tensors ?? []).map((t) => [t.name, t]));
    const cellTensors = m.tensors.filter((t) => t.layer === cell.layer && t.role === cell.role);
    const links = getDeepLinks(m);
    const layerUrl =
      cell.layer >= 0 && links ? links.layerUrlTemplate.replace("{layer}", String(cell.layer)) : null;

    let html =
      `<h3>${esc(row.label)} · ${esc(cell.role.toUpperCase())}</h3>` +
      `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">` +
      `<span class="pill">${cell.tensorCount} tensors</span>` +
      `<span class="pill">${fmtMiB(cell.totalBytes)}</span>` +
      `<span class="pill">${cell.effectiveBpw.toFixed(2)} bpw</span>` +
      `<span class="pill">${cell.paramSharePct.toFixed(2)}% params</span>` +
      (layerUrl ? `<a class="pill info" target="_blank" rel="noopener noreferrer" href="${esc(safeHttpUrl(layerUrl))}">Layer X-Ray ↗</a>` : "") +
      `</div>` +
      `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">` +
      `<button class="small primary" id="btnProtectCell">Protect Cell → Q8_0</button>` +
      `<button class="small" id="btnOffloadCell">Offload Cell → CPU (-ot)</button>` +
      `</div><div class="drawer-list">`;

    for (const t of cellTensors) {
      const ct = cmpMap.get(t.name);
      const diffNote =
        ct && (ct.dtype !== t.dtype || (ct.payloadSha256 && t.payloadSha256 && ct.payloadSha256 !== t.payloadSha256))
          ? `<span class="pill error">vs ${esc(cmp .id)}: ${esc(ct.dtype)}${ct.payloadSha256 && t.payloadSha256 && ct.payloadSha256 !== t.payloadSha256 ? " (SHA ≠)" : ""}</span>`
          : "";
      const shapeText = Array.isArray(t.shape) ? t.shape.map((d) => String(d)).join("×") : "";
      html +=
        `<div class="t-item">` +
        `<div class="t-item-head"><span>${esc(t.name)}</span><span class="pill">${esc(t.dtype)}</span></div>` +
        `<div class="t-item-meta"><span>shape=[${esc(shapeText)}]</span><span>${fmtMiB(t.bytes)}</span><span>${t.bpw.toFixed(2)} bpw</span>` +
        (t.payloadSha256 ? `<span>sha=${esc(t.payloadSha256.slice(0, 12))}</span>` : "") +
        diffNote +
        `</div></div>`;
    }
    html += `</div>`;
    drawer.innerHTML = html;

    const escapeRx = (s        ) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cellPattern = cellTensors.map((t) => escapeRx(t.name)).join("|");
    document.getElementById("btnProtectCell") .onclick = () => {
      state.recipeRules.push({ pattern: cellPattern, targetType: "Q8_0", mode: "quant" });
      renderAll();
    };
    document.getElementById("btnOffloadCell") .onclick = () => {
      state.recipeRules.push({ pattern: cellPattern, targetType: "CPU", mode: "offload" });
      renderAll();
    };
  };

  const renderSmokeCliCommand = ()       => {
    const url = ((document.getElementById("smokeUrl")                    )?.value || "http://127.0.0.1:8080").trim();
    const cmp = ((document.getElementById("smokeCompareUrl")                    )?.value || "").trim();
    const mdl = ((document.getElementById("smokeModel")                    )?.value || "").trim();
    const parts = ["npx weightdock smoke", `--url ${url || "http://127.0.0.1:8080"}`];
    if (cmp) parts.push(`--compare-url ${cmp}`);
    if (mdl) parts.push(`--model ${mdl}`);
    parts.push("--json > smoke.json");
    const pre = document.getElementById("smokeCliPreview");
    if (pre) pre.textContent = parts.join(" ");
  };

  const renderSmokePanel = ()       => {
    renderSmokeCliCommand();
    const noteEl = document.getElementById("smokeModeNote") ;
    const btn = document.getElementById("btnRunSmoke")                     ;
    const helperEl = document.getElementById("smokeStaticHelper") ;
    const bqEl = document.getElementById("baselineQueueStatus") ;

    if (!boot.liveServerMode) {
      noteEl.textContent =
        "Static web / offline HTML mode: browser CORS & Private Network Access block direct fetches to http://127.0.0.1 inference servers. Run the 1-line zero-dependency CLI below, then drop smoke.json (or two baseline.json snapshots for offline JSD_LB/KL parity).";
      btn.disabled = true;
      btn.style.opacity = "0.5";
      helperEl.style.display = "block";
    } else {
      noteEl.textContent =
        "Live localhost server mode active (POST /api/smoke enforces loopback-only SSRF & CSRF guards). You can also drop saved smoke.json or baseline.json snapshots.";
      btn.disabled = false;
      btn.style.opacity = "1";
      helperEl.style.display = "block";
    }

    if (state.baselines.length === 1) {
      bqEl.textContent = `Loaded baseline #1: '${state.baselines[0].label}'. Drop a 2nd baseline.json snapshot to compute offline JSD_LB / KL parity.`;
    } else if (state.baselines.length >= 2) {
      const a = state.baselines[state.baselines.length - 2];
      const b = state.baselines[state.baselines.length - 1];
      bqEl.textContent = `Comparing offline baselines: '${a.label}' vs '${b.label}'. Drop another baseline.json to compare again.`;
    } else {
      bqEl.textContent = "";
    }

    const badgesEl = document.getElementById("smokeSummaryBadges") ;
    const hostEl = document.getElementById("smokeResultsHost") ;
    badgesEl.replaceChildren();
    hostEl.replaceChildren();
    const rep = state.smokeReport;
    if (!rep || !rep.summary || !Array.isArray(rep.checks)) {
      badgesEl.appendChild(makeEl("span", "No report loaded", "pill"));
      const empty = makeEl("div", "No edge-smoke report attached yet. Drop a smoke.json report or two baseline.json snapshots.");
      empty.style.fontSize = "12px";
      empty.style.color = "var(--muted)";
      hostEl.appendChild(empty);
      return;
    }

    const statusText = String(rep.summary.status || "UNKNOWN");
    const stCls = statusText === "FAIL" ? "error" : statusText === "WARN" ? "warn" : "pass";
    badgesEl.appendChild(makeEl("span", statusText, "pill " + stCls));
    badgesEl.appendChild(makeEl("span", "PASS: " + Number(rep.summary.passes || 0), "pill"));
    badgesEl.appendChild(makeEl("span", "WARN: " + Number(rep.summary.warns || 0), "pill"));
    badgesEl.appendChild(makeEl("span", "FAIL: " + Number(rep.summary.fails || 0), "pill"));
    badgesEl.appendChild(makeEl("span", "SKIP: " + Number(rep.summary.skips || 0), "pill"));
    badgesEl.appendChild(
      makeEl("span", rep.compareUrl ? `${rep.targetUrl} vs ${rep.compareUrl}` : String(rep.targetUrl || ""), "pill mono"),
    );

    const tbl = makeEl("table", null, "data-tbl");
    const thead = document.createElement("thead");
    const htr = document.createElement("tr");
    ["Status", "Canary", "Latency", "Finding & Remediation"].forEach((h) => htr.appendChild(makeEl("th", h)));
    thead.appendChild(htr);
    tbl.appendChild(thead);
    const tbody = document.createElement("tbody");
    for (const c of rep.checks) {
      const tr = document.createElement("tr");
      const tdSt = document.createElement("td");
      const st = String(c.status || "");
      const cls = st === "FAIL" ? "error" : st === "WARN" ? "warn" : st === "PASS" ? "pass" : "";
      tdSt.appendChild(makeEl("span", st, "pill " + cls));
      tr.appendChild(tdSt);
      tr.appendChild(makeEl("td", String(c.id || ""), "mono"));
      tr.appendChild(makeEl("td", Number(c.latencyMs || 0) + " ms", "mono"));
      const tdMsg = document.createElement("td");
      tdMsg.appendChild(makeEl("div", String(c.message || "")));
      if (c.fix) {
        const fixDiv = makeEl("div", "Fix: " + String(c.fix));
        fixDiv.style.fontSize = "11px";
        fixDiv.style.color = "var(--muted)";
        fixDiv.style.marginTop = "3px";
        tdMsg.appendChild(fixDiv);
      }
      tr.appendChild(tdMsg);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    hostEl.appendChild(tbl);

    if (rep.parity && Array.isArray(rep.parity.perPrompt) && rep.parity.perPrompt.length > 0) {
      const hdr = makeEl(
        "h3",
        `Same-Engine Parity (mean JSD_LB=${Number(rep.parity.meanJsdLb || 0).toFixed(6)} nats, max=${Number(rep.parity.maxJsdLb || 0).toFixed(6)}, Top-1=${Number(rep.parity.top1AgreementPct || 0)}%)`,
      );
      hdr.style.marginTop = "14px";
      hdr.style.fontSize = "13px";
      hostEl.appendChild(hdr);
      const ptbl = makeEl("table", null, "data-tbl");
      const phead = document.createElement("thead");
      const phtr = document.createElement("tr");
      ["Prompt", "Top-1 A → B", "JSD_LB (nats)", "KL(P||Q)", "KL(Q||P)", "Mass A / B"].forEach((h) =>
        phtr.appendChild(makeEl("th", h)),
      );
      phead.appendChild(phtr);
      ptbl.appendChild(phead);
      const pbody = document.createElement("tbody");
      for (const p of rep.parity.perPrompt) {
        const tr = document.createElement("tr");
        tr.appendChild(makeEl("td", String(p.promptId || ""), "mono"));
        tr.appendChild(makeEl("td", `${p.top1A || ""} → ${p.top1B || ""}${p.top1Match ? " ✓" : " ✗"}`, "mono"));
        tr.appendChild(makeEl("td", Number(p.jsdLb || 0).toFixed(6), "mono"));
        tr.appendChild(makeEl("td", Number(p.klPQ || 0).toFixed(6), "mono"));
        tr.appendChild(makeEl("td", Number(p.klQP || 0).toFixed(6), "mono"));
        tr.appendChild(makeEl("td", `${Number(p.massA || 0).toFixed(4)} / ${Number(p.massB || 0).toFixed(4)}`, "mono"));
        pbody.appendChild(tr);
      }
      ptbl.appendChild(pbody);
      hostEl.appendChild(ptbl);
    }
  };

  const renderAll = ()       => {
    const m = getModel(state.armId) ?? state.models[0];
    if (!m) return;
    state.armId = m.id;
    const cmp = state.compareId && state.compareId !== m.id ? getModel(state.compareId) : undefined;
    const grid = buildTensorMapGrid(m);
    const diff                    = cmp ? diffModels(m, cmp) : null;
    const sim = simulateRecipe(m, state.recipeRules, { inputModelName: m.sourceName });
    const lintOpts = readLintOptions();
    const lintRep = lintModelWithPacks(m, rulePacks, lintOpts, "bundled rules");
    const hw = parseHwPreset();
    const vram = estimateVramBudget({
      model: m,
      gpuWeightBytes: sim.gpuWeightBytes,
      cpuOffloadBytes: sim.cpuOffloadBytes,
      contextLength: Number((document.getElementById("vramCtx")                     ).value),
      parallelSlots: Math.max(1, Number((document.getElementById("vramSlots")                    ).value) || 1),
      kvCacheType: (document.getElementById("vramKv")                     ).value,
      gpuCount: hw.gpuVramGib.length,
      gpuVramGib: hw.gpuVramGib,
      isUma: hw.isUma,
    });

    // KPI Row
    const errN = lintRep.summary.errors;
    const warnN = lintRep.summary.warns;
    const passN = lintRep.summary.passes;
    const statusCls = errN > 0 ? "error" : warnN > 0 ? "warn" : "pass";
    document.getElementById("kpiRow") .innerHTML =
      `<div class="kpi"><div class="kpi-label">Model / Format</div><div class="kpi-val">${esc(m.id)}</div><div class="kpi-sub">${esc(m.sourceFormat)} · ${esc(m.metadata.architecture || "unknown")}</div></div>` +
      `<div class="kpi"><div class="kpi-label">Parameters / Tensors</div><div class="kpi-val">${fmtParams(m.totalParams)}</div><div class="kpi-sub">${m.tensors.length} tensors · ${grid.totalLayers} layers</div></div>` +
      `<div class="kpi"><div class="kpi-label">Footprint / Eff. BPW</div><div class="kpi-val">${fmtGiB(m.totalBytes)}</div><div class="kpi-sub">${m.effectiveBpw.toFixed(2)} bpw (recipe → ${sim.projectedBpw.toFixed(2)} bpw)</div></div>` +
      `<div class="kpi"><div class="kpi-label">Preflight Status</div><div class="kpi-val"><span class="pill ${statusCls}">${lintRep.summary.status}</span></div><div class="kpi-sub">${errN} error · ${warnN} warn · ${passN} pass</div></div>` +
      `<div class="kpi"><div class="kpi-label">VRAM Estimate</div><div class="kpi-val" style="color:${vram.fits ? "var(--pass)" : "var(--err)"}">${vram.totalGpuRequiredGib.toFixed(2)} / ${vram.totalGpuCapacityGib.toFixed(0)} GiB</div><div class="kpi-sub">KV ${vram.kvCacheGib.toFixed(2)}G · Rec ${vram.recurrentStateGib.toFixed(2)}G (${vram.utilizationPct.toFixed(0)}%)</div></div>`;

    // Deep-links
    const dl = getDeepLinks(m);
    document.getElementById("deepLinkBar") .innerHTML = dl
      ? `<strong style="color:var(--muted)">Public Architecture &amp; Ark Deep-Links:</strong>` +
        `<a class="pill info" target="_blank" rel="noopener noreferrer" href="${esc(safeHttpUrl(dl.workbenchQuants))}">Model Ark Quants ↗</a>` +
        `<a class="pill info" target="_blank" rel="noopener noreferrer" href="${esc(safeHttpUrl(dl.workbenchBlueprint))}">Blueprint ↗</a>` +
        `<a class="pill info" target="_blank" rel="noopener noreferrer" href="${esc(safeHttpUrl(dl.atlasArch))}">Atlas Architecture ↗</a>` +
        `<a class="pill info" target="_blank" rel="noopener noreferrer" href="${esc(safeHttpUrl(dl.atlasMech))}">Attention Mechanism ↗</a>` +
        `<a class="pill info" target="_blank" rel="noopener noreferrer" href="${esc(safeHttpUrl(dl.xrayModel))}">Layer X-Ray ↗</a>` +
        `<a class="pill info" target="_blank" rel="noopener noreferrer" href="${esc(safeHttpUrl(dl.chronicleEntity))}">Chronicle ↗</a>`
      : `<span style="color:var(--muted)">Zero-copy local model loaded (${esc(m.sourceName)}).</span>`;

    // Render 2D Tensor-Map
    const showDiff = (document.getElementById("chkShowDiffOverlay")                    ).checked;
    const showRec = (document.getElementById("chkShowRecipeOverlay")                    ).checked;
    const diffNames = new Set((diff?.entries ?? []).map((e) => e.name));
    const recipeMatchedNames = new Set        ();
    if (showRec) {
      for (const r of state.recipeRules) {
        const { regex: rx } = compileRegexSafe(r.pattern);
        if (!rx) continue;
        for (const t of m.tensors) {
          if (rx.test(t.name)) recipeMatchedNames.add(t.name);
        }
      }
    }

    let tHtml = `<table class="tmap"><thead><tr><th>Layer</th>${grid.columns.map((c) => `<th>${esc(c.toUpperCase())}</th>`).join("")}</tr></thead><tbody>`;
    for (const row of grid.rows) {
      tHtml += `<tr><td class="row-hdr">${esc(row.label)}<span class="kind-tag kind-${esc(row.kind)}">${esc(row.kind.replace("_", " "))}</span></td>`;
      for (const col of grid.columns) {
        const cell = row.cells[col];
        if (!cell) {
          tHtml += `<td class="empty-cell">·</td>`;
          continue;
        }
        const hitDiff = showDiff && cell.tensors.some((tn) => diffNames.has(tn));
        const hitRec = showRec && cell.tensors.some((tn) => recipeMatchedNames.has(tn));
        const isSel =
          state.selectedCell && state.selectedCell.layer === row.layer && state.selectedCell.role === col;
        tHtml +=
          `<td><button class="cell-btn tier-${esc(cell.worstTier)}${hitDiff ? " diff-hit" : ""}${hitRec ? " recipe-hit" : ""}${isSel ? " selected" : ""}" data-layer="${row.layer}" data-role="${esc(col)}" title="${cell.tensorCount} tensors · ${fmtMiB(cell.totalBytes)} · ${cell.effectiveBpw.toFixed(2)} bpw">` +
          `<span>${esc(cell.dominantDtype)}</span><small>${cell.tensorCount}t · ${cell.effectiveBpw.toFixed(1)}b</small></button></td>`;
      }
      tHtml += `</tr>`;
    }
    tHtml += `</tbody></table>`;
    const mapHost = document.getElementById("tensorMapHost") ;
    mapHost.innerHTML = tHtml;
    mapHost.querySelectorAll                   (".cell-btn").forEach((btn) => {
      btn.onclick = () => {
        state.selectedCell = { layer: Number(btn.dataset.layer), role: btn.dataset.role || "" };
        renderAll();
      };
    });
    renderDrawer(m, cmp, grid);

    // Render Linter (Full YAML Rule Engine SSOT)
    document.getElementById("lintSummaryBar") .innerHTML =
      `<span class="pill error">Errors: ${errN}</span>` +
      `<span class="pill warn">Warnings: ${warnN}</span>` +
      `<span class="pill info">Info: ${lintRep.summary.infos}</span>` +
      `<span class="pill pass">Pass: ${passN}</span>` +
      `<span class="pill">Engine: ${esc(lintRep.engine)}</span>` +
      `<span class="pill">Packs: ${rulePacks.length} (${rulePacks.reduce((a, p) => a + p.rules.length, 0)} rules)</span>`;

    document.getElementById("lintFindingsHost") .innerHTML = lintRep.findings
      .map(
        (f) =>
          `<div class="finding ${esc(f.severity)}"><div class="finding-top"><span class="pill ${esc(f.severity)}">${esc(f.severity.toUpperCase())}</span>` +
          `<span class="mono">${esc(f.ruleId)}</span><span class="pill">${esc(f.area)}</span><span>${esc(f.title)}</span></div>` +
          `<div class="finding-msg">${esc(f.message)}</div>` +
          `<div class="finding-fix">Fix: ${esc(f.fix)}</div>` +
          (f.affectedSamples && f.affectedSamples.length > 0
            ? `<div class="samples">${f.affectedSamples.map((s) => `<span class="sample-chip">${esc(s)}</span>`).join("")}</div>`
            : "") +
          `</div>`,
      )
      .join("");

    // Render Recipe Rules & Exports
    const rulesHost = document.getElementById("recipeRulesHost") ;
    rulesHost.innerHTML =
      state.recipeRules.length === 0
        ? `<p style="color:var(--muted)">No rules active. Click a preset or '+ Add Rule'.</p>`
        : state.recipeRules
            .map((r, i) => {
              const res = sim.ruleMatches[i];
              const badge = !res.validRegex
                ? `<span class="pill error">${esc(res.error)}</span>`
                : res.matchedCount === 0
                  ? `<span class="pill warn">0 matches</span>`
                  : `<span class="pill pass">${res.matchedCount} matched (${res.matchedBytesAfter - res.matchedBytesBefore >= 0 ? "+" : ""}${fmtMiB(res.matchedBytesAfter - res.matchedBytesBefore)})</span>`;
              return (
                `<div class="t-item" style="margin-bottom:6px"><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">` +
                `<select data-ridx="${i}" data-field="mode"><option value="quant"${r.mode === "quant" ? " selected" : ""}>quant</option><option value="offload"${r.mode === "offload" ? " selected" : ""}>offload (-ot)</option></select>` +
                `<input style="flex:1;min-width:170px" class="mono" data-ridx="${i}" data-field="pattern" value="${esc(r.pattern)}" placeholder="regex pattern">` +
                `<input style="width:90px" class="mono" data-ridx="${i}" data-field="targetType" value="${esc(r.targetType)}" placeholder="Q8_0 / CPU">` +
                `<button class="small" data-del-rule="${i}">×</button>${badge}</div></div>`
              );
            })
            .join("");

    rulesHost.querySelectorAll                                      ("[data-ridx]").forEach((el) => {
      el.onchange = () => {
        const idx = Number(el.dataset.ridx);
        const field = el.dataset.field                         ;
        if (field === "mode") {
          state.recipeRules[idx].mode = el.value === "offload" ? "offload" : "quant";
        } else if (field === "pattern") {
          state.recipeRules[idx].pattern = el.value;
        } else if (field === "targetType") {
          state.recipeRules[idx].targetType = el.value;
        }
        renderAll();
      };
    });
    rulesHost.querySelectorAll                   ("[data-del-rule]").forEach((btn) => {
      btn.onclick = () => {
        state.recipeRules.splice(Number(btn.dataset.delRule), 1);
        renderAll();
      };
    });

    document.getElementById("outTensorTypeFile") .textContent = sim.tensorTypeFileText || "# (no quant override rules)";
    document.getElementById("outQuantCmd") .textContent = sim.llamaQuantizeCmd;
    document.getElementById("outTargetBpwCmd") .textContent = sim.targetBpwCmd;
    document.getElementById("outOtFlags") .textContent = sim.llamaServerOtFlags || "# (no -ot offload rules)";
    document.getElementById("btnDownloadRecipe") .onclick = () => {
      const blob = new Blob([sim.tensorTypeFileText + "\n"], { type: "text/plain" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${m.id}-tensor-types.txt`;
      a.click();
    };

    // Render VRAM Budget
    const cap = Math.max(1, vram.totalGpuCapacityGib);
    const pctW = Math.min(100, (vram.weightsGpuGib / cap) * 100);
    const pctK = Math.min(100 - pctW, (vram.kvCacheGib / cap) * 100);
    const pctR = Math.min(100 - pctW - pctK, (vram.recurrentStateGib / cap) * 100);
    const pctC = Math.min(100 - pctW - pctK - pctR, (vram.computeAndGraphGib / cap) * 100);
    document.getElementById("vramBudgetHost") .innerHTML =
      `<div style="display:flex;justify-content:space-between;font-family:var(--mono);font-size:12px"><span>Total GPU: <strong>${vram.totalGpuRequiredGib.toFixed(2)} / ${vram.totalGpuCapacityGib.toFixed(0)} GiB</strong></span>` +
      `<span class="pill ${vram.fits ? "pass" : "error"}">${vram.fits ? `FITS (+${vram.headroomGib.toFixed(2)} GiB)` : `OOM (${vram.headroomGib.toFixed(2)} GiB)`}</span></div>` +
      `<div class="bar-wrap">` +
      `<div class="bar-seg" style="width:${pctW.toFixed(1)}%;background:#3b82f6" title="Weights GPU"></div>` +
      `<div class="bar-seg" style="width:${pctK.toFixed(1)}%;background:#10b981" title="KV Cache"></div>` +
      `<div class="bar-seg" style="width:${pctR.toFixed(1)}%;background:#a855f7" title="GDN/SSM State"></div>` +
      `<div class="bar-seg" style="width:${pctC.toFixed(1)}%;background:#f59e0b" title="Compute/CUDA Graph"></div></div>` +
      `<table class="data-tbl"><tbody>` +
      `<tr><td>Weights (GPU)</td><td class="mono">${vram.weightsGpuGib.toFixed(2)} GiB</td></tr>` +
      `<tr><td>Weights (CPU Offload)</td><td class="mono">${vram.weightsCpuGib.toFixed(2)} GiB</td></tr>` +
      `<tr><td>KV Cache</td><td class="mono">${vram.kvCacheGib.toFixed(2)} GiB</td></tr>` +
      `<tr><td>GDN / SSM Recurrent State</td><td class="mono">${vram.recurrentStateGib.toFixed(2)} GiB</td></tr>` +
      `<tr><td>Compute + CUDA Graph</td><td class="mono">${vram.computeAndGraphGib.toFixed(2)} GiB</td></tr>` +
      `<tr><td>GPU0 Load / Headroom</td><td class="mono">${vram.gpu0EstimatedGib.toFixed(2)} / ${vram.gpu0CapacityGib.toFixed(0)} GiB (${vram.gpu0HeadroomGib >= 0 ? "+" : ""}${vram.gpu0HeadroomGib.toFixed(2)} GiB)</td></tr>` +
      `</tbody></table>` +
      (vram.notes.length > 0
        ? `<ul style="margin:8px 0 0;padding-left:16px;font-size:11px;color:var(--muted)">${vram.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`
        : "");

    // Render Diff Table
    const diffBadges = document.getElementById("diffSummaryBadges") ;
    const diffHost = document.getElementById("diffTableHost") ;
    if (!diff) {
      diffBadges.innerHTML = `<span class="pill">Select a Compare arm in the top bar</span>`;
      diffHost.innerHTML = `<p style="color:var(--muted)">Choose a second model or arm from 'Compare' (or drop a second GGUF/Safetensors file) to inspect per-tensor dtype, shape, and payload SHA diffs.</p>`;
    } else {
      diffBadges.innerHTML =
        `<span class="pill warn">Dtype Changed: ${diff.dtypeChangedCount}</span>` +
        `<span class="pill error">Payload SHA ≠: ${diff.payloadChangedCount}</span>` +
        `<span class="pill info">Shape Changed: ${diff.shapeChangedCount}</span>` +
        `<span class="pill">Δ Size: ${diff.deltaBytes >= 0 ? "+" : ""}${fmtMiB(diff.deltaBytes)} (${diff.deltaBpw >= 0 ? "+" : ""}${diff.deltaBpw.toFixed(2)} bpw)</span>`;
      diffHost.innerHTML =
        diff.entries.length === 0
          ? `<p style="color:var(--pass)">Identical tensor table and payload hashes.</p>`
          : `<table class="data-tbl"><thead><tr><th>Tensor</th><th>Layer</th><th>Role</th><th>Status</th><th>${esc(diff.armA)}</th><th>${esc(diff.armB)}</th><th>Δ MiB</th></tr></thead><tbody>` +
            diff.entries
              .map(
                (e) =>
                  `<tr><td class="mono">${esc(e.name)}</td><td class="mono">${e.layer < 0 ? "global" : "blk." + e.layer}</td><td>${esc(e.role)}</td>` +
                  `<td><span class="pill ${e.status === "payload_changed" ? "error" : "warn"}">${esc(e.status)}</span></td>` +
                  `<td class="mono">${esc(e.dtypeA || "-")}${e.shaA ? ` (${esc(e.shaA.slice(0, 8))})` : ""}</td>` +
                  `<td class="mono">${esc(e.dtypeB || "-")}${e.shaB ? ` (${esc(e.shaB.slice(0, 8))})` : ""}</td>` +
                  `<td class="mono">${e.deltaBytes >= 0 ? "+" : ""}${fmtMiB(e.deltaBytes)}</td></tr>`,
              )
              .join("") +
            `</tbody></table>`;
    }

    // Render OSS Directory
    document.getElementById("directoryHost") .innerHTML =
      `<table class="data-tbl"><thead><tr><th>Repository</th><th>Category</th><th>Preflight Focus</th></tr></thead><tbody>` +
      directory
        .map(
          (d) =>
            `<tr><td class="mono"><a target="_blank" rel="noopener noreferrer" href="${esc(safeHttpUrl(d.url))}">${esc(d.repo)}</a></td><td><span class="pill">${esc(d.category)}</span></td><td>${esc(d.focus)}</td></tr>`,
        )
        .join("") +
      `</tbody></table>`;

    renderSmokePanel();
  };

  const ingestJsonFile = async (f      )                  => {
    const raw = JSON.parse(await f.text())                           ;
    const cleanName = baseNameOnly(f.name);

    if (raw && typeof raw === "object" && raw.schema === "preflight-smoke-report-v1") {
      state.smokeReport = validateSmokeReport(raw);
      activateTab("smoke");
      return `Loaded smoke report (${cleanName})`;
    }
    if (raw && typeof raw === "object" && raw.schema === "preflight-smoke-baseline-v1") {
      const snap = parseAndValidateBaselineSnapshot(raw);
      const label = snap.model ? `${snap.model} (${cleanName})` : cleanName;
      state.baselines.push({ label, snapshot: snap });
      if (state.baselines.length >= 2) {
        const prev = state.baselines[state.baselines.length - 2];
        const curr = state.baselines[state.baselines.length - 1];
        state.smokeReport = compareBaselineSnapshots(prev.snapshot, curr.snapshot, {
          labelA: prev.label,
          labelB: curr.label,
        });
      }
      activateTab("smoke");
      return state.baselines.length >= 2
        ? `Computed offline JSD_LB/KL parity (${state.baselines[state.baselines.length - 2].label} vs ${label})`
        : `Queued baseline #1 (${label}) — drop a 2nd baseline.json to compare`;
    }

    const arms = parseHeadersJsonObject(raw                                  , cleanName);
    const armList = Object.values(arms);
    if (armList.length === 0) {
      throw new Error(`Unrecognized JSON format in ${cleanName} (expected headers.json, smoke.json, or baseline.json)`);
    }
    for (const arm of armList) upsertModel(arm);
    if (armList.length >= 2) {
      state.armId = armList[0].id;
      state.compareId = armList[1].id;
    }
    return `Loaded ${armList.length} arm(s) from ${cleanName}`;
  };

  const ingestFileItems = async (items                                    , explicitDirName         )                => {
    if (items.length === 0) return;
    setStatusChip("Slicing headers locally...", "info");
    const messages           = [];

    const ggufs                                     = [];
    const bundleFiles = new Map              ();
    const standaloneJsons         = [];
    const standaloneSafetensors         = [];

    const hasBundleSignal =
      Boolean(explicitDirName) ||
      items.some((it) => HF_BUNDLE_NAMES.has(baseNameOnly(it.rel).toLowerCase())) ||
      items.filter((it) => it.file.name.toLowerCase().endsWith(".safetensors")).length >= 2;

    for (const it of items) {
      const base = baseNameOnly(it.rel);
      const low = base.toLowerCase();
      if (low.endsWith(".gguf")) {
        ggufs.push(it);
      } else if (hasBundleSignal && (HF_BUNDLE_NAMES.has(low) || low.endsWith(".safetensors"))) {
        // Strip leading directory prefix so VirtualDir sees root-relative basenames only
        bundleFiles.set(base, it.file);
      } else if (low.endsWith(".safetensors")) {
        standaloneSafetensors.push(it.file);
      } else if (low.endsWith(".json")) {
        standaloneJsons.push(it.file);
      }
    }

    const errors           = [];

    if (bundleFiles.size > 0) {
      try {
        const inferredDir =
          explicitDirName ||
          (items[0].rel.includes("/") ? items[0].rel.split("/")[0] : "hf-bundle");
        const vdir = createBrowserVirtualDir(baseNameOnly(inferredDir), bundleFiles);
        const model = await parseHfVirtualDir(vdir);
        upsertModel(model);
        messages.push(`HF/LoRA bundle '${model.id}' (${model.tensors.length} tensors)`);
      } catch (err) {
        errors.push(`HF bundle: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const g of ggufs) {
      try {
        const model = await parseGgufReader(new BrowserFileByteReader(g.file), baseNameOnly(g.file.name));
        upsertModel(model);
        messages.push(`GGUF '${model.id}' (${model.tensors.length}t, ${fmtGiB(g.file.size)} zero-copy)`);
      } catch (err) {
        errors.push(`${baseNameOnly(g.file.name)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const sf of standaloneSafetensors) {
      try {
        const model = await parseSafetensorsReader(new BrowserFileByteReader(sf), baseNameOnly(sf.name));
        upsertModel(model);
        messages.push(`Safetensors '${model.id}' (${model.tensors.length}t)`);
      } catch (err) {
        errors.push(`${baseNameOnly(sf.name)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const jf of standaloneJsons) {
      try {
        messages.push(await ingestJsonFile(jf));
      } catch (err) {
        errors.push(`${baseNameOnly(jf.name)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    populateSelects();
    renderAll();

    if (errors.length > 0) {
      setStatusChip(`Loaded with ${errors.length} error(s)`, "error");
      alert(errors.join("\n"));
    } else if (messages.length > 0) {
      setStatusChip(messages.join(" · "), "pass");
    } else {
      setStatusChip("No supported GGUF/Safetensors/HF/JSON files detected", "warn");
    }
  };

  // Event wiring
  document.getElementById("btnRunSmoke") .onclick = async () => {
    if (!boot.liveServerMode) return;
    const btn = document.getElementById("btnRunSmoke")                     ;
    const url = (document.getElementById("smokeUrl")                    ).value.trim();
    const compareUrl = (document.getElementById("smokeCompareUrl")                    ).value.trim();
    const model = (document.getElementById("smokeModel")                    ).value.trim();
    btn.disabled = true;
    btn.textContent = "Running...";
    try {
      const resp = await fetch("/api/smoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, compareUrl: compareUrl || undefined, model: model || undefined }),
      });
      const data = (await resp.json())                                    ;
      if (!resp.ok) {
        alert("Smoke check failed: " + (data.error || resp.status));
      } else {
        state.smokeReport = data;
        renderSmokePanel();
      }
    } catch (err) {
      alert("Smoke request error: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      btn.disabled = false;
      btn.textContent = "Run Edge-Smoke Suite";
    }
  };

  document.getElementById("btnCopySmokeCli") .onclick = async () => {
    const cmd = document.getElementById("smokeCliPreview") .textContent || "";
    try {
      await navigator.clipboard.writeText(cmd);
      setStatusChip("Copied CLI command to clipboard", "pass");
    } catch {
      setStatusChip("Copy manually from the CLI box", "warn");
    }
  };

  ["smokeUrl", "smokeCompareUrl", "smokeModel"].forEach((id) => {
    document.getElementById(id) .addEventListener("input", renderSmokeCliCommand);
  });

  document.querySelectorAll                   (".tab").forEach((btn) => {
    btn.onclick = () => activateTab(btn.dataset.tab || "map");
  });
  (document.getElementById("armSelect")                     ).onchange = (e) => {
    state.armId = (e.target                     ).value;
    state.selectedCell = null;
    renderAll();
  };
  (document.getElementById("compareSelect")                     ).onchange = (e) => {
    state.compareId = (e.target                     ).value;
    renderAll();
  };
  [
    "chkShowDiffOverlay",
    "chkShowRecipeOverlay",
    "lintEngine",
    "lintKv",
    "lintSm",
    "lintBackend",
    "lintFa",
    "lintJinja",
    "lintMergeDt",
    "lintRepeat",
    "hwPreset",
    "vramCtx",
    "vramSlots",
    "vramKv",
  ].forEach((id) => {
    document.getElementById(id) .onchange = renderAll;
  });

  document.querySelectorAll                   ("[data-preset]").forEach((btn) => {
    btn.onclick = () => {
      const preset = RECIPE_PRESETS[btn.dataset.preset || ""];
      if (preset) {
        state.recipeRules = preset.map((r) => ({ ...r }));
        renderAll();
      }
    };
  });
  document.getElementById("btnAddRule") .onclick = () => {
    state.recipeRules.push({ pattern: "attn_qkv_gate\\.weight", targetType: "Q8_0", mode: "quant" });
    renderAll();
  };
  document.getElementById("btnClearRules") .onclick = () => {
    state.recipeRules = [];
    renderAll();
  };

  const fi = document.getElementById("fileInput")                    ;
  fi.onchange = () => {
    if (!fi.files) return;
    const list = Array.from(fi.files).map((file) => ({ rel: file.name, file }));
    void ingestFileItems(list);
    fi.value = "";
  };

  const folderInput = document.getElementById("folderInput")                    ;
  folderInput.onchange = () => {
    if (!folderInput.files || folderInput.files.length === 0) return;
    const files = Array.from(folderInput.files);
    const firstRel = (files[0]                                          ).webkitRelativePath || "";
    const dirName = firstRel.includes("/") ? firstRel.split("/")[0] : "hf-folder";
    const list = files.map((file) => ({
      rel: (file                                          ).webkitRelativePath || file.name,
      file,
    }));
    void ingestFileItems(list, dirName);
    folderInput.value = "";
  };

  const smokeFi = document.getElementById("smokeFileInput")                    ;
  smokeFi.onchange = () => {
    if (!smokeFi.files) return;
    const list = Array.from(smokeFi.files).map((file) => ({ rel: file.name, file }));
    void ingestFileItems(list);
    smokeFi.value = "";
  };

  const wireDropTarget = (el             )       => {
    el.ondragover = (e) => {
      e.preventDefault();
      el.classList.add("dragover");
    };
    el.ondragleave = () => el.classList.remove("dragover");
    el.ondrop = async (e) => {
      e.preventDefault();
      el.classList.remove("dragover");
      const dt = e.dataTransfer;
      if (!dt) return;
      const items = dt.items;
      if (items && items.length > 0 && typeof (items[0]                                                           ).webkitGetAsEntry === "function") {
        const collected                                     = [];
        let dirName                    ;
        for (const item of Array.from(items)) {
          const entry = (item                                                                        ).webkitGetAsEntry?.();
          if (!entry) continue;
          if (entry.isDirectory && !dirName) dirName = entry.name;
          const sub = await readAllDirectoryEntries(entry);
          collected.push(...sub);
        }
        if (collected.length > 0) {
          await ingestFileItems(collected, dirName);
          return;
        }
      }
      if (dt.files && dt.files.length > 0) {
        const list = Array.from(dt.files).map((file) => ({ rel: file.name, file }));
        await ingestFileItems(list);
      }
    };
  };

  wireDropTarget(document.getElementById("dropzone") );
  wireDropTarget(document.getElementById("folderDropzone") );
  wireDropTarget(document.getElementById("pageDropTarget") );

  populateSelects();
  renderAll();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initWeightdockApp);
  } else {
    initWeightdockApp();
  }
}


//# sourceURL=web-app.ts