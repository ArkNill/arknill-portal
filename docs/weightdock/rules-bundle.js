// Precompiled declarative rule packs & public directory for static GitHub Pages
globalThis.__WEIGHTDOCK_RULES__ = {
  "rulePacks": [
    {
      "pack_id": "engines-static",
      "pack_version": "0.1.0",
      "category": "engine",
      "rules": [
        {
          "id": "ENG-LLAMACPP-GDN-Q4KM",
          "engine": "llama.cpp",
          "severity": "warn",
          "title": "llama.cpp stock Q4_K_M downgrades GDN/SSM projections",
          "check": "engine_guard",
          "guard_key": "llamacpp_gdn_q4km",
          "message": "llama-quantize Q4_K_M leaves GDN/SSM tensors (attn_qkv_gate, ssm_beta_alpha, ssm_out) at Q4_K/Q6_K unless explicitly protected.",
          "fix": "Supply --tensor-type-file protecting GDN layers at Q8_0."
        },
        {
          "id": "ENG-LLAMACPP-MOE-SPEC",
          "engine": "llama.cpp",
          "severity": "info",
          "title": "llama.cpp MoE CPU-spill speculative draft cap",
          "check": "engine_guard",
          "guard_key": "llamacpp_moe_spec",
          "message": "When MoE experts are spilled to CPU via -ot, multi-token draft batches amplify CPU memory bandwidth stalls.",
          "fix": "Use --spec-draft-n-max 1 when running speculative decoding with CPU-offloaded MoE experts."
        },
        {
          "id": "ENG-LLAMACPP-UTF8-LOGPROBS",
          "engine": "llama.cpp",
          "severity": "warn",
          "title": "llama.cpp 1-token incomplete UTF-8 completion_probabilities omission",
          "check": "engine_guard",
          "guard_key": "llamacpp_utf8_logprobs",
          "message": "When n_predict=1 generates a leading byte of a multi-byte UTF-8 character (e.g., CJK/Korean), server-context omits completion_probabilities.",
          "fix": "Constrain single-token logprob probes with a GBNF grammar (e.g., root ::= [A-D]) or handle incomplete UTF-8 tokens explicitly."
        },
        {
          "id": "ENG-BASALT-KV-Q4",
          "engine": "basalt",
          "severity": "error",
          "title": "Basalt Qwen4 --kv q4_0 prohibition and batch RAM reservation",
          "check": "engine_guard",
          "guard_key": "basalt_guards",
          "message": "Basalt targets SM120/SM121; --kv q4_0 degrades Qwen4 accuracy, --parallel >= 2 can bypass conversation-cache-mib 0 via put_slot RAM parking, and answer_room=0 drops incomplete tool_call responses.",
          "fix": "Use --kv q8_0/fp8, always pass --ram-reserve-mib when --parallel >= 2, and enforce positive answer_room margin."
        },
        {
          "id": "ENG-STRATA-DETERMINISM",
          "engine": "strata",
          "severity": "warn",
          "title": "Strata deterministic prefill and hip-halo feature constraints",
          "check": "engine_guard",
          "guard_key": "strata_guards",
          "message": "Strata requires STRATA_PREFILL_CPU_SHARE=0 for deterministic outputs; hip-halo backend does not support DFlash2 or vision encoders.",
          "fix": "Export STRATA_PREFILL_CPU_SHARE=0 for reproducible runs and verify backend feature support before enabling vision/DFlash2."
        },
        {
          "id": "ENG-TENSORFOLD-HIP",
          "engine": "tensorfold",
          "severity": "warn",
          "title": "TensorFold gfx1151 HIP carve-out and .ql depth constraints",
          "check": "engine_guard",
          "guard_key": "tensorfold_guards",
          "message": "TensorFold on gfx1151 HIP uses 16-bit KV with fixed 64G/64G .carve_out; .ql format fails at DSpine >= 9.",
          "fix": "Keep 64G/64G carve-out alignment on gfx1151 and avoid .ql with DSpine >= 9."
        },
        {
          "id": "ENG-COLIBRI-HIP-CORRUPT",
          "engine": "colibri",
          "severity": "error",
          "title": "Colibri Linux gfx1151 HIP silent corruption (#1502) and SM120 FP4 requirement",
          "check": "engine_guard",
          "guard_key": "colibri_guards",
          "message": "Colibri Linux HIP on gfx1151 suffers silent output corruption (PPL spike #1502); SM120 FP4 requires DEEPGEMM=1.",
          "fix": "Use Vulkan GTT instead of Linux HIP on gfx1151, and set DEEPGEMM=1 when running FP4 on SM120."
        },
        {
          "id": "ENG-DS4-HALO-OOM",
          "engine": "ds4",
          "severity": "warn",
          "title": "ds4 memory ceiling on 128G UMA and gfx1151 MMQ expert limit",
          "check": "engine_guard",
          "guard_key": "ds4_guards",
          "message": "ds4 >=Q4 hits OOM on 128G Halo UMA configurations, and gfx1151 MMQ does not support <=256-expert topologies.",
          "fix": "Verify memory headroom before >=Q4 on 128G UMA and check MMQ kernel compatibility for <=256E MoE models."
        },
        {
          "id": "ENG-VLLM-SM120-MTP",
          "engine": "vllm",
          "severity": "error",
          "title": "vLLM SM120 NVFP4 KV block (#23923) and Qwen4 FP8+MTP flag (#74051)",
          "check": "engine_guard",
          "guard_key": "vllm_guards",
          "message": "NVFP4 KV cache is broken on SM120 (#23923); Qwen4 FP8 + MTP requires index_share_for_mtp_iteration=false (#74051).",
          "fix": "Use FP8 KV cache on SM120 and configure index_share_for_mtp_iteration=false for Qwen4 FP8+MTP."
        },
        {
          "id": "ENG-SGLANG-SM120",
          "engine": "sglang",
          "severity": "warn",
          "title": "SGLang SM120 KV & speculative/tool parser alignment",
          "check": "engine_guard",
          "guard_key": "sglang_guards",
          "message": "Avoid NVFP4 KV on SM120 and explicitly pair tool-call/reasoning parser flags with the target architecture.",
          "fix": "Use fp8_e4m3 KV cache and verify tool-call-parser + reasoning-parser flags before serving."
        },
        {
          "id": "ENG-TRTLLM-DFLASH2",
          "engine": "trt-llm",
          "severity": "warn",
          "title": "TRT-LLM DFlash2 unsupported and SM120 NVFP4 KV guard",
          "check": "engine_guard",
          "guard_key": "trtllm_guards",
          "message": "TensorRT-LLM does not support DFlash2 speculative decoding and should avoid NVFP4 KV on SM120.",
          "fix": "Use FP8 KV cache and standard MTP/EAGLE draft methods on TRT-LLM."
        },
        {
          "id": "ENG-EXLLAMAV3-VRAM",
          "engine": "exllamav3",
          "severity": "info",
          "title": "ExLlamaV3 CUDA-VRAM-only residency (2.5-6 bpw)",
          "check": "engine_guard",
          "guard_key": "exllamav3_guards",
          "message": "ExLlamaV3 (EXL3/EXL2) requires full CUDA VRAM residency without CPU MoE spill.",
          "fix": "Ensure total model + KV cache fits inside dedicated CUDA VRAM before targeting ExLlamaV3."
        }
      ]
    },
    {
      "pack_id": "homelab-core",
      "pack_version": "0.1.0",
      "category": "core",
      "rules": [
        {
          "id": "CORE-TENSORQ-GDN",
          "area": "TensorQ",
          "severity": "warn",
          "title": "Recurrent / GDN / SSM tensors quantized below Q8_0",
          "check": "tensor_min_bpw",
          "roles": [
            "gdn"
          ],
          "min_bpw": 8,
          "exclude_dtypes": [
            "F32",
            "F16",
            "BF16"
          ],
          "message": "Hybrid linear-attention / GDN / SSM projection weights (attn_qkv_gate, ssm_beta_alpha, ssm_out) degrade disproportionately below Q8_0; stock Q4_K_M downgrades them by default.",
          "fix": "Protect GDN projections at Q8_0 via --tensor-type-file (attn_qkv_gate\\.weight=q8_0, ssm_beta_alpha\\.weight=q8_0, ssm_out\\.weight=q8_0)."
        },
        {
          "id": "CORE-TENSORQ-HEAD-EMB",
          "area": "TensorQ",
          "severity": "warn",
          "title": "lm_head (output) or token_embd quantized below Q6_K",
          "check": "tensor_min_bpw",
          "roles": [
            "lm_head",
            "embed"
          ],
          "min_bpw": 6,
          "exclude_dtypes": [
            "F32",
            "F16",
            "BF16"
          ],
          "message": "Aggressive quantization of token_embd or output (lm_head) below Q6_K increases tail-token perplexity and multilingual drift.",
          "fix": "Keep token_embd.weight and output.weight at Q6_K or Q8_0 (--output-tensor-type q8_0 --token-embedding-type q6_K)."
        },
        {
          "id": "CORE-TENSORQ-ROUTER",
          "area": "TensorQ",
          "severity": "error",
          "title": "MoE router / gate or shared expert quantized too aggressively",
          "check": "tensor_min_bpw",
          "roles": [
            "moe_router",
            "moe_shared"
          ],
          "min_bpw": 7.5,
          "exclude_dtypes": [
            "F32",
            "F16",
            "BF16"
          ],
          "message": "MoE router gates and shared experts control token routing stability; quantizing them below Q8_0/FP8/F16 causes routing collapse.",
          "fix": "Keep ffn_gate_inp and ffn_*_shexp tensors at F16/F32 or Q8_0."
        },
        {
          "id": "CORE-TENSORQ-NORM",
          "area": "TensorQ",
          "severity": "error",
          "title": "Normalization weights quantized below F16",
          "check": "tensor_min_bpw",
          "roles": [
            "norm"
          ],
          "min_bpw": 16,
          "message": "LayerNorm / RMSNorm 1D vectors are tiny (<0.1% of size) and must stay F32/F16/BF16.",
          "fix": "Do not override norm tensors in --tensor-type-file; keep them in F32."
        },
        {
          "id": "CORE-KVQUANT-POLICY",
          "area": "KVQuant",
          "severity": "warn",
          "title": "Unsafe KV-cache quantization or missing Flash Attention flag",
          "check": "kv_quant_policy",
          "message": "q4_0 KV cache degrades long-context precision; llama.cpp -ctk/-ctv requires -fa (Flash Attention); FP8 KV requires SM89+ hardware.",
          "fix": "Default to q8_0 or fp8_e4m3 KV cache with Flash Attention enabled (-fa on -ctk q8_0 -ctv q8_0)."
        },
        {
          "id": "CORE-CALIB-KO",
          "area": "CalibKO",
          "severity": "warn",
          "title": "Sub-4 bpw quantization multilingual / CJK drift risk",
          "check": "effective_bpw_floor",
          "min_bpw": 4,
          "message": "Effective weight precision below 4.0 bpw (especially with English-only imatrix) raises Korean/CJK script-mixing and code degradation risk.",
          "fix": "Prefer >=4.0 bpw for general serving, or calibrate with a balanced multilingual + code imatrix and verify KLD / script-leak smoke tests."
        },
        {
          "id": "CORE-MOE-OT-REGEX",
          "area": "MoE-ot",
          "severity": "error",
          "title": "Offload (-ot) regex matches zero tensors or offloads attention to CPU",
          "check": "ot_regex_audit",
          "message": "An -ot regex typo can silently match 0 tensors (causing OOM) or offload full-attention projections to CPU (collapsing decode TPS).",
          "fix": "Preview every -ot regex against the actual GGUF tensor table and keep attn_* / ssm_* on GPU while spilling only ffn_.*_exps to CPU."
        },
        {
          "id": "CORE-UMA-PLE",
          "area": "UMA/PLE",
          "severity": "info",
          "title": "Unified Memory (UMA) mmap stall and Per-Layer Embedding (PLE) placement",
          "check": "uma_ple_guard",
          "message": "On UMA systems, mmap page-faults can stall cold load; models with Per-Layer Embeddings (PLE) benefit from controlled host-RAM pinning when VRAM is tight.",
          "fix": "Test --no-mmap on UMA hosts and inspect per-layer embedding tensor footprints before forcing full GPU residency."
        },
        {
          "id": "CORE-MULTIGPU-GPU0",
          "area": "MultiGPU",
          "severity": "warn",
          "title": "Multi-GPU GPU0 headroom imbalance (lm_head + KV concentration)",
          "check": "multigpu_headroom",
          "message": "GPU0 holds embeddings, lm_head, and scratch buffers in addition to assigned layers; equal --tensor-split without GPU0 padding triggers OOM.",
          "fix": "Reserve 10-15% extra headroom on GPU0 and verify P2P / PCIe topology before enabling tensor-parallel execution."
        },
        {
          "id": "CORE-VRAM-SWA",
          "area": "VRAM/SWA",
          "severity": "warn",
          "title": "Total VRAM budget (weights + KV + SWA/recurrent + CUDA graph) approaches capacity",
          "check": "vram_budget_check",
          "message": "Long context, concurrent slots, --swa-full, and CUDA graphs add substantial VRAM beyond raw weight size.",
          "fix": "Reduce context length or parallel slots, quantize KV to q8_0/fp8, or spill selected MoE expert layers via -ot."
        },
        {
          "id": "CORE-TEMPLATE-JINJA",
          "area": "Template",
          "severity": "warn",
          "title": "Chat template syntax, Jinja flag, or BOS/EOS/EOG mismatch",
          "check": "template_and_eog",
          "message": "Missing --jinja or broken/mismatched chat_template, BOS, or EOS/EOG definitions silently corrupt multi-turn and tool-calling prompts.",
          "fix": "Validate chat_template.jinja balanced tags/delimiters, pass --jinja on llama-server, and align EOG tokens with tokenizer_config.json."
        },
        {
          "id": "CORE-THINK-TOOL",
          "area": "ThinkTool",
          "severity": "info",
          "title": "Reasoning / tool-call parser alignment check",
          "check": "think_tool_parser",
          "message": "Mismatched reasoning/tool parsers cause runaway thinking loops or malformed tool_calls JSON.",
          "fix": "Match engine reasoning/tool parser flags to the model family (e.g., qwen3/qwen35 reasoning & Hermes/Qwen tool syntax)."
        },
        {
          "id": "CORE-EOG-SAMP",
          "area": "EOG/Samp",
          "severity": "warn",
          "title": "Missing EOG stop token or high repeat_penalty distortion",
          "check": "eog_sampling_guard",
          "message": "Missing EOS/EOG tokens or repeat_penalty > 1.1 causes runaway repetition or premature truncation in agglutinative languages like Korean.",
          "fix": "Verify eos_token_id / <|im_end|> EOG mapping and keep repeat_penalty <= 1.1 (prefer 1.0-1.05)."
        },
        {
          "id": "CORE-LORA-MERGE",
          "area": "LoRA/Abl",
          "severity": "error",
          "title": "LoRA adapter compatibility, 4-bit direct merge, or target_modules drift",
          "check": "lora_adapter_audit",
          "message": "Direct 4-bit LoRA merging, FP16 overflow, tie_word_embeddings drift, or missing target_modules silently corrupts merged weights.",
          "fix": "Merge LoRA adapters in BF16/F32 on the exact matching base config, verify target_modules against base tensors, and run pre/post KLD checks."
        },
        {
          "id": "CORE-SM-MTP",
          "area": "SM & MTP",
          "severity": "warn",
          "title": "Target GPU SM architecture compatibility and MTP (nextn) tensor presence",
          "check": "sm_and_mtp_audit",
          "message": "FP8/NVFP4/Marlin kernels fail or silently fall back on incompatible SM levels; enabling MTP requires nextn/mtp tensors in the checkpoint.",
          "fix": "Verify GPU SM level (SM89+ for FP8, SM120+ for native NVFP4) and confirm blk.*.nextn.* / mtp.* tensors before enabling speculative MTP."
        }
      ]
    }
  ],
  "deepLinksConfig": {
    "schema": "preflight-ide-deeplinks-v1",
    "base_url": "https://arknill.github.io",
    "ark_path": "/open-weight-model-ark-202612",
    "chronicle_path": "/llm-chronicle",
    "routes": {
      "workbench_quants": "{base}{ark}/?lang={lang}#/wb/{slug}?sub=quants",
      "workbench_blueprint": "{base}{ark}/?lang={lang}#/wb/{slug}?sub=blueprint",
      "atlas_arch": "{base}{ark}/atlas/?lang={lang}#/arch/{family}?slug={slug}",
      "atlas_mech": "{base}{ark}/atlas/?lang={lang}#/matrix?mech={mech}",
      "xray_model": "{base}{ark}/xray/?lang={lang}#/model/{slug}",
      "xray_layer": "{base}{ark}/xray/?lang={lang}#/model/{slug}/layer/{layer}",
      "chronicle_entity": "{base}{chronicle}/?lang={lang}#/entity/{entity}"
    },
    "arch_defaults": {
      "qwen35": {
        "family": "qwen35-hybrid",
        "slug": "qwen3-5-4b",
        "mech": "gdn-hybrid",
        "chronicle_entity": "qwen3-5"
      },
      "qwen3_5": {
        "family": "qwen35-hybrid",
        "slug": "qwen3-5-4b",
        "mech": "gdn-hybrid",
        "chronicle_entity": "qwen3-5"
      },
      "qwen35moe": {
        "family": "qwen35-hybrid-moe",
        "slug": "qwen3-5-35b-a3b",
        "mech": "gdn-hybrid",
        "chronicle_entity": "qwen3-5"
      },
      "qwen3": {
        "family": "qwen3",
        "slug": "qwen3-8b",
        "mech": "gqa",
        "chronicle_entity": "qwen3"
      },
      "qwen3moe": {
        "family": "qwen3-moe",
        "slug": "qwen3-30b-a3b",
        "mech": "moe-fine",
        "chronicle_entity": "qwen3"
      },
      "qwen2": {
        "family": "qwen2",
        "slug": "qwen2-5-7b",
        "mech": "gqa",
        "chronicle_entity": "qwen2-5"
      },
      "llama": {
        "family": "llama",
        "slug": "llama-3-1-8b",
        "mech": "gqa",
        "chronicle_entity": "llama-3"
      },
      "deepseek2": {
        "family": "deepseek-mla-moe",
        "slug": "deepseek-v3",
        "mech": "mla",
        "chronicle_entity": "deepseek-v3"
      },
      "gemma3": {
        "family": "gemma3",
        "slug": "gemma-3-27b",
        "mech": "swa-hybrid",
        "chronicle_entity": "gemma-3"
      },
      "gemma4": {
        "family": "gemma4",
        "slug": "gemma-4-26b-a4b",
        "mech": "ple",
        "chronicle_entity": "gemma-4"
      }
    }
  },
  "directory": [
    {
      "repo": "ggml-org/llama.cpp",
      "category": "mainstream-engine",
      "url": "https://github.com/ggml-org/llama.cpp",
      "focus": "GGUF -ot, -fa, -ctk, --jinja, --tensor-type-file, PR #15550 --target-bpw"
    },
    {
      "repo": "vllm-project/vllm",
      "category": "mainstream-engine",
      "url": "https://github.com/vllm-project/vllm",
      "focus": "TP, FP8, NVFP4, PLE, MTP server flag linting"
    },
    {
      "repo": "sgl-project/sglang",
      "category": "mainstream-engine",
      "url": "https://github.com/sgl-project/sglang",
      "focus": "MoE, FP8, speculative decoding & tool-call parser checks"
    },
    {
      "repo": "niko1221/strata",
      "category": "custom-engine",
      "url": "https://github.com/niko1221/strata",
      "focus": "MoE offload, SF4/MX8/IQ, deterministic prefill"
    },
    {
      "repo": "jesdga95/basalt",
      "category": "custom-engine",
      "url": "https://github.com/jesdga95/basalt",
      "focus": "CUDA NVFP4/IQ MoE, P2P, KV & RAM reservation guard"
    },
    {
      "repo": "jundot/omlx",
      "category": "custom-engine",
      "url": "https://github.com/jundot/omlx",
      "focus": "MLX + MTP, Apple/UMA memory budgeting"
    },
    {
      "repo": "huggingface/peft",
      "category": "lora",
      "url": "https://github.com/huggingface/peft",
      "focus": "LoRA / QLoRA adapter config & merge compatibility"
    },
    {
      "repo": "eugr/spark-vllm-docker",
      "category": "offload",
      "url": "https://github.com/eugr/spark-vllm-docker",
      "focus": "DGX Spark SM121 UMA serving recipes"
    },
    {
      "repo": "flashinfer-ai/flashinfer",
      "category": "kernel",
      "url": "https://github.com/flashinfer-ai/flashinfer",
      "focus": "FP4 & attention kernel SM architecture compatibility"
    },
    {
      "repo": "openaccess-ai-collective/axolotl",
      "category": "training",
      "url": "https://github.com/openaccess-ai-collective/axolotl",
      "focus": "QLoRA / BF16 / NCCL training configuration lint"
    },
    {
      "repo": "wjsghk7664/amperexceed",
      "category": "custom-engine",
      "url": "https://github.com/wjsghk7664/amperexceed",
      "focus": "SM86 FITQ inference engine"
    },
    {
      "repo": "felix-lee86/ds_sm86",
      "category": "custom-engine",
      "url": "https://github.com/felix-lee86/ds_sm86",
      "focus": "SM86 FITQ + INT8-KV MoE engine"
    },
    {
      "repo": "dfveloper/aikar-engine",
      "category": "custom-engine",
      "url": "https://github.com/dfveloper/aikar-engine",
      "focus": "SM70 Volta GGUF FP16 engine"
    },
    {
      "repo": "micrinf/micrinf",
      "category": "custom-engine",
      "url": "https://github.com/micrinf/micrinf",
      "focus": "MLX/CUDA MoE + MTP KLD verification"
    },
    {
      "repo": "p-e-w/heretic",
      "category": "abliteration",
      "url": "https://github.com/p-e-w/heretic",
      "focus": "Abliteration weight surgery & pre/post KLD checks"
    },
    {
      "repo": "nixcat-dev/adamant",
      "category": "custom-engine",
      "url": "https://github.com/nixcat-dev/adamant",
      "focus": "SM89 Ada IQ4_XS MoE inference"
    },
    {
      "repo": "kea9997/qalt",
      "category": "custom-engine",
      "url": "https://github.com/kea9997/qalt",
      "focus": "NVFP4/GGUF MoE + MTP inference"
    },
    {
      "repo": "tbvjvsladla/easy_vllm_simulator",
      "category": "vram-sim",
      "url": "https://github.com/tbvjvsladla/easy_vllm_simulator",
      "focus": "vLLM NVFP4 & GDN VRAM estimation reference"
    },
    {
      "repo": "kg5375081-droid/basalt-server-manager-gui",
      "category": "ui-reference",
      "url": "https://github.com/kg5375081-droid/basalt-server-manager-gui",
      "focus": "Local KV/VRAM server manager UI reference"
    },
    {
      "repo": "turboderp-org/exllamav3",
      "category": "quantization",
      "url": "https://github.com/turboderp-org/exllamav3",
      "focus": "EXL3/EXL2 quantization (2.5-6 bpw CUDA VRAM)"
    }
  ]
};
