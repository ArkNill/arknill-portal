                                                          

function tierFromBpw(bpw        )            {
  if (bpw >= 16.0) return "full";
  if (bpw >= 7.5) return "high";
  if (bpw >= 5.2) return "mid";
  if (bpw >= 4.0) return "q4";
  if (bpw > 0) return "low";
  return "unknown";
}

function makeSpec(id        , name        , blockSize        , typeSize        )               {
  const bpw = (typeSize * 8) / blockSize;
  return { id, name, blockSize, typeSize, bpw, tier: tierFromBpw(bpw) };
}

/**
 * Exact GGML quantization block sizes and byte sizes aligned with upstream ggml.c.
 */
export const GGML_TYPES                          = [
  makeSpec(0, "F32", 1, 4),
  makeSpec(1, "F16", 1, 2),
  makeSpec(2, "Q4_0", 32, 18),
  makeSpec(3, "Q4_1", 32, 20),
  makeSpec(6, "Q5_0", 32, 22),
  makeSpec(7, "Q5_1", 32, 24),
  makeSpec(8, "Q8_0", 32, 34),
  makeSpec(9, "Q8_1", 32, 36),
  makeSpec(10, "Q2_K", 256, 84),
  makeSpec(11, "Q3_K", 256, 110),
  makeSpec(12, "Q4_K", 256, 144),
  makeSpec(13, "Q5_K", 256, 176),
  makeSpec(14, "Q6_K", 256, 210),
  makeSpec(15, "Q8_K", 256, 292),
  makeSpec(16, "IQ2_XXS", 256, 66),
  makeSpec(17, "IQ2_XS", 256, 74),
  makeSpec(18, "IQ3_XXS", 256, 98),
  makeSpec(19, "IQ1_S", 256, 50),
  makeSpec(20, "IQ4_NL", 32, 18),
  makeSpec(21, "IQ3_S", 256, 110),
  makeSpec(22, "IQ2_S", 256, 82),
  makeSpec(23, "IQ4_XS", 256, 136),
  makeSpec(24, "I8", 1, 1),
  makeSpec(25, "I16", 1, 2),
  makeSpec(26, "I32", 1, 4),
  makeSpec(27, "I64", 1, 8),
  makeSpec(28, "F64", 1, 8),
  makeSpec(29, "IQ1_M", 256, 56),
  makeSpec(30, "BF16", 1, 2),
  makeSpec(34, "TQ1_0", 256, 54),
  makeSpec(35, "TQ2_0", 256, 66),
  makeSpec(39, "MXFP4", 32, 17),
];

// Safetensors / HF / custom-engine dtype aliases
const EXTRA_SPECS                          = [
  makeSpec(100, "FP8", 1, 1),
  makeSpec(101, "F8_E4M3", 1, 1),
  makeSpec(102, "F8_E5M2", 1, 1),
  makeSpec(103, "NVFP4", 16, 9), // 4-bit payload + 8-bit FP8 E4M3 scale per 16 values (~4.5 bpw)
  makeSpec(104, "FP4", 16, 9),
  makeSpec(105, "U8", 1, 1),
  makeSpec(106, "U16", 1, 2),
  makeSpec(107, "U32", 1, 4),
  makeSpec(108, "U64", 1, 8),
  makeSpec(109, "BOOL", 1, 1),
  makeSpec(110, "Q4_K_M", 256, 144),
  makeSpec(111, "Q4_K_S", 256, 144),
  makeSpec(112, "Q5_K_M", 256, 176),
  makeSpec(113, "Q5_K_S", 256, 176),
  makeSpec(114, "Q3_K_M", 256, 110),
  makeSpec(115, "Q3_K_L", 256, 110),
  makeSpec(116, "Q3_K_S", 256, 110),
];

export const GGML_TYPE_BY_ID = new Map                      (
  GGML_TYPES.map((s) => [s.id, s]),
);

const TYPE_BY_UPPER = new Map                      ();
for (const spec of [...GGML_TYPES, ...EXTRA_SPECS]) {
  TYPE_BY_UPPER.set(spec.name.toUpperCase(), spec);
}

const ALIASES                         = {
  FLOAT32: "F32",
  FLOAT: "F32",
  FP32: "F32",
  FLOAT16: "F16",
  HALF: "F16",
  FP16: "F16",
  BFLOAT16: "BF16",
  INT8: "I8",
  INT16: "I16",
  INT32: "I32",
  INT64: "I64",
  UINT8: "U8",
  UINT16: "U16",
  UINT32: "U32",
  UINT64: "U64",
  FLOAT64: "F64",
  FP64: "F64",
  FLOAT8_E4M3FN: "F8_E4M3",
  FLOAT8_E5M2: "F8_E5M2",
  FP8_E4M3: "F8_E4M3",
  FP8_E5M2: "F8_E5M2",
  Q4_K_M: "Q4_K",
  Q4_K_S: "Q4_K",
  Q5_K_M: "Q5_K",
  Q5_K_S: "Q5_K",
  Q3_K_M: "Q3_K",
  Q3_K_L: "Q3_K",
  Q3_K_S: "Q3_K",
  Q2_K_S: "Q2_K",
};

export function normalizeDtype(raw        )         {
  const upper = raw.trim().toUpperCase();
  return Object.hasOwn(ALIASES, upper) ? ALIASES[upper] : upper;
}

export function getGgmlSpec(dtype        )               {
  const norm = normalizeDtype(dtype);
  const found = TYPE_BY_UPPER.get(norm);
  if (found) return found;
  return { id: -1, name: norm || "UNKNOWN", blockSize: 1, typeSize: 2, bpw: 16, tier: "unknown" };
}

export function ggmlTypeNameFromId(id        )         {
  return GGML_TYPE_BY_ID.get(id)?.name ?? `TYPE_${id}`;
}

export function computeNumel(shape                   )         {
  if (shape.length === 0) return 0;
  let n = 1;
  for (const d of shape) {
    if (!Number.isFinite(d) || d <= 0) return 0;
    n *= d;
  }
  return n;
}

/**
 * Computes exact GGML storage bytes for a tensor of `shape` and `dtype`.
 * GGML quantizes per row along the contiguous dimension (`ne[0]` in GGUF order,
 * `shape[shape.length - 1]` in PyTorch/HF order) and NEVER merges blocks across rows.
 */
export function computeTensorBytes(
  shape                   ,
  dtype        ,
  opts                          ,
)         {
  const numel = computeNumel(shape);
  if (numel === 0) return 0;
  const spec = getGgmlSpec(dtype);
  if (spec.blockSize === 1) {
    return numel * spec.typeSize;
  }
  const rowDim = opts?.ggufOrder ? shape[0] : shape[shape.length - 1];
  if (!Number.isFinite(rowDim) || rowDim <= 0) return 0;
  const rows = numel / rowDim;
  const blocksPerRow = Math.ceil(rowDim / spec.blockSize);
  return rows * blocksPerRow * spec.typeSize;
}

export function kvCacheBytesPerElement(kvType        )         {
  const norm = kvType.trim().toLowerCase();
  if (norm === "f32" || norm === "fp32") return 4.0;
  if (norm === "f16" || norm === "fp16" || norm === "bf16") return 2.0;
  if (norm === "q8_0") return 34 / 32; // 1.0625 B/elem
  if (norm === "fp8" || norm === "fp8_e4m3" || norm === "f8_e4m3" || norm === "fp8_e5m2") return 1.0;
  if (norm === "q5_0") return 22 / 32;
  if (norm === "q5_1") return 24 / 32;
  if (norm === "q4_0") return 18 / 32; // 0.5625 B/elem
  if (norm === "q4_1") return 20 / 32;
  if (norm === "nvfp4" || norm === "fp4") return 9 / 16;
  return 2.0;
}

export function formatBytesGiB(bytes        )         {
  return `${(bytes / (1024 ** 3)).toFixed(2)} GiB`;
}

export function formatBytesMiB(bytes        )         {
  return `${(bytes / (1024 ** 2)).toFixed(2)} MiB`;
}


//# sourceURL=ggml.ts