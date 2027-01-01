import { finalizeModel, makeTensorInfo } from "./parser-core.js";
                                                          

/**
 * Generates 100% synthetic onboarding models for empty/static web launch
 * so users immediately experience the 2D tensor-map, preflight linter,
 * --tensor-type-file recipe simulator, and Arm A vs B diff before dropping local files.
 */
export function createSyntheticDemoModels()                {
  const layers = 16; // 12 GDN + 4 Full-Attention (hybrid 3:1)
  const hidden = 2560;
  const ffn = 9216;
  const vocab = 151936;
  const recurrentLayers = Array.from({ length: layers }, (_, i) => (i + 1) % 4 !== 0);

  const buildArm = (id        , label        , gdnDtype        , protectHead         )              => {
    const tensors               = [];
    tensors.push(makeTensorInfo("token_embd.weight", [hidden, vocab], protectHead ? "Q6_K" : "Q4_K", { ggufOrder: true }));
    tensors.push(makeTensorInfo("output_norm.weight", [hidden], "F32", { ggufOrder: true }));
    tensors.push(makeTensorInfo("output.weight", [hidden, vocab], protectHead ? "Q6_K" : "Q4_K", { ggufOrder: true }));

    for (let i = 0; i < layers; i++) {
      tensors.push(makeTensorInfo(`blk.${i}.attn_norm.weight`, [hidden], "F32", { ggufOrder: true }));
      tensors.push(makeTensorInfo(`blk.${i}.ffn_norm.weight`, [hidden], "F32", { ggufOrder: true }));
      if (recurrentLayers[i]) {
        tensors.push(makeTensorInfo(`blk.${i}.attn_qkv.weight`, [hidden, hidden * 2], gdnDtype, { ggufOrder: true }));
        tensors.push(makeTensorInfo(`blk.${i}.attn_gate.weight`, [hidden, hidden], gdnDtype, { ggufOrder: true }));
        tensors.push(makeTensorInfo(`blk.${i}.ssm_out.weight`, [hidden, hidden], gdnDtype, { ggufOrder: true }));
        tensors.push(makeTensorInfo(`blk.${i}.ssm_conv1d.weight`, [4, hidden], "F32", { ggufOrder: true }));
      } else {
        tensors.push(makeTensorInfo(`blk.${i}.attn_q.weight`, [hidden, hidden], "Q4_K", { ggufOrder: true }));
        tensors.push(makeTensorInfo(`blk.${i}.attn_k.weight`, [hidden, 512], "Q4_K", { ggufOrder: true }));
        tensors.push(makeTensorInfo(`blk.${i}.attn_v.weight`, [hidden, 512], "Q4_K", { ggufOrder: true }));
        tensors.push(makeTensorInfo(`blk.${i}.attn_output.weight`, [hidden, hidden], "Q4_K", { ggufOrder: true }));
      }
      tensors.push(makeTensorInfo(`blk.${i}.ffn_gate.weight`, [hidden, ffn], "Q4_K", { ggufOrder: true }));
      tensors.push(makeTensorInfo(`blk.${i}.ffn_up.weight`, [hidden, ffn], "Q4_K", { ggufOrder: true }));
      tensors.push(makeTensorInfo(`blk.${i}.ffn_down.weight`, [ffn, hidden], "Q4_K", { ggufOrder: true }));
    }

    const template =
      "{% for m in messages %}<|im_start|>{{ m.role }}\n{% if m.content %}{{ m.content }}{% endif %}<|im_end|>\n{% endfor %}";

    return finalizeModel({
      id,
      label,
      sourceFormat: "gguf",
      sourceName: `${id}.gguf`,
      metadata: {
        architecture: "qwen35",
        name: label,
        blockCount: layers,
        contextLength: 262144,
        embeddingLength: hidden,
        feedForwardLength: ffn,
        headCount: 16,
        headCountKv: 4,
        keyLength: 128,
        valueLength: 128,
        fullAttentionInterval: 4,
        ssmConvKernel: 4,
        ssmStateSize: 128,
        ssmGroupCount: 16,
        ssmTimeStepRank: 16,
        ssmInnerSize: 2048,
        recurrentLayers,
        ggufVersion: 3,
        chatTemplate: template,
        eosTokenId: 151645,
      },
      tensors,
      tokenizer: {
        hasChatTemplate: true,
        chatTemplateSource: template,
        chatTemplateLength: template.length,
      },
    });
  };

  return [
    buildArm("demo-q4km-unprotected", "Demo: Hybrid-4B Q4_K_M (GDN Q4_K — Trap)", "Q4_K", false),
    buildArm("demo-q4km-gdn-q8", "Demo: Hybrid-4B Q4_K_M + GDN Q8_0 (Protected)", "Q8_0", true),
  ];
}


//# sourceURL=demo-model.ts