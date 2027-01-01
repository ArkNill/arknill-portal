import { getGgmlSpec } from "./ggml.js";
import { compileRegexSafe, estimateVramBudget } from "./recipe.js";
             
              
              
             
               
              
                 
           
                    

export function validateJinjaTemplate(tpl        )           {
  const issues           = [];
  const openExpr = (tpl.match(/\{\{/g) ?? []).length;
  const closeExpr = (tpl.match(/\}\}/g) ?? []).length;
  if (openExpr !== closeExpr) {
    issues.push(`Unbalanced Jinja expression braces: {{=${openExpr}, }}=${closeExpr}`);
  }
  const openStmt = (tpl.match(/\{%/g) ?? []).length;
  const closeStmt = (tpl.match(/%\}/g) ?? []).length;
  if (openStmt !== closeStmt) {
    issues.push(`Unbalanced Jinja statement tags: {%=${openStmt}, %}=${closeStmt}`);
  }
  const ifs = (tpl.match(/\{%-?\s*if\b/g) ?? []).length;
  const endifs = (tpl.match(/\{%-?\s*endif\b/g) ?? []).length;
  if (ifs !== endifs) {
    issues.push(`Unbalanced Jinja if/endif blocks: if=${ifs}, endif=${endifs}`);
  }
  const fors = (tpl.match(/\{%-?\s*for\b/g) ?? []).length;
  const endfors = (tpl.match(/\{%-?\s*endfor\b/g) ?? []).length;
  if (fors !== endfors) {
    issues.push(`Unbalanced Jinja for/endfor blocks: for=${fors}, endfor=${endfors}`);
  }
  return issues;
}

function evalTensorMinBpw(model             , rule                )                     {
  const roles = new Set(rule.roles ?? []);
  const exclude = new Set((rule.exclude_dtypes ?? []).map((d) => d.toUpperCase()));
  const minBpw = rule.min_bpw ?? 8.0;

  const candidates = model.tensors.filter(
    (t) => roles.has(t.role) && t.dtype.toUpperCase() !== "UNKNOWN",
  );
  if (candidates.length === 0) return null;

  const offending = candidates.filter((t) => {
    if (exclude.has(t.dtype.toUpperCase())) return false;
    const quantBpw = getGgmlSpec(t.dtype).bpw;
    return Math.min(t.bpw, quantBpw) < minBpw;
  });

  if (offending.length === 0) {
    return {
      ruleId: rule.id,
      area: rule.area ?? "TensorQ",
      severity: "pass",
      title: `${rule.title} — OK`,
      message: `All ${candidates.length} tensor(s) in [${[...roles].join(", ")}] meet >= ${minBpw} bpw.`,
      fix: "No action required.",
      affectedCount: 0,
      affectedSamples: [],
      metrics: { checked: candidates.length, offending: 0, min_bpw: minBpw },
    };
  }

  const byDtype                         = {};
  for (const t of offending) {
    byDtype[t.dtype] = (byDtype[t.dtype] ?? 0) + 1;
  }
  const breakdown = Object.entries(byDtype)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ");

  return {
    ruleId: rule.id,
    area: rule.area ?? "TensorQ",
    severity: rule.severity,
    title: rule.title,
    message: `${offending.length}/${candidates.length} tensor(s) below ${minBpw} bpw (${breakdown}). ${rule.message}`,
    fix: rule.fix,
    affectedCount: offending.length,
    affectedSamples: offending.slice(0, 8).map((t) => `${t.name} [${t.dtype}]`),
    metrics: { checked: candidates.length, offending: offending.length, min_bpw: minBpw },
  };
}

function evalEngineGuard(
  model             ,
  rule                ,
  opts             ,
  engine        ,
)                     {
  const targetEngine = (rule.engine ?? "").toLowerCase();
  if (engine !== "all" && targetEngine !== engine) return null;

  const key = rule.guard_key ?? "";
  const kv = (opts.kvCacheType ?? "q8_0").toLowerCase();
  const sm = opts.targetSm;
  const backend = (opts.backend ?? "cuda").toLowerCase();
  const arch = (model.metadata.architecture || "").toLowerCase();
  const hasGdn = model.tensors.some((t) => t.role === "gdn");
  const hasMoe = model.tensors.some((t) => t.role === "moe_expert" || t.role === "moe_router");
  const hasMtp = model.tensors.some((t) => t.role === "mtp");

  const triggered = (sev              , detail        )              => ({
    ruleId: rule.id,
    area: "Engine",
    engine: rule.engine,
    severity: sev,
    title: rule.title,
    message: `${detail} ${rule.message}`,
    fix: rule.fix,
    affectedCount: 1,
    affectedSamples: [],
  });

  switch (key) {
    case "llamacpp_gdn_q4km": {
      if (!hasGdn) return null;
      const degraded = model.tensors.filter((t) => t.role === "gdn" && t.bpw < 8.0);
      if (degraded.length > 0) {
        return triggered("warn", `Detected ${degraded.length} GDN tensors below Q8_0.`);
      }
      return {
        ruleId: rule.id,
        area: "Engine",
        engine: rule.engine,
        severity: "pass",
        title: `${rule.title} — Protected`,
        message: "All GDN/SSM projection tensors are >= Q8_0.",
        fix: "No action required.",
        affectedCount: 0,
        affectedSamples: [],
      };
    }
    case "llamacpp_moe_spec": {
      if (hasMoe && (opts.otPatterns?.length ?? 0) > 0 && (opts.specDraftNMax ?? 1) > 1) {
        return triggered("warn", `specDraftNMax=${opts.specDraftNMax} with CPU MoE spill.`);
      }
      return null;
    }
    case "llamacpp_utf8_logprobs": {
      if (opts.allowIncompleteUtf8Logprobs) {
        return triggered("warn", "Single-token unconstrained logprob probe flagged.");
      }
      return null;
    }
    case "basalt_guards": {
      const issues           = [];
      if (kv === "q4_0") issues.push("--kv q4_0 is forbidden on Qwen4/Basalt");
      if ((opts.parallelSlots ?? 1) >= 2 && (opts.ramReserveMib ?? 0) <= 0) {
        issues.push("--parallel >= 2 without --ram-reserve-mib risks put_slot RAM parking");
      }
      if (sm !== undefined && sm < 120) issues.push(`SM${sm} is below Basalt target SM120/SM121`);
      return issues.length > 0 ? triggered("error", issues.join("; ") + ".") : null;
    }
    case "strata_guards": {
      const issues           = [];
      if (opts.strataPrefillCpuShare !== undefined && opts.strataPrefillCpuShare !== 0) {
        issues.push(`STRATA_PREFILL_CPU_SHARE=${opts.strataPrefillCpuShare} breaks determinism`);
      }
      if (backend === "hip" && (opts.enableDflash2 || model.hfConfig?.hasVisionConfig)) {
        issues.push("Strata hip-halo does not support DFlash2 or vision encoders");
      }
      return issues.length > 0 ? triggered("warn", issues.join("; ") + ".") : null;
    }
    case "tensorfold_guards": {
      if (backend === "hip" && sm === 1151 && kv !== "f16" && kv !== "fp16") {
        return triggered("warn", `TensorFold gfx1151 HIP expects 16-bit KV (got ${kv}).`);
      }
      return null;
    }
    case "colibri_guards": {
      const issues           = [];
      if (backend === "hip" && sm === 1151) {
        issues.push("Linux gfx1151 HIP triggers Colibri #1502 silent PPL corruption (switch to Vulkan GTT)");
      }
      if (sm === 120 && !opts.deepgemm && Object.keys(model.dtypeCounts).some((d) => d.includes("FP4"))) {
        issues.push("Colibri SM120 FP4 requires DEEPGEMM=1");
      }
      return issues.length > 0 ? triggered("error", issues.join("; ") + ".") : null;
    }
    case "ds4_guards": {
      const totalVram = (opts.gpuVramGib ?? [24]).reduce((a, b) => a + b, 0);
      if (opts.isUma && totalVram <= 128 && model.effectiveBpw >= 4.0 && model.totalBytes > 60 * 1024 ** 3) {
        return triggered("warn", "Model >=Q4 on 128G UMA risks ds4 OOM.");
      }
      if (backend === "hip" && sm === 1151 && (model.metadata.expertCount ?? 0) > 0 && (model.metadata.expertCount ?? 0) <= 256) {
        return triggered("warn", `gfx1151 MMQ does not support ${model.metadata.expertCount} experts.`);
      }
      return null;
    }
    case "vllm_guards": {
      const issues           = [];
      if (sm === 120 && kv === "nvfp4") {
        issues.push("vLLM SM120 NVFP4 KV cache is blocked (#23923)");
      }
      if ((arch.includes("qwen4") || arch.includes("qwen35")) && hasMtp && opts.enableMtp && Object.keys(model.dtypeCounts).some((d) => d.startsWith("F8") || d === "FP8")) {
        issues.push("FP8 + MTP on Qwen requires index_share_for_mtp_iteration=false (#74051)");
      }
      return issues.length > 0 ? triggered("error", issues.join("; ") + ".") : null;
    }
    case "sglang_guards": {
      if (sm === 120 && kv === "nvfp4") {
        return triggered("error", "Avoid NVFP4 KV cache on SM120 in SGLang.");
      }
      return null;
    }
    case "trtllm_guards": {
      const issues           = [];
      if (opts.enableDflash2) issues.push("TRT-LLM does not support DFlash2");
      if (sm === 120 && kv === "nvfp4") issues.push("Avoid NVFP4 KV on SM120");
      return issues.length > 0 ? triggered("warn", issues.join("; ") + ".") : null;
    }
    case "exllamav3_guards": {
      if ((opts.otPatterns?.length ?? 0) > 0 || opts.isUma) {
        return triggered("info", "ExLlamaV3 requires dedicated CUDA VRAM residency (no CPU spill).");
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * Pure isomorphic declarative linter (Node & Browser SSOT).
 */
export function lintModelWithPacks(
  model             ,
  packs                     ,
  opts              = {},
  missingSourceHint = "rule packs",
)             {
  const engine = (opts.engine ?? "llama.cpp").toLowerCase();
  const findings                = [];

  if (packs.length === 0 || packs.every((p) => p.rules.length === 0)) {
    findings.push({
      ruleId: "CORE-RULES-MISSING",
      area: "Config",
      severity: "error",
      title: "No declarative preflight rules loaded",
      message: `Rule source '${missingSourceHint}' produced 0 rules; refusing silent PASS.`,
      fix: "Verify rules/*.yaml exists and contains valid declarative rule packs.",
      affectedCount: 1,
      affectedSamples: [],
    });
  }

  for (const pack of packs) {
    for (const rule of pack.rules) {
      switch (rule.check) {
        case "tensor_min_bpw": {
          const f = evalTensorMinBpw(model, rule);
          if (f) findings.push(f);
          break;
        }

        case "kv_quant_policy": {
          const kv = (opts.kvCacheType ?? "q8_0").toLowerCase();
          const issues           = [];
          let sev               = "pass";
          if (kv === "q4_0" || kv === "q4_1") {
            issues.push(`KV cache '${kv}' degrades long-context recall`);
            sev = "warn";
          }
          if (kv === "nvfp4" || kv === "fp4") {
            issues.push(`KV cache '${kv}' is experimental/broken on SM120`);
            sev = opts.targetSm === 120 ? "error" : "warn";
          }
          if ((kv === "fp8" || kv === "fp8_e4m3" || kv === "f8_e4m3") && opts.targetSm !== undefined && opts.targetSm < 89) {
            issues.push(`FP8 KV cache requires SM89+ (target SM${opts.targetSm})`);
            sev = "error";
          }
          if (engine === "llama.cpp" && kv !== "f16" && kv !== "fp16" && kv !== "f32" && opts.flashAttention === false) {
            issues.push(`llama.cpp quantized KV (${kv}) requires Flash Attention (-fa on)`);
            sev = "error";
          }
          findings.push({
            ruleId: rule.id,
            area: rule.area ?? "KVQuant",
            severity: sev,
            title: sev === "pass" ? `${rule.title} — OK` : rule.title,
            message: sev === "pass" ? `KV cache policy (${kv}, flashAttention=${opts.flashAttention ?? true}) is safe.` : `${issues.join("; ")}. ${rule.message}`,
            fix: sev === "pass" ? "No action required." : rule.fix,
            affectedCount: issues.length,
            affectedSamples: [],
            metrics: { kv_type: kv, flash_attention: opts.flashAttention ?? true },
          });
          break;
        }

        case "effective_bpw_floor": {
          const floor = rule.min_bpw ?? 4.0;
          if (model.totalParams > 0 && model.effectiveBpw > 0 && model.effectiveBpw < floor) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "CalibKO",
              severity: rule.severity,
              title: rule.title,
              message: `Effective model bpw is ${model.effectiveBpw.toFixed(2)} (< ${floor.toFixed(1)} bpw). ${rule.message}`,
              fix: rule.fix,
              affectedCount: 1,
              affectedSamples: [],
              metrics: { effective_bpw: Number(model.effectiveBpw.toFixed(3)), floor },
            });
          } else {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "CalibKO",
              severity: "pass",
              title: `${rule.title} — OK`,
              message: `Effective model precision ${model.effectiveBpw.toFixed(2)} bpw meets >= ${floor.toFixed(1)} bpw floor.`,
              fix: "No action required.",
              affectedCount: 0,
              affectedSamples: [],
              metrics: { effective_bpw: Number(model.effectiveBpw.toFixed(3)), floor },
            });
          }
          break;
        }

        case "ot_regex_audit": {
          const patterns = opts.otPatterns ?? [];
          if (patterns.length === 0) break;
          const bad           = [];
          for (const rawPat of patterns) {
            const eqIdx = rawPat.lastIndexOf("=");
            const pat = eqIdx > 0 ? rawPat.slice(0, eqIdx) : rawPat;
            const target = eqIdx > 0 ? rawPat.slice(eqIdx + 1).toUpperCase() : "CPU";
            const { regex: rx, error: rxErr } = compileRegexSafe(pat);
            if (!rx) {
              bad.push(`Unsafe or invalid regex '${pat}': ${rxErr ?? "invalid"}`);
              continue;
            }
            const matched = model.tensors.filter((t) => rx.test(t.name));
            if (matched.length === 0) {
              bad.push(`Pattern '${pat}' matched 0 tensors (silent OOM risk)`);
            } else if (target === "CPU") {
              const attnSpill = matched.filter((t) => t.role === "attn" || t.role === "gdn");
              if (attnSpill.length > 0) {
                bad.push(`Pattern '${pat}=CPU' offloads ${attnSpill.length} attention/GDN tensors to CPU`);
              }
            }
          }
          findings.push({
            ruleId: rule.id,
            area: rule.area ?? "MoE-ot",
            severity: bad.length > 0 ? "error" : "pass",
            title: bad.length > 0 ? rule.title : `${rule.title} — OK`,
            message: bad.length > 0 ? `${bad.join("; ")}. ${rule.message}` : `All ${patterns.length} -ot pattern(s) match expected non-attention tensors.`,
            fix: bad.length > 0 ? rule.fix : "No action required.",
            affectedCount: bad.length,
            affectedSamples: bad.slice(0, 6),
          });
          break;
        }

        case "uma_ple_guard": {
          const pleTensors = model.tensors.filter((t) => t.role === "ple");
          if (opts.isUma || pleTensors.length > 0) {
            const parts           = [];
            if (opts.isUma) parts.push("UMA host selected (--no-mmap recommended)");
            if (pleTensors.length > 0) parts.push(`Detected ${pleTensors.length} PLE tensor(s)`);
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "UMA/PLE",
              severity: "info",
              title: rule.title,
              message: `${parts.join("; ")}. ${rule.message}`,
              fix: rule.fix,
              affectedCount: pleTensors.length || 1,
              affectedSamples: pleTensors.slice(0, 6).map((t) => t.name),
            });
          }
          break;
        }

        case "multigpu_headroom": {
          const gpus = opts.gpuCount ?? 1;
          if (gpus < 2) break;
          const budget = estimateVramBudget({
            model,
            contextLength: opts.contextLength ?? 8192,
            parallelSlots: opts.parallelSlots ?? 1,
            kvCacheType: opts.kvCacheType ?? "q8_0",
            swaFull: opts.swaFull,
            gpuCount: gpus,
            gpuVramGib: opts.gpuVramGib ?? new Array(gpus).fill(24),
            isUma: opts.isUma,
          });
          if (budget.gpu0HeadroomGib < 0) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "MultiGPU",
              severity: "error",
              title: rule.title,
              message: `GPU0 estimated load ${budget.gpu0EstimatedGib.toFixed(2)} GiB exceeds capacity ${budget.gpu0CapacityGib.toFixed(2)} GiB.`,
              fix: rule.fix,
              affectedCount: 1,
              affectedSamples: [],
            });
          } else if (budget.gpu0HeadroomGib < budget.gpu0CapacityGib * 0.1) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "MultiGPU",
              severity: "warn",
              title: rule.title,
              message: `GPU0 headroom is below 10% (${budget.gpu0HeadroomGib.toFixed(2)} / ${budget.gpu0CapacityGib.toFixed(2)} GiB). ${rule.message}`,
              fix: rule.fix,
              affectedCount: 1,
              affectedSamples: [],
            });
          }
          break;
        }

        case "vram_budget_check": {
          if (!opts.gpuVramGib || opts.gpuVramGib.length === 0) break;
          const budget = estimateVramBudget({
            model,
            contextLength: opts.contextLength ?? 8192,
            parallelSlots: opts.parallelSlots ?? 1,
            kvCacheType: opts.kvCacheType ?? "q8_0",
            swaFull: opts.swaFull,
            gpuCount: opts.gpuCount ?? opts.gpuVramGib.length,
            gpuVramGib: opts.gpuVramGib,
            isUma: opts.isUma,
          });
          const sev               = !budget.fits
            ? "error"
            : budget.utilizationPct >= 88
              ? "warn"
              : "pass";
          findings.push({
            ruleId: rule.id,
            area: rule.area ?? "VRAM/SWA",
            severity: sev,
            title: sev === "pass" ? `${rule.title} — OK` : rule.title,
            message: `Estimated GPU VRAM ${budget.totalGpuRequiredGib.toFixed(2)} / ${budget.totalGpuCapacityGib.toFixed(2)} GiB (${budget.utilizationPct.toFixed(1)}%, KV=${budget.kvCacheGib.toFixed(2)} GiB, Rec=${budget.recurrentStateGib.toFixed(2)} GiB).`,
            fix: sev === "pass" ? "Fits with comfortable headroom." : rule.fix,
            affectedCount: sev === "pass" ? 0 : 1,
            affectedSamples: [],
            metrics: {
              required_gib: Number(budget.totalGpuRequiredGib.toFixed(2)),
              capacity_gib: Number(budget.totalGpuCapacityGib.toFixed(2)),
              utilization_pct: Number(budget.utilizationPct.toFixed(1)),
            },
          });
          break;
        }

        case "template_and_eog": {
          const tpl = model.tokenizer?.chatTemplateSource ?? model.metadata.chatTemplate;
          const issues           = [];
          if (!tpl) {
            if (model.tokenizer || model.sourceFormat === "gguf") {
              issues.push("No chat_template found in model metadata or tokenizer_config.json");
            }
          } else {
            issues.push(...validateJinjaTemplate(tpl));
            if (engine === "llama.cpp" && opts.jinjaFlag === false) {
              issues.push("Model provides a Jinja chat_template, but --jinja flag is disabled");
            }
          }
          if (model.hfConfig?.bosTokenId !== undefined && model.tokenizer?.addBosToken === true && model.tokenizer.bosToken === null) {
            issues.push("add_bos_token=true while bos_token is null");
          }
          if (issues.length > 0) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "Template",
              severity: "warn",
              title: rule.title,
              message: `${issues.join("; ")}. ${rule.message}`,
              fix: rule.fix,
              affectedCount: issues.length,
              affectedSamples: issues,
            });
          } else if (tpl) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "Template",
              severity: "pass",
              title: `${rule.title} — OK`,
              message: `Chat template syntax balanced (${tpl.length} chars) and BOS/EOS metadata consistent.`,
              fix: "No action required.",
              affectedCount: 0,
              affectedSamples: [],
            });
          }
          break;
        }

        case "think_tool_parser": {
          const tpl = model.tokenizer?.chatTemplateSource ?? model.metadata.chatTemplate ?? "";
          const hasThink = tpl.includes("<think>") || tpl.includes("enable_thinking");
          const hasTools = tpl.includes("tool_call") || tpl.includes("tools");
          if ((hasThink && !opts.reasoningParser) || (hasTools && !opts.toolCallParser)) {
            const cues           = [];
            if (hasThink) cues.push("thinking tags (<think>)");
            if (hasTools) cues.push("tool_call schema");
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "ThinkTool",
              severity: "info",
              title: rule.title,
              message: `Chat template includes ${cues.join(" & ")}; verify explicit reasoning/tool parser flags in ${engine}.`,
              fix: rule.fix,
              affectedCount: cues.length,
              affectedSamples: cues,
            });
          }
          break;
        }

        case "eog_sampling_guard": {
          const issues           = [];
          if (opts.repeatPenalty !== undefined && opts.repeatPenalty > 1.1) {
            issues.push(`repeat_penalty=${opts.repeatPenalty} (> 1.1) risks multilingual repetition distortion`);
          }
          if (model.tokenizer && !model.tokenizer.eosToken && model.hfConfig?.eosTokenId === undefined && model.metadata.eosTokenId === undefined) {
            issues.push("Missing EOS/EOG token definition in tokenizer_config.json / config.json");
          }
          if (issues.length > 0) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "EOG/Samp",
              severity: "warn",
              title: rule.title,
              message: `${issues.join("; ")}. ${rule.message}`,
              fix: rule.fix,
              affectedCount: issues.length,
              affectedSamples: issues,
            });
          }
          break;
        }

        case "lora_adapter_audit": {
          const errors           = [];
          const warns           = [];

          const mergeDt = (opts.mergeBaseDtype ?? "").trim().toLowerCase();
          if (/^(q[1-4](?:_|$)|iq[1-4](?:_|$)|tq[1-2](?:_|$)|nf4|fp4|nvfp4|mxfp4|int4|4bit)/.test(mergeDt)) {
            errors.push(`Direct low-bit (${mergeDt}) LoRA merge corrupts weights`);
          } else if (mergeDt === "fp16" || mergeDt === "float16") {
            warns.push("Merging LoRA in FP16 risks NaN overflow; prefer BF16/F32");
          }

          const embTensor = model.tensors.find((t) => t.role === "embed");
          if (embTensor && model.hfConfig?.vocabSize) {
            if (!embTensor.shape.includes(model.hfConfig.vocabSize)) {
              errors.push(
                `vocab_size mismatch: config.json=${model.hfConfig.vocabSize} vs ${embTensor.name} shape=[${embTensor.shape.join(", ")}]`,
              );
            }
          }

          if (model.loraConfig) {
            const lc = model.loraConfig;
            const targets = lc.targetModules ?? [];
            if (targets.length === 0) {
              errors.push("adapter_config.json has empty target_modules");
            } else if (model.tensors.length > 0) {
              const unmatched           = [];
              for (const tm of targets) {
                const hit = model.tensors.some((t) => t.name.includes(tm));
                if (!hit) unmatched.push(tm);
              }
              if (unmatched.length > 0) {
                errors.push(`LoRA target_modules not found in base tensors: ${unmatched.join(", ")}`);
              }
            }

            if (model.hfConfig?.tieWordEmbeddings && lc.modulesToSave) {
              const hasEmb = lc.modulesToSave.some((m) => m.includes("embed"));
              const hasHead = lc.modulesToSave.some((m) => m.includes("lm_head") || m.includes("output"));
              if (hasEmb !== hasHead) {
                warns.push(
                  `tie_word_embeddings=true but modules_to_save updates only one side (${lc.modulesToSave.join(", ")})`,
                );
              }
            }
          }

          if (errors.length > 0 || warns.length > 0) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "LoRA/Abl",
              severity: errors.length > 0 ? "error" : "warn",
              title: rule.title,
              message: `${[...errors, ...warns].join("; ")}. ${rule.message}`,
              fix: rule.fix,
              affectedCount: errors.length + warns.length,
              affectedSamples: [...errors, ...warns],
            });
          } else if (model.loraConfig || embTensor) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "LoRA/Abl",
              severity: "pass",
              title: `${rule.title} — OK`,
              message: model.loraConfig
                ? `LoRA target_modules (${model.loraConfig.targetModules?.join(", ")}) verified against base checkpoint.`
                : "Embedding/vocab dimensions and tie_word_embeddings consistent.",
              fix: "No action required.",
              affectedCount: 0,
              affectedSamples: [],
            });
          }
          break;
        }

        case "sm_and_mtp_audit": {
          const issues           = [];
          let sev               = "pass";
          const dtypes = Object.keys(model.dtypeCounts);
          const hasFp8 = dtypes.some((d) => d === "FP8" || d.startsWith("F8_"));
          const hasFp4 = dtypes.some((d) => d === "NVFP4" || d === "FP4" || d === "MXFP4");
          if (hasFp8 && opts.targetSm !== undefined && opts.targetSm < 89) {
            issues.push(`FP8 weights require SM89+ (target SM${opts.targetSm})`);
            sev = "error";
          }
          if (hasFp4 && opts.targetSm !== undefined && opts.targetSm < 120) {
            issues.push(`Native FP4/NVFP4 kernels require SM120+ (target SM${opts.targetSm})`);
            sev = "warn";
          }
          const mtpTensors = model.tensors.filter((t) => t.role === "mtp");
          if (opts.enableMtp && mtpTensors.length === 0) {
            issues.push("MTP enabled but checkpoint contains 0 nextn/mtp tensors");
            sev = "error";
          }
          if (issues.length > 0) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "SM & MTP",
              severity: sev,
              title: rule.title,
              message: `${issues.join("; ")}. ${rule.message}`,
              fix: rule.fix,
              affectedCount: issues.length,
              affectedSamples: issues,
            });
          } else if (mtpTensors.length > 0 || opts.targetSm !== undefined) {
            findings.push({
              ruleId: rule.id,
              area: rule.area ?? "SM & MTP",
              severity: "pass",
              title: `${rule.title} — OK`,
              message: `SM target (${opts.targetSm ?? "auto"}) compatible; MTP tensors detected: ${mtpTensors.length}.`,
              fix: "No action required.",
              affectedCount: 0,
              affectedSamples: [],
            });
          }
          break;
        }

        case "engine_guard": {
          const f = evalEngineGuard(model, rule, opts, engine);
          if (f) findings.push(f);
          break;
        }
      }
    }
  }

  let errors = 0;
  let warns = 0;
  let infos = 0;
  let passes = 0;
  for (const f of findings) {
    if (f.severity === "error") errors++;
    else if (f.severity === "warn") warns++;
    else if (f.severity === "info") infos++;
    else passes++;
  }

  return {
    modelId: model.id,
    engine,
    summary: {
      status: errors > 0 ? "FAIL" : warns > 0 ? "WARN" : "PASS",
      errors,
      warns,
      infos,
      passes,
    },
    findings,
  };
}


//# sourceURL=linter-core.ts