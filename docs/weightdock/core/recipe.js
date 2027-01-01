import { computeTensorBytes, kvCacheBytesPerElement, normalizeDtype } from "./ggml.js";
             
              
                    
                  
                   
             
                  
                   
                    

const MAX_REGEX_LENGTH = 512;

export const RECIPE_PRESETS                                             = {
  "protect-gdn": [
    { pattern: "attn_qkv_gate\\.weight", targetType: "Q8_0", mode: "quant", note: "Protect GDN QKV gate projections" },
    { pattern: "ssm_beta_alpha\\.weight", targetType: "Q8_0", mode: "quant", note: "Protect GDN alpha/beta projections" },
    { pattern: "ssm_out\\.weight", targetType: "Q8_0", mode: "quant", note: "Protect GDN output projections" },
  ],
  "protect-critical": [
    { pattern: "attn_qkv_gate\\.weight", targetType: "Q8_0", mode: "quant", note: "Protect GDN QKV gate" },
    { pattern: "ssm_beta_alpha\\.weight", targetType: "Q8_0", mode: "quant", note: "Protect GDN beta/alpha" },
    { pattern: "ssm_out\\.weight", targetType: "Q8_0", mode: "quant", note: "Protect GDN out" },
    { pattern: "^(token_embd|output)\\.weight$", targetType: "Q6_K", mode: "quant", note: "Keep embeddings & lm_head >= Q6_K" },
    { pattern: "ffn_gate_inp\\.weight", targetType: "F16", mode: "quant", note: "Keep MoE router gates in F16" },
  ],
  "protect-moe-router": [
    { pattern: "ffn_gate_inp\\.weight", targetType: "F16", mode: "quant", note: "Protect MoE router gate" },
    { pattern: "ffn_.*_shexp\\.weight", targetType: "Q8_0", mode: "quant", note: "Protect shared MoE experts" },
  ],
  "offload-moe-cpu": [
    { pattern: "blk\\.[0-9]+\\.ffn_(gate|up|down)_exps\\.weight", targetType: "CPU", mode: "offload", note: "Spill routed MoE experts to CPU RAM" },
  ],
};

/**
 * POSIX-safe single-quoting for generated CLI flags (handles embedded single quotes safely).
 */
export function shellSingleQuote(value        )         {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Rejects overly long or catastrophic-backtracking (ReDoS) user regexes before compilation.
 */
export function compileRegexSafe(pattern        )                                     {
  if (pattern.length === 0) {
    return { error: "Empty regex pattern" };
  }
  if (pattern.length > MAX_REGEX_LENGTH) {
    return { error: `Regex exceeds ${MAX_REGEX_LENGTH}-char safety cap` };
  }
  // Detect nested quantifiers e.g. (a+)+, (.*)*, ([a-z]+){2,}
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,)/.test(pattern)) {
    return { error: "Unsafe nested quantifier rejected (ReDoS guard)" };
  }
  if (/\((?:[^()\\]|\\.)*\|(?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,)/.test(pattern) && /\.\*/.test(pattern)) {
    return { error: "Unsafe wildcard alternation quantifier rejected (ReDoS guard)" };
  }
  try {
    return { regex: new RegExp(pattern) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Approximates stock llama-quantize base quantization mapping when starting from a full-precision
 * (BF16/F16/F32) checkpoint with a target base quant such as Q4_K_M / Q5_K_M / Q6_K / Q8_0.
 */
function baseQuantDtypeForTensor(t            , baseQuant        )         {
  const bq = baseQuant.trim().toUpperCase();
  if (!bq || bq === "KEEP" || bq === "NONE") return t.dtype;
  // 1D tensors, norms, and tiny auxiliary state scalars stay unquantized (F32/F16)
  if (t.role === "norm" || t.shape.length <= 1 || Math.min(...t.shape) <= 1) return t.dtype;
  if (t.dtype === "F32") return "F32";
  if (bq === "Q4_K_M") {
    if (t.role === "embed" || t.role === "lm_head") return "Q6_K";
    if (t.role === "moe_router") return "F16";
    // Stock Q4_K_M keeps half of attn_v / ffn_down / attn_qkv_gate at Q6_K
    if (t.name.includes("ffn_down") && (t.layer % 2 === 0 || t.layer < 4)) return "Q6_K";
    if (t.name.includes("attn_v") && t.layer % 2 === 1) return "Q6_K";
    if (t.name.includes("attn_qkv_gate") && t.layer % 2 === 0) return "Q6_K";
    return "Q4_K";
  }
  if (bq === "Q5_K_M") {
    if (t.role === "embed" || t.role === "lm_head") return "Q6_K";
    if (t.role === "moe_router") return "F16";
    if (t.name.includes("ffn_down") && t.layer % 2 === 0) return "Q6_K";
    return "Q5_K";
  }
  return normalizeDtype(bq);
}

/**
 * Simulates --tensor-type-file quantization overrides and/or llama-server -ot offload rules
 * against the actual tensor table of `model`.
 */
export function simulateRecipe(
  model             ,
  rules                            ,
  opts    
                            
                                                                                                               
                       
                       
                        
   ,
)                   {
  const effectiveDtypes = new Map                ();
  const placement = new Map                (); // "GPU" | "CPU" | "GPU0" ...
  const ggufOrder = model.sourceFormat === "gguf";

  // Auto-apply base quant simulation when starting from a full-precision model and explicit quant rules exist
  const isFullPrecision = model.effectiveBpw >= 15.0;
  const applyBase =
    opts?.applyBaseQuant ??
    (isFullPrecision && rules.some((r) => r.mode === "quant") ? (opts?.baseQuantLabel ?? "Q4_K_M") : "keep");

  for (const t of model.tensors) {
    effectiveDtypes.set(t.name, baseQuantDtypeForTensor(t, applyBase));
    placement.set(t.name, "GPU");
  }

  const ruleMatches                      = [];

  for (const rule of rules) {
    const { regex, error } = compileRegexSafe(rule.pattern);
    if (!regex) {
      ruleMatches.push({
        pattern: rule.pattern,
        targetType: rule.targetType,
        mode: rule.mode,
        validRegex: false,
        error,
        matchedCount: 0,
        matchedRoles: {},
        matchedSamples: [],
        matchedBytesBefore: 0,
        matchedBytesAfter: 0,
      });
      continue;
    }

    const matchedRoles                         = {};
    const matchedSamples           = [];
    let matchedCount = 0;
    let matchedBytesBefore = 0;
    let matchedBytesAfter = 0;

    for (const t of model.tensors) {
      if (!regex.test(t.name)) continue;
      matchedCount++;
      matchedRoles[t.role] = (matchedRoles[t.role] ?? 0) + 1;
      if (matchedSamples.length < 8) matchedSamples.push(t.name);

      const curDt = effectiveDtypes.get(t.name) ?? t.dtype;
      const beforeBytes = computeTensorBytes(t.shape, curDt, { ggufOrder });
      matchedBytesBefore += beforeBytes;

      if (rule.mode === "quant") {
        const nextDt = normalizeDtype(rule.targetType);
        effectiveDtypes.set(t.name, nextDt);
        matchedBytesAfter += computeTensorBytes(t.shape, nextDt, { ggufOrder });
      } else {
        placement.set(t.name, rule.targetType.toUpperCase());
        matchedBytesAfter += beforeBytes;
      }
    }

    ruleMatches.push({
      pattern: rule.pattern,
      targetType: rule.targetType,
      mode: rule.mode,
      validRegex: true,
      matchedCount,
      matchedRoles,
      matchedSamples,
      matchedBytesBefore,
      matchedBytesAfter,
    });
  }

  let projectedBytes = 0;
  let gpuWeightBytes = 0;
  let cpuOffloadBytes = 0;

  for (const t of model.tensors) {
    const dt = effectiveDtypes.get(t.name) ?? t.dtype;
    const b = computeTensorBytes(t.shape, dt, { ggufOrder });
    projectedBytes += b;
    const dev = placement.get(t.name) ?? "GPU";
    if (dev === "CPU") {
      cpuOffloadBytes += b;
    } else {
      gpuWeightBytes += b;
    }
  }

  const projectedBpw = model.totalParams > 0 ? (projectedBytes * 8) / model.totalParams : 0;
  const quantRules = rules.filter((r) => r.mode === "quant");
  const offloadRules = rules.filter((r) => r.mode === "offload");

  // Upstream llama-quantize --tensor-type-file does NOT skip '#' comments; emit pure pattern=type lines only.
  const tensorTypeFileText =
    quantRules.map((r) => `${r.pattern}=${r.targetType.toLowerCase()}`).join("\n") +
    (quantRules.length > 0 ? "\n" : "");

  const baseQuant = opts?.baseQuantLabel ?? (applyBase !== "keep" ? applyBase : "Q4_K_M");
  const inFile = opts?.inputFile ?? "model-bf16.gguf";
  const outFile = opts?.outputFile ?? `model-${baseQuant.toLowerCase()}-protected.gguf`;

  const inlineTensorArgs = quantRules
    .map((r) => `--tensor-type ${shellSingleQuote(`${r.pattern}=${r.targetType.toLowerCase()}`)}`)
    .join(" ");

  const llamaQuantizeCmd =
    quantRules.length > 0
      ? `llama-quantize --tensor-type-file tensor-types.txt ${inFile} ${outFile} ${baseQuant}`
      : `llama-quantize ${inFile} ${outFile} ${baseQuant}`;

  const llamaServerOtFlags =
    offloadRules.length > 0
      ? offloadRules
          .map((r) => `-ot ${shellSingleQuote(`${r.pattern}=${r.targetType.toUpperCase()}`)}`)
          .join(" ")
      : "# (all tensors stay on GPU; add offload rules to generate -ot flags)";

  const desiredBpw = (opts?.targetBpw ?? projectedBpw).toFixed(2);
  const targetBpwCmd =
    inlineTensorArgs.length > 0
      ? `llama-quantize --target-bpw ${desiredBpw} ${inlineTensorArgs} ${inFile} ${outFile} ${baseQuant}`
      : `llama-quantize --target-bpw ${desiredBpw} ${inFile} ${outFile} ${baseQuant}`;

  return {
    baseBytes: model.totalBytes,
    baseBpw: model.effectiveBpw,
    projectedBytes,
    projectedBpw,
    deltaBytes: projectedBytes - model.totalBytes,
    deltaBpw: projectedBpw - model.effectiveBpw,
    gpuWeightBytes,
    cpuOffloadBytes,
    ruleMatches,
    tensorTypeFileText,
    llamaQuantizeCmd,
    llamaServerOtFlags,
    targetBpwCmd,
  };
}

/**
 * Estimates total GPU VRAM + Host RAM requirement including:
 * - GPU-resident weights & CPU-offloaded weights
 * - KV cache (supports separate key/value head dims, hybrid recurrent/full-attn, and hybrid SWA intervals)
 * - Recurrent / GDN / SSM fixed per-slot state buffers matching upstream llama.cpp hparams math
 * - Compute scratch + CUDA Graph overhead
 * - GPU0 concentration (embed + lm_head + scratch) and strict UMA unified-pool capacity checks
 */
export function estimateVramBudget(input                 )                   {
  const { model, contextLength, parallelSlots, kvCacheType, gpuCount, gpuVramGib } = input;
  const GiB = 1024 ** 3;
  const notes           = [];

  const gpuBytes = input.gpuWeightBytes ?? model.totalBytes;
  const cpuBytes = input.cpuOffloadBytes ?? 0;
  const weightsGpuGib = gpuBytes / GiB;
  const weightsCpuGib = cpuBytes / GiB;

  const meta = model.metadata;
  const nextn = meta.nextnPredictLayers ?? 0;
  const mainLayers = Math.max(
    1,
    (meta.blockCount ?? model.hfConfig?.numHiddenLayers ?? 32) - nextn,
  );

  let fullAttnLayers = mainLayers;
  let recurrentLayersCount = 0;

  if (meta.recurrentLayers && meta.recurrentLayers.length > 0) {
    const mainSlice = meta.recurrentLayers.slice(0, mainLayers);
    recurrentLayersCount = mainSlice.filter(Boolean).length;
    fullAttnLayers = mainSlice.length - recurrentLayersCount;
  } else {
    const gdnLayerSet = new Set(model.tensors.filter((t) => t.role === "gdn" && t.layer >= 0).map((t) => t.layer));
    const attnLayerSet = new Set(model.tensors.filter((t) => t.role === "attn" && t.layer >= 0).map((t) => t.layer));
    if (gdnLayerSet.size > 0) {
      recurrentLayersCount = gdnLayerSet.size;
      fullAttnLayers = attnLayerSet.size > 0 ? attnLayerSet.size : Math.max(1, mainLayers - recurrentLayersCount);
    }
  }

  const headCountKv = meta.headCountKv ?? model.hfConfig?.numKeyValueHeads ?? 8;
  const headCount = meta.headCount ?? model.hfConfig?.numAttentionHeads ?? 32;
  const embd = meta.embeddingLength ?? model.hfConfig?.hiddenSize ?? 4096;
  const keyDim = meta.keyLength ?? model.hfConfig?.headDim ?? Math.floor(embd / Math.max(1, headCount));
  const valDim = meta.valueLength ?? keyDim;
  const kvElemBytes = kvCacheBytesPerElement(kvCacheType);

  // Hybrid SWA handling: when fullAttentionInterval is set alongside slidingWindow,
  // only non-interval layers use slidingWindow; global interval layers always reserve full contextLength.
  let kvTokensAcrossLayers = fullAttnLayers * contextLength;
  if (meta.slidingWindow && meta.slidingWindow > 0 && !input.swaFull) {
    const swaCtx = Math.min(contextLength, meta.slidingWindow);
    const interval = meta.fullAttentionInterval ?? 0;
    if (interval > 1 && recurrentLayersCount === 0) {
      const globalLayers = Math.floor(fullAttnLayers / interval);
      const swaLayers = fullAttnLayers - globalLayers;
      kvTokensAcrossLayers = globalLayers * contextLength + swaLayers * swaCtx;
      notes.push(
        `Hybrid SWA active (${swaLayers} SWA layers @ ${swaCtx} tok + ${globalLayers} global layers @ ${contextLength} tok).`,
      );
    } else {
      kvTokensAcrossLayers = fullAttnLayers * swaCtx;
      notes.push(`Sliding window active (${meta.slidingWindow} tokens); enable --swa-full to reserve full context.`);
    }
  } else if (meta.slidingWindow && meta.slidingWindow > 0 && input.swaFull) {
    notes.push(`--swa-full enabled: reserving full ${contextLength}-token KV cache across sliding-window layers.`);
  }

  const kvBytes =
    kvTokensAcrossLayers * Math.max(1, parallelSlots) * headCountKv * (keyDim + valDim) * kvElemBytes;
  const kvCacheGib = kvBytes / GiB;

  if (recurrentLayersCount > 0) {
    notes.push(
      `Hybrid topology: ${fullAttnLayers} full-attention KV layers + ${recurrentLayersCount} recurrent/GDN layers (constant-memory state).`,
    );
  }

  // Recurrent / GDN state aligned with upstream llama.cpp llama-hparams.cpp:
  // - conv state: (conv_kernel - 1) * conv_dim * 4 bytes (F32), where conv_dim = 2*n_group*d_state + d_inner for GDN
  // - ssm state:  d_state * d_inner * 4 bytes (F32)
  let recurrentStateBytes = 0;
  if (recurrentLayersCount > 0) {
    const convKernel = Math.max(1, meta.ssmConvKernel ?? 4);
    const innerSize = meta.ssmInnerSize ?? embd;
    const stateSize = meta.ssmStateSize ?? 128;
    const groupCount = meta.ssmGroupCount ?? 0;
    const convDim = groupCount > 0 ? 2 * groupCount * stateSize + innerSize : innerSize;
    const convBytesPerLayer = (convKernel - 1) * convDim * 4;
    const ssmMatBytesPerLayer = innerSize * stateSize * 4;
    recurrentStateBytes =
      recurrentLayersCount * Math.max(1, parallelSlots) * (convBytesPerLayer + ssmMatBytesPerLayer);
  }
  const recurrentStateGib = recurrentStateBytes / GiB;

  const computeAndGraphGib =
    input.cudaGraphOverheadGib ??
    Math.min(2.5, 0.45 + 0.08 * Math.max(1, parallelSlots) + 0.03 * weightsGpuGib);

  const totalGpuRequiredGib = weightsGpuGib + kvCacheGib + recurrentStateGib + computeAndGraphGib;
  const totalHostRequiredGib = input.isUma
    ? totalGpuRequiredGib + weightsCpuGib
    : weightsCpuGib + 0.5;

  const safeGpuCount = Math.max(1, gpuCount);
  const capacities =
    gpuVramGib.length > 0
      ? gpuVramGib.slice(0, safeGpuCount)
      : new Array        (safeGpuCount).fill(24);
  while (capacities.length < safeGpuCount) {
    capacities.push(capacities[capacities.length - 1] ?? 24);
  }
  const totalGpuCapacityGib = capacities.reduce((a, b) => a + b, 0);
  const gpu0CapacityGib = capacities[0] ?? 24;

  const pinnedGpu0Bytes = model.tensors
    .filter((t) => t.role === "embed" || t.role === "lm_head")
    .reduce((acc, t) => acc + t.bytes, 0);
  const pinnedGpu0Gib = Math.min(weightsGpuGib, pinnedGpu0Bytes / GiB);
  const splittableWeightsGib = Math.max(0, weightsGpuGib - pinnedGpu0Gib);

  const effectiveTotalPoolGib = input.isUma ? totalHostRequiredGib : totalGpuRequiredGib;

  const gpu0EstimatedGib = input.isUma
    ? totalHostRequiredGib
    : safeGpuCount === 1
      ? totalGpuRequiredGib
      : pinnedGpu0Gib +
        splittableWeightsGib / safeGpuCount +
        (kvCacheGib + recurrentStateGib) / safeGpuCount +
        computeAndGraphGib;

  const gpu0HeadroomGib = gpu0CapacityGib - gpu0EstimatedGib;
  const headroomGib = totalGpuCapacityGib - effectiveTotalPoolGib;
  const utilizationPct =
    totalGpuCapacityGib > 0 ? (effectiveTotalPoolGib / totalGpuCapacityGib) * 100 : 0;

  const fits = headroomGib >= 0 && gpu0HeadroomGib >= 0;

  if (input.isUma) {
    notes.push("UMA unified memory mode: GPU + CPU weights + KV share one memory pool; consider --no-mmap.");
  }
  if (!input.isUma && safeGpuCount > 1 && gpu0HeadroomGib < gpu0CapacityGib * 0.1) {
    notes.push(
      `GPU0 headroom is tight (${gpu0HeadroomGib.toFixed(2)} GiB) due to embeddings/lm_head + scratch concentration.`,
    );
  }

  return {
    weightsGpuGib,
    weightsCpuGib,
    kvCacheGib,
    recurrentStateGib,
    computeAndGraphGib,
    totalGpuRequiredGib,
    totalHostRequiredGib,
    totalGpuCapacityGib,
    gpu0EstimatedGib,
    gpu0CapacityGib,
    gpu0HeadroomGib,
    headroomGib,
    utilizationPct,
    fits,
    notes,
  };
}


//# sourceURL=recipe.ts