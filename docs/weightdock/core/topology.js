             
           
          
            
              
            
             
                
             
                    

const TIER_RANK                            = {
  low: 0,
  q4: 1,
  mid: 2,
  high: 3,
  full: 4,
  unknown: 5,
};

const ROLE_ORDER                        = [
  "embed",
  "gdn",
  "attn",
  "mlp",
  "moe_router",
  "moe_shared",
  "moe_expert",
  "mtp",
  "ple",
  "norm",
  "lm_head",
  "vision",
  "other",
];

/**
 * Extracts layer index (-1 if global) from either GGUF or HuggingFace/Safetensors tensor names.
 */
export function extractLayerIndex(name        )         {
  const gguf = name.match(/^blk\.(\d+)\./);
  if (gguf) return Number(gguf[1]);
  const hf = name.match(/(?:^|\.)(?:layers|blocks|h)\.(\d+)\./);
  if (hf) return Number(hf[1]);
  const mtp = name.match(/^mtp\.(\d+)\./);
  if (mtp) return Number(mtp[1]);
  return -1;
}

/**
 * Classifies a tensor name (GGUF or HF Safetensors) into a semantic preflight role.
 * `mtpStartLayer`: optional threshold (e.g. blockCount - nextnPredictLayers) where MTP blocks begin.
 */
export function classifyTensorRole(
  name        ,
  shape                   ,
  mtpStartLayer         ,
)             {
  const lower = name.toLowerCase();
  const layer = extractLayerIndex(name);

  if (
    lower.startsWith("visual.") ||
    lower.startsWith("model.visual.") ||
    lower.startsWith("vision_tower.") ||
    lower.startsWith("mm.") ||
    lower.startsWith("v.")
  ) {
    return "vision";
  }

  // Norms and 1D auxiliary vectors must be checked before generic block roles
  if (
    lower.includes("norm") ||
    lower.endsWith("_ln.weight") ||
    lower.endsWith("_ln.bias") ||
    lower.includes("layernorm")
  ) {
    return "norm";
  }

  // Per-Layer Embeddings (PLE)
  if (
    lower.includes("per_layer_embed") ||
    lower.includes("per_layer_model_projection") ||
    lower.includes("embed_tokens_per_layer") ||
    lower.includes(".ple.")
  ) {
    return "ple";
  }

  // Global embeddings & lm_head
  if (
    lower === "token_embd.weight" ||
    lower.endsWith("embed_tokens.weight") ||
    lower === "wte.weight"
  ) {
    return "embed";
  }
  if (lower === "output.weight" || lower === "lm_head.weight") {
    return "lm_head";
  }

  // Multi-Token Prediction (MTP / nextn)
  if (
    lower.includes("nextn.") ||
    lower.startsWith("mtp.") ||
    (mtpStartLayer !== undefined && layer >= mtpStartLayer)
  ) {
    return "mtp";
  }

  // MoE router / shared experts / routed experts
  if (
    lower.includes("ffn_gate_inp") ||
    lower.includes("mlp.gate.weight") ||
    lower.includes("block_sparse_moe.gate") ||
    lower.includes(".router.")
  ) {
    return "moe_router";
  }
  if (lower.includes("_shexp") || lower.includes("shared_expert")) {
    return "moe_shared";
  }
  if (lower.includes("_exps") || lower.includes(".experts.")) {
    return "moe_expert";
  }

  // Recurrent / GDN / SSM 2D projection weights vs 1D auxiliary state params
  const is2D = shape.length >= 2 && Math.min(...shape) > 1;
  if (
    lower.includes("attn_qkv_gate") ||
    lower.includes("ssm_beta_alpha") ||
    lower.includes("ssm_out") ||
    lower.includes("ssm_in") ||
    lower.includes("ssm_x") ||
    lower.includes("linear_attn.") ||
    lower.includes("in_proj_qkvz") ||
    lower.includes("in_proj_ba")
  ) {
    return is2D ? "gdn" : "other";
  }
  if (lower.includes("ssm_")) {
    return "other";
  }

  // Full / standard attention projections
  if (
    lower.includes("attn_q") ||
    lower.includes("attn_k") ||
    lower.includes("attn_v") ||
    lower.includes("attn_output") ||
    lower.includes("self_attn.") ||
    /\.(q|k|v|o|q_a|q_b|kv_a|kv_b)_proj\./.test(lower)
  ) {
    return "attn";
  }

  // Dense MLP
  if (
    lower.includes("ffn_gate") ||
    lower.includes("ffn_up") ||
    lower.includes("ffn_down") ||
    lower.includes(".mlp.") ||
    /\.(gate|up|down|w1|w2|w3)_proj\./.test(lower)
  ) {
    return "mlp";
  }

  return "other";
}

function inferLayerKind(layer        , tensors                       , mtpStartLayer         )            {
  if (layer < 0) return "global";
  if (mtpStartLayer !== undefined && layer >= mtpStartLayer) return "mtp";
  const roles = new Set(tensors.map((t) => t.role));
  if (roles.has("mtp")) return "mtp";
  if (roles.has("vision") && !roles.has("attn") && !roles.has("gdn") && !roles.has("mlp")) {
    return "vision";
  }
  if (roles.has("gdn")) return "gdn";
  if (roles.has("moe_expert") || roles.has("moe_router")) return "moe";
  if (roles.has("attn")) return "full_attn";
  return "dense";
}

/**
 * Builds the 2D Layer x Module tensor-map grid used by the CLI and interactive Web IDE.
 */
export function buildTensorMapGrid(model             )                {
  const mtpStartLayer =
    model.metadata.blockCount && model.metadata.nextnPredictLayers
      ? model.metadata.blockCount - model.metadata.nextnPredictLayers
      : undefined;

  const byLayer = new Map                      ();
  const activeRoles = new Set            ();

  for (const t of model.tensors) {
    activeRoles.add(t.role);
    const list = byLayer.get(t.layer) ?? [];
    list.push(t);
    byLayer.set(t.layer, list);
  }

  const columns = ROLE_ORDER.filter((r) => activeRoles.has(r));
  const sortedLayers = [...byLayer.keys()].sort((a, b) => a - b);
  const rows            = [];
  const layerKindCounts                         = {};

  for (const layer of sortedLayers) {
    const list = byLayer.get(layer) ?? [];
    const kind = inferLayerKind(layer, list, mtpStartLayer);
    layerKindCounts[kind] = (layerKindCounts[kind] ?? 0) + 1;

    let rowParams = 0;
    let rowBytes = 0;
    const cells                           = {};

    const byRole = new Map                          ();
    for (const t of list) {
      rowParams += t.numel;
      rowBytes += t.bytes;
      const rl = byRole.get(t.role) ?? [];
      rl.push(t);
      byRole.set(t.role, rl);
    }

    for (const [role, rTensors] of byRole.entries()) {
      let cParams = 0;
      let cBytes = 0;
      let minBpw = Infinity;
      let worstTier            = "unknown";
      const dtypes                         = {};
      const names           = [];

      for (const t of rTensors) {
        cParams += t.numel;
        cBytes += t.bytes;
        if (t.bpw < minBpw) minBpw = t.bpw;
        if (TIER_RANK[t.tier] < TIER_RANK[worstTier]) worstTier = t.tier;
        dtypes[t.dtype] = (dtypes[t.dtype] ?? 0) + 1;
        names.push(t.name);
      }

      // Dominant dtype by total bytes inside this cell
      const bytesByDtype = new Map                ();
      for (const t of rTensors) {
        bytesByDtype.set(t.dtype, (bytesByDtype.get(t.dtype) ?? 0) + t.bytes);
      }
      let dominantDtype = rTensors[0]?.dtype ?? "UNKNOWN";
      let maxDtBytes = -1;
      for (const [dt, b] of bytesByDtype.entries()) {
        if (b > maxDtBytes) {
          maxDtBytes = b;
          dominantDtype = dt;
        }
      }

      cells[role] = {
        layer,
        role,
        tensorCount: rTensors.length,
        totalParams: cParams,
        totalBytes: cBytes,
        paramSharePct: model.totalParams > 0 ? (cParams / model.totalParams) * 100 : 0,
        effectiveBpw: cParams > 0 ? (cBytes * 8) / cParams : 0,
        minBpw: Number.isFinite(minBpw) ? minBpw : 0,
        dominantDtype,
        worstTier,
        dtypes,
        tensors: names.sort(),
      };
    }

    rows.push({
      layer,
      label: layer < 0 ? "global" : `blk.${layer}`,
      kind,
      totalParams: rowParams,
      totalBytes: rowBytes,
      effectiveBpw: rowParams > 0 ? (rowBytes * 8) / rowParams : 0,
      cells,
    });
  }

  return {
    columns,
    rows,
    totalLayers: sortedLayers.filter((l) => l >= 0).length,
    layerKindCounts,
  };
}


//# sourceURL=topology.ts