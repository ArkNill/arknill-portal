import {
  computeNumel,
  computeTensorBytes,
  getGgmlSpec,
  ggmlTypeNameFromId,
  normalizeDtype,
} from "./ggml.js";
import { classifyTensorRole, extractLayerIndex } from "./topology.js";
             
                  
                    
                
              
             
             
                   
                    

export const GGUF_MAGIC = 0x46554747; // "GGUF" little-endian
export const MAX_GGUF_HEADER_BYTES = 128 * 1024 * 1024; // 128 MiB guard
export const MAX_SAFETENSORS_HEADER_BYTES = 64 * 1024 * 1024; // 64 MiB guard
export const MAX_STRING_BYTES = 8 * 1024 * 1024;
export const MAX_TENSORS = 500_000;
export const MAX_KV_COUNT = 100_000;
export const MAX_TENSOR_DIMS = 16;
export const MAX_GGUF_ARRAY_DEPTH = 8;
export const MAX_GGUF_ARRAY_COUNT = 2_000_000;
export const MAX_GGUF_ARRAY_MATERIALIZE = 4096;
export const MAX_GGUF_TOTAL_ARRAY_ITEMS = 2_000_000;
export const MAX_GGUF_MATERIALIZED_ITEMS = 65_536;

const UTF8_DECODER = new TextDecoder("utf-8");
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

function safeNonNegBigInt(val        , label        )         {
  if (
    typeof val !== "number" ||
    !Number.isFinite(val) ||
    !Number.isInteger(val) ||
    !Number.isSafeInteger(val) ||
    val < 0
  ) {
    throw new Error(`Invalid non-integer or out-of-range value for ${label}: ${String(val)}`);
  }
  return BigInt(val);
}

function validateTensorShape(rawShape         , tensorName        )           {
  if (!Array.isArray(rawShape)) {
    throw new Error(`Invalid tensor shape for ${tensorName}: expected array`);
  }
  if (rawShape.length > MAX_TENSOR_DIMS) {
    throw new Error(`Invalid tensor shape rank (${rawShape.length}) for ${tensorName}`);
  }
  const out           = [];
  for (const d of rawShape) {
    if (typeof d !== "number" || !Number.isInteger(d) || d < 0 || !Number.isSafeInteger(d)) {
      throw new Error(`Invalid tensor dimension in shape for ${tensorName}`);
    }
    out.push(d);
  }
  return out;
}

/**
 * Environment-agnostic random-access byte slice reader.
 * Implemented by Node fs.FileHandle on CLI/server and File.prototype.slice() in browsers.
 */
                             
                        
                                                                 
 

/**
 * Environment-agnostic directory reader for HF / LoRA bundles.
 * Implemented by Node fs/promises or browser FileList / FileSystemDirectoryEntry.
 */
                             
                        
                                 
                                                   
                                             
 

export function baseNameOnly(rawPath        )         {
  const cleaned = String(rawPath || "").replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned || "model";
}

/**
 * Zero-copy chunked reader over any ByteReader.
 * Reads ONLY header bytes sequentially in small chunks; never touches tensor payload bytes.
 */
class ChunkedByteReader {
                   reader            ;
                   fileSize        ;
          buf             = new Uint8Array(0);
          view           = new DataView(this.buf.buffer, 0, 0);
          bufOffset = 0;
          filePos = 0;
          totalSkippedBytes = 0;
                   chunkSize        ;

  constructor(reader            , chunkSize = 64 * 1024) {
    if (!Number.isFinite(reader.size) || !Number.isInteger(reader.size) || reader.size < 0 || !Number.isSafeInteger(reader.size)) {
      throw new Error(`Invalid GGUF file size: ${String(reader.size)}`);
    }
    this.reader = reader;
    this.fileSize = reader.size;
    this.chunkSize = chunkSize;
  }

  get offset()         {
    return this.filePos - (this.buf.length - this.bufOffset);
  }

          setBuf(next            )       {
    this.buf = next;
    this.view = new DataView(next.buffer, next.byteOffset, next.byteLength);
    this.bufOffset = 0;
  }

          async ensure(n        )                {
    if (this.offset + n > MAX_GGUF_HEADER_BYTES) {
      throw new Error(`GGUF header exceeds safety limit (${MAX_GGUF_HEADER_BYTES} bytes)`);
    }
    if (this.offset + n > this.fileSize) {
      throw new Error(`Unexpected EOF while reading GGUF header (need ${n} bytes at offset ${this.offset})`);
    }
    const avail = this.buf.length - this.bufOffset;
    if (avail >= n) return;

    const remaining = this.buf.subarray(this.bufOffset);
    const toRead = Math.min(
      this.fileSize - this.filePos,
      Math.max(this.chunkSize, n - avail),
    );
    const chunk = await this.reader.readSlice(this.filePos, toRead);
    this.filePos += chunk.byteLength;

    const next = new Uint8Array(remaining.byteLength + chunk.byteLength);
    next.set(remaining, 0);
    next.set(chunk, remaining.byteLength);
    this.setBuf(next);

    if (this.buf.length < n) {
      throw new Error(`Truncated GGUF header: needed ${n} bytes, got ${this.buf.length}`);
    }
  }

  async skip(n        )                {
    if (typeof n !== "number" || !Number.isFinite(n) || !Number.isInteger(n) || !Number.isSafeInteger(n) || n < 0) {
      throw new Error(`Invalid GGUF skip length: ${String(n)}`);
    }
    if (n === 0) return;
    if (this.offset + n > MAX_GGUF_HEADER_BYTES || this.totalSkippedBytes + n > MAX_GGUF_HEADER_BYTES) {
      throw new Error(`GGUF header exceeds safety limit (${MAX_GGUF_HEADER_BYTES} bytes) while skipping ${n} bytes`);
    }
    if (this.offset + n > this.fileSize) {
      throw new Error(`Unexpected EOF skipping ${n} bytes at offset ${this.offset}`);
    }
    this.totalSkippedBytes += n;
    const avail = this.buf.length - this.bufOffset;
    if (n <= avail) {
      this.bufOffset += n;
      return;
    }
    const advanceFile = n - avail;
    this.filePos += advanceFile;
    this.setBuf(new Uint8Array(0));
  }

  async readU8()                  {
    await this.ensure(1);
    const v = this.view.getUint8(this.bufOffset);
    this.bufOffset += 1;
    return v;
  }

  async readI8()                  {
    await this.ensure(1);
    const v = this.view.getInt8(this.bufOffset);
    this.bufOffset += 1;
    return v;
  }

  async readU16()                  {
    await this.ensure(2);
    const v = this.view.getUint16(this.bufOffset, true);
    this.bufOffset += 2;
    return v;
  }

  async readI16()                  {
    await this.ensure(2);
    const v = this.view.getInt16(this.bufOffset, true);
    this.bufOffset += 2;
    return v;
  }

  async readU32()                  {
    await this.ensure(4);
    const v = this.view.getUint32(this.bufOffset, true);
    this.bufOffset += 4;
    return v;
  }

  async readI32()                  {
    await this.ensure(4);
    const v = this.view.getInt32(this.bufOffset, true);
    this.bufOffset += 4;
    return v;
  }

  async readF32()                  {
    await this.ensure(4);
    const v = this.view.getFloat32(this.bufOffset, true);
    this.bufOffset += 4;
    return v;
  }

  async readF64()                  {
    await this.ensure(8);
    const v = this.view.getFloat64(this.bufOffset, true);
    this.bufOffset += 8;
    return v;
  }

  async readU64BigInt()                  {
    await this.ensure(8);
    const v = this.view.getBigUint64(this.bufOffset, true);
    this.bufOffset += 8;
    return v;
  }

  async readU64Number()                  {
    const v = await this.readU64BigInt();
    if (v > MAX_SAFE_BIGINT) {
      throw new Error(`GGUF u64 value exceeds safe JS integer: ${v.toString()}`);
    }
    return Number(v);
  }

  async readI64Number()                  {
    await this.ensure(8);
    const v = this.view.getBigInt64(this.bufOffset, true);
    this.bufOffset += 8;
    if (v > MAX_SAFE_BIGINT || v < MIN_SAFE_BIGINT) {
      throw new Error(`GGUF i64 value exceeds safe JS integer: ${v.toString()}`);
    }
    return Number(v);
  }

  async readString(skipPayload = false)                  {
    const len = await this.readU64Number();
    if (len > MAX_STRING_BYTES) {
      throw new Error(`GGUF string length exceeds safety cap: ${len}`);
    }
    if (skipPayload) {
      await this.skip(len);
      return "";
    }
    await this.ensure(len);
    const slice = this.buf.subarray(this.bufOffset, this.bufOffset + len);
    const str = UTF8_DECODER.decode(slice);
    this.bufOffset += len;
    return str;
  }
}

const FIXED_VALUE_SIZES                         = {
  0: 1, // UINT8
  1: 1, // INT8
  2: 2, // UINT16
  3: 2, // INT16
  4: 4, // UINT32
  5: 4, // INT32
  6: 4, // FLOAT32
  7: 1, // BOOL
  10: 8, // UINT64
  11: 8, // INT64
  12: 8, // FLOAT64
};

                          
                              
                                
 

async function readGgufValue(
  reader                   ,
  vtype        ,
  keyHint        ,
  depth = 0,
  budget                 = {
    arrayItemsRemaining: MAX_GGUF_TOTAL_ARRAY_ITEMS,
    materializedRemaining: MAX_GGUF_MATERIALIZED_ITEMS,
  },
)                   {
  switch (vtype) {
    case 0: return reader.readU8();
    case 1: return reader.readI8();
    case 2: return reader.readU16();
    case 3: return reader.readI16();
    case 4: return reader.readU32();
    case 5: return reader.readI32();
    case 6: return reader.readF32();
    case 7: return (await reader.readU8()) !== 0;
    case 8: return reader.readString(false);
    case 10: return reader.readU64Number();
    case 11: return reader.readI64Number();
    case 12: return reader.readF64();
    case 9: {
      if (depth >= MAX_GGUF_ARRAY_DEPTH) {
        throw new Error(`GGUF nested array depth exceeds safety limit (${MAX_GGUF_ARRAY_DEPTH}) for ${keyHint}`);
      }
      const elemType = await reader.readU32();
      const count = await reader.readU64Number();
      if (count > MAX_GGUF_ARRAY_COUNT) {
        throw new Error(`GGUF array count exceeds safety cap: ${count} for ${keyHint}`);
      }
      const isBulkOrLarge =
        (count > 512 && (keyHint.startsWith("tokenizer.ggml.") || elemType === 8)) ||
        count > MAX_GGUF_ARRAY_MATERIALIZE ||
        count > budget.materializedRemaining;
      if (isBulkOrLarge) {
        const fixed = FIXED_VALUE_SIZES[elemType];
        if (fixed !== undefined) {
          await reader.skip(fixed * count);
        } else if (elemType === 8) {
          budget.arrayItemsRemaining -= count;
          if (budget.arrayItemsRemaining < 0) {
            throw new Error(`GGUF total array element budget exceeded while skipping ${keyHint}`);
          }
          for (let i = 0; i < count; i++) {
            await reader.readString(true);
          }
        } else {
          budget.arrayItemsRemaining -= count;
          if (budget.arrayItemsRemaining < 0) {
            throw new Error(`GGUF total array element budget exceeded while skipping ${keyHint}`);
          }
          for (let i = 0; i < count; i++) {
            await readGgufValue(reader, elemType, keyHint, depth + 1, budget);
          }
        }
        return { __skippedArray: true, elemType, count };
      }
      budget.arrayItemsRemaining -= count;
      if (budget.arrayItemsRemaining < 0) {
        throw new Error(`GGUF total array element budget exceeded for ${keyHint}`);
      }
      budget.materializedRemaining -= count;
      const arr            = [];
      for (let i = 0; i < count; i++) {
        arr.push(await readGgufValue(reader, elemType, keyHint, depth + 1, budget));
      }
      return arr;
    }
    default:
      throw new Error(`Unknown GGUF metadata value type ${vtype} for key ${keyHint}`);
  }
}

export function finalizeModel(
  base                                                                                                 ,
  opts                                  ,
)              {
  let totalParams = 0;
  let totalBytes = 0;
  const dtypeCounts                         = {};
  const roleCounts                         = {};

  for (const t of base.tensors) {
    totalParams += t.numel;
    totalBytes += t.bytes;
    dtypeCounts[t.dtype] = (dtypeCounts[t.dtype] ?? 0) + 1;
    roleCounts[t.role] = (roleCounts[t.role] ?? 0) + 1;
  }

  if (totalBytes === 0 && opts?.totalBytesFallback && opts.totalBytesFallback > 0) {
    totalBytes = opts.totalBytesFallback;
  }

  return {
    ...base,
    totalParams,
    totalBytes,
    effectiveBpw: totalParams > 0 ? (totalBytes * 8) / totalParams : 0,
    dtypeCounts,
    roleCounts,
  };
}

export function makeTensorInfo(
  name        ,
  shape          ,
  rawDtype        ,
  opts    
                           
                  
                              
                    
                           
                           
                        
   ,
)             {
  const validShape = validateTensorShape(shape, name);
  const dtype = normalizeDtype(rawDtype);
  const spec = getGgmlSpec(dtype);
  const numel = computeNumel(validShape);
  const bytes = opts?.bytesOverride ?? computeTensorBytes(validShape, dtype, { ggufOrder: opts?.ggufOrder });
  const layer = extractLayerIndex(name);
  const role = opts?.roleOverride ?? classifyTensorRole(name, validShape, opts?.mtpStartLayer);
  return {
    name,
    shape: validShape,
    numel,
    dtype,
    bytes,
    bpw: numel > 0 ? (bytes * 8) / numel : spec.bpw,
    tier: spec.tier,
    layer,
    role,
    kind: opts?.kind,
    offset: opts?.offset,
    payloadSha256: opts?.payloadSha256,
  };
}

function numOrUndef(v         )                     {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function strOrUndef(v         )                     {
  return typeof v === "string" ? v : undefined;
}

/**
 * Zero-copy binary GGUF v2/v3 header parser over any ByteReader (Node or Browser).
 */
export async function parseGgufReader(
  byteReader            ,
  fileName        ,
  id         ,
  opts                                                          ,
)                       {
  const reader = new ChunkedByteReader(byteReader, opts?.chunkSize ?? 64 * 1024);
  const magic = await reader.readU32();
  if (magic !== GGUF_MAGIC) {
    throw new Error(`Invalid GGUF magic: 0x${magic.toString(16)}`);
  }
  const version = await reader.readU32();
  if (version !== 2 && version !== 3) {
    throw new Error(`Unsupported GGUF version: ${version} (expected 2 or 3)`);
  }
  const tensorCount = await reader.readU64Number();
  const kvCount = await reader.readU64Number();
  if (tensorCount > MAX_TENSORS) {
    throw new Error(`GGUF tensor count exceeds safety limit: ${tensorCount}`);
  }
  if (kvCount > MAX_KV_COUNT) {
    throw new Error(`GGUF KV count exceeds safety limit: ${kvCount}`);
  }

  const kv                          = Object.create(null)                           ;
  const readBudget                 = {
    arrayItemsRemaining: MAX_GGUF_TOTAL_ARRAY_ITEMS,
    materializedRemaining: MAX_GGUF_MATERIALIZED_ITEMS,
  };
  for (let i = 0; i < kvCount; i++) {
    const key = await reader.readString(false);
    const vtype = await reader.readU32();
    kv[key] = await readGgufValue(reader, vtype, key, 0, readBudget);
  }

  const arch = strOrUndef(kv["general.architecture"]) ?? "unknown";
  const p = (suffix        ) => kv[`${arch}.${suffix}`];
  const blockCount = numOrUndef(p("block_count"));
  const nextn = numOrUndef(p("nextn_predict_layers")) ?? 0;
  const mtpStartLayer = blockCount && nextn > 0 ? blockCount - nextn : undefined;

  const tensors               = [];
  const rawOffsets           = [];
  for (let i = 0; i < tensorCount; i++) {
    const name = await reader.readString(false);
    const nDims = await reader.readU32();
    if (nDims > 8) {
      throw new Error(`Invalid tensor n_dims=${nDims} for ${name}`);
    }
    const shape           = [];
    for (let d = 0; d < nDims; d++) {
      shape.push(await reader.readU64Number());
    }
    const typeId = await reader.readU32();
    const offsetBig = await reader.readU64BigInt();
    if (offsetBig > MAX_SAFE_BIGINT) {
      throw new Error(`GGUF tensor offset exceeds safe JS integer for ${name}: ${offsetBig.toString()}`);
    }
    const offset = Number(offsetBig);
    const dtype = ggmlTypeNameFromId(typeId);
    rawOffsets.push(offsetBig);
    tensors.push(makeTensorInfo(name, shape, dtype, { mtpStartLayer, offset, ggufOrder: true }));
  }

  // Verify tensor data payload bounds using BigInt to prevent overflow on >4 GiB / multi-hundred-GiB GGUFs
  if (!opts?.allowTruncatedPayload && tensors.length > 0) {
    const rawAlign = kv["general.alignment"];
    let alignment = 32;
    if (rawAlign !== undefined) {
      if (typeof rawAlign !== "number" || !Number.isInteger(rawAlign) || !Number.isSafeInteger(rawAlign) || rawAlign < 1) {
        throw new Error(`Invalid GGUF general.alignment: ${String(rawAlign)}`);
      }
      alignment = rawAlign;
    }
    const alignBig = safeNonNegBigInt(alignment, "general.alignment");
    const offBig = safeNonNegBigInt(reader.offset, "GGUF header offset");
    const dataStartBig = ((offBig + alignBig - 1n) / alignBig) * alignBig;
    const sizeBig = safeNonNegBigInt(byteReader.size, "GGUF file size");
    let maxEndBig = dataStartBig;
    for (let i = 0; i < tensors.length; i++) {
      const tBytesCeil = Math.ceil(tensors[i].bytes);
      const tBytesBig = safeNonNegBigInt(tBytesCeil, `tensor bytes (${tensors[i].name})`);
      const endBig = dataStartBig + rawOffsets[i] + tBytesBig;
      if (endBig > maxEndBig) maxEndBig = endBig;
    }
    if (maxEndBig > sizeBig) {
      throw new Error(
        `GGUF payload truncated: tensors require ${maxEndBig.toString()} bytes (dataStart=${dataStartBig.toString()}), file is ${sizeBig.toString()} bytes`,
      );
    }
  }

  const recRaw = p("attention.recurrent_layers");
  const recurrentLayers = Array.isArray(recRaw)
    ? recRaw.map((x) => Boolean(x))
    : undefined;

  const metadata                = {
    architecture: arch,
    name: strOrUndef(kv["general.name"]),
    fileType: numOrUndef(kv["general.file_type"]),
    blockCount,
    contextLength: numOrUndef(p("context_length")),
    embeddingLength: numOrUndef(p("embedding_length")),
    feedForwardLength: numOrUndef(p("feed_forward_length")),
    headCount: numOrUndef(p("attention.head_count")),
    headCountKv: numOrUndef(p("attention.head_count_kv")),
    keyLength: numOrUndef(p("attention.key_length")),
    valueLength: numOrUndef(p("attention.value_length")),
    nextnPredictLayers: nextn || undefined,
    expertCount: numOrUndef(p("expert_count")),
    expertUsedCount: numOrUndef(p("expert_used_count")),
    fullAttentionInterval: numOrUndef(p("full_attention_interval")),
    slidingWindow: numOrUndef(p("attention.sliding_window")),
    ssmConvKernel: numOrUndef(p("ssm.conv_kernel")),
    ssmStateSize: numOrUndef(p("ssm.state_size")),
    ssmGroupCount: numOrUndef(p("ssm.group_count")),
    ssmTimeStepRank: numOrUndef(p("ssm.time_step_rank")),
    ssmInnerSize: numOrUndef(p("ssm.inner_size")),
    recurrentLayers,
    kvCount,
    ggufVersion: version,
    chatTemplate: strOrUndef(kv["tokenizer.chat_template"]),
    bosTokenId: numOrUndef(kv["tokenizer.ggml.bos_token_id"]),
    eosTokenId: numOrUndef(kv["tokenizer.ggml.eos_token_id"]),
  };

  const baseName = baseNameOnly(fileName);
  return finalizeModel({
    id: id ?? baseName.replace(/\.gguf$/i, ""),
    label: metadata.name ? `${metadata.name} (${baseName})` : baseName,
    sourceFormat: "gguf",
    sourceName: baseName,
    metadata,
    tensors,
    tokenizer: metadata.chatTemplate
      ? {
          hasChatTemplate: true,
          chatTemplateSource: metadata.chatTemplate,
          chatTemplateLength: metadata.chatTemplate.length,
        }
      : undefined,
  });
}

/**
 * Zero-copy binary Safetensors header parser over any ByteReader (Node or Browser).
 */
export async function parseSafetensorsReader(
  byteReader            ,
  fileName        ,
  id         ,
  opts                                      ,
)                       {
  const sizeBig = safeNonNegBigInt(byteReader.size, "Safetensors file size");
  if (byteReader.size < 8) {
    throw new Error(`Safetensors file too small: ${byteReader.size} bytes`);
  }
  const lenSlice = await byteReader.readSlice(0, 8);
  if (lenSlice.byteLength < 8) {
    throw new Error(`Safetensors file truncated reading header length`);
  }
  const lenView = new DataView(lenSlice.buffer, lenSlice.byteOffset, lenSlice.byteLength);
  const headerLenBig = lenView.getBigUint64(0, true);
  if (headerLenBig <= 0n || headerLenBig > BigInt(MAX_SAFETENSORS_HEADER_BYTES)) {
    throw new Error(`Invalid Safetensors header length: ${headerLenBig.toString()}`);
  }
  const headerLen = Number(headerLenBig);
  if (8n + headerLenBig > sizeBig) {
    throw new Error(`Safetensors header truncated (claims ${headerLen} bytes, file is ${byteReader.size})`);
  }

  const headerSlice = await byteReader.readSlice(8, headerLen);
  if (headerSlice.byteLength < headerLen) {
    throw new Error(`Safetensors header read short: expected ${headerLen}, got ${headerSlice.byteLength}`);
  }
  const parsedRaw          = JSON.parse(UTF8_DECODER.decode(headerSlice));
  if (!parsedRaw || typeof parsedRaw !== "object" || Array.isArray(parsedRaw)) {
    throw new Error("Invalid Safetensors header: expected JSON object");
  }
  const parsed = parsedRaw                           ;

  const tensors               = [];
  let metaExtra                                     ;

  for (const [name, entry] of Object.entries(parsed)) {
    if (name === "__metadata__") {
      metaExtra =
        entry && typeof entry === "object" && !Array.isArray(entry)
          ? (entry                           )
          : undefined;
      continue;
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rec = entry                                                                ;
    if (typeof rec.dtype !== "string" || !rec.dtype || !Array.isArray(rec.shape)) continue;
    if (tensors.length >= MAX_TENSORS) {
      throw new Error(`Safetensors tensor count exceeds safety limit: ${MAX_TENSORS}`);
    }
    const shape = validateTensorShape(rec.shape, name);
    let offset                    ;
    let exactBytes                    ;
    if (Array.isArray(rec.data_offsets) && rec.data_offsets.length === 2) {
      const [startOff, endOff] = rec.data_offsets                      ;
      if (
        typeof startOff !== "number" ||
        typeof endOff !== "number" ||
        !Number.isFinite(startOff) ||
        !Number.isFinite(endOff) ||
        !Number.isInteger(startOff) ||
        !Number.isInteger(endOff) ||
        !Number.isSafeInteger(startOff) ||
        !Number.isSafeInteger(endOff) ||
        startOff < 0 ||
        endOff < startOff
      ) {
        throw new Error(`Invalid Safetensors data_offsets for ${name}`);
      }
      if (!opts?.allowTruncatedPayload && 8n + headerLenBig + BigInt(endOff) > sizeBig) {
        throw new Error(
          `Safetensors payload truncated for ${name}: requires ${(8n + headerLenBig + BigInt(endOff)).toString()} bytes, file is ${sizeBig.toString()} bytes`,
        );
      }
      offset = startOff;
      exactBytes = endOff - startOff;
    }
    tensors.push(
      makeTensorInfo(name, shape, rec.dtype, { offset, bytesOverride: exactBytes }),
    );
  }

  const baseName = baseNameOnly(fileName);
  const maxLayer = tensors.reduce((m, t) => Math.max(m, t.layer), -1);
  return finalizeModel({
    id: id ?? baseName.replace(/\.safetensors$/i, ""),
    label: baseName,
    sourceFormat: "safetensors",
    sourceName: baseName,
    metadata: {
      architecture: strOrUndef(metaExtra?.format) ?? "safetensors",
      blockCount: maxLayer >= 0 ? maxLayer + 1 : undefined,
      extra: metaExtra,
    },
    tensors,
  });
}

export function parseHfConfigObject(raw                         )                  {
  const tc = (raw.text_config && typeof raw.text_config === "object"
    ? raw.text_config
    : raw)                           ;

  const dtypeRaw =
    strOrUndef(tc.dtype) ??
    strOrUndef(tc.torch_dtype) ??
    strOrUndef(raw.dtype) ??
    strOrUndef(raw.torch_dtype);
  const eosRaw = tc.eos_token_id ?? raw.eos_token_id;

  return {
    architectures: Array.isArray(raw.architectures) ? raw.architectures.map(String) : undefined,
    modelType: strOrUndef(raw.model_type) ?? strOrUndef(tc.model_type),
    hiddenSize: numOrUndef(tc.hidden_size),
    intermediateSize: numOrUndef(tc.intermediate_size),
    numHiddenLayers: numOrUndef(tc.num_hidden_layers),
    numAttentionHeads: numOrUndef(tc.num_attention_heads),
    numKeyValueHeads: numOrUndef(tc.num_key_value_heads),
    headDim: numOrUndef(tc.head_dim),
    vocabSize: numOrUndef(tc.vocab_size),
    maxPositionEmbeddings: numOrUndef(tc.max_position_embeddings),
    tieWordEmbeddings:
      typeof tc.tie_word_embeddings === "boolean"
        ? tc.tie_word_embeddings
        : typeof raw.tie_word_embeddings === "boolean"
          ? raw.tie_word_embeddings
          : undefined,
    dtype: dtypeRaw ? normalizeDtype(dtypeRaw) : undefined,
    fullAttentionInterval: numOrUndef(tc.full_attention_interval),
    layerTypes: Array.isArray(tc.layer_types) ? tc.layer_types.map(String) : undefined,
    mtpNumHiddenLayers: numOrUndef(tc.mtp_num_hidden_layers),
    linearNumKeyHeads: numOrUndef(tc.linear_num_key_heads),
    linearNumValueHeads: numOrUndef(tc.linear_num_value_heads),
    linearKeyHeadDim: numOrUndef(tc.linear_key_head_dim),
    linearValueHeadDim: numOrUndef(tc.linear_value_head_dim),
    linearConvKernelDim: numOrUndef(tc.linear_conv_kernel_dim),
    numLocalExperts: numOrUndef(tc.num_local_experts) ?? numOrUndef(tc.num_experts),
    numExpertsPerTok: numOrUndef(tc.num_experts_per_tok),
    slidingWindow: numOrUndef(tc.sliding_window),
    hasVisionConfig: Boolean(raw.vision_config),
    eosTokenId:
      typeof eosRaw === "number"
        ? eosRaw
        : Array.isArray(eosRaw)
          ? eosRaw.map(Number)
          : undefined,
    bosTokenId: tc.bos_token_id === null ? null : numOrUndef(tc.bos_token_id),
    raw,
  };
}

export function parseLoraAdapterObject(raw                         )                    {
  const tm = raw.target_modules;
  const targetModules = Array.isArray(tm)
    ? tm.map(String)
    : typeof tm === "string"
      ? [tm]
      : undefined;
  return {
    peftType: strOrUndef(raw.peft_type),
    baseModelName: strOrUndef(raw.base_model_name_or_path),
    r: numOrUndef(raw.r),
    loraAlpha: numOrUndef(raw.lora_alpha),
    loraDropout: numOrUndef(raw.lora_dropout),
    targetModules,
    modulesToSave: Array.isArray(raw.modules_to_save) ? raw.modules_to_save.map(String) : undefined,
    bias: strOrUndef(raw.bias),
    fanInFanOut: typeof raw.fan_in_fan_out === "boolean" ? raw.fan_in_fan_out : undefined,
    useRslora: typeof raw.use_rslora === "boolean" ? raw.use_rslora : undefined,
    useDora: typeof raw.use_dora === "boolean" ? raw.use_dora : undefined,
    quantizationMethod: strOrUndef(raw.quantization_method),
    raw,
  };
}

export function parseTokenizerFromRaw(
  rawTok                          ,
  jinjaSource         ,
)                               {
  if (!rawTok && jinjaSource === undefined) return undefined;
  const tok = rawTok ?? {};
  const templateStr = jinjaSource ?? strOrUndef(tok.chat_template);
  const extractTokStr = (v         )                            => {
    if (v === null) return null;
    if (typeof v === "string") return v;
    if (v && typeof v === "object" && "content" in v) {
      return String((v                        ).content);
    }
    return undefined;
  };
  const extraSpecial = Array.isArray(tok.additional_special_tokens)
    ? tok.additional_special_tokens.map(String)
    : Array.isArray(tok.extra_special_tokens)
      ? tok.extra_special_tokens.map(String)
      : [];
  return {
    tokenizerClass: strOrUndef(tok.tokenizer_class),
    bosToken: extractTokStr(tok.bos_token),
    eosToken: extractTokStr(tok.eos_token),
    padToken: extractTokStr(tok.pad_token),
    addBosToken: typeof tok.add_bos_token === "boolean" ? tok.add_bos_token : null,
    addEosToken: typeof tok.add_eos_token === "boolean" ? tok.add_eos_token : null,
    modelMaxLength: numOrUndef(tok.model_max_length),
    hasChatTemplate: Boolean(templateStr && templateStr.trim().length > 0),
    chatTemplateSource: templateStr,
    chatTemplateLength: templateStr ? templateStr.length : 0,
    specialTokens: extraSpecial,
  };
}

                                   
                             
                                 
                               
 

/**
 * Loads a HuggingFace checkpoint or LoRA adapter bundle from any VirtualDir (Node or Browser).
 */
export async function parseHfVirtualDir(
  vdir            ,
  id         ,
  opts                                      ,
)                       {
  const allEntries = (await vdir.listFiles()).slice().sort();
  // Match root-level files cleanly whether listed as "config.json" or "sub/config.json"
  const findTop = (target        )                     =>
    allEntries.find((f) => baseNameOnly(f) === target && !f.includes("/")) ??
    allEntries.find((f) => baseNameOnly(f) === target);

  let hfConfig                             ;
  let loraConfig                               ;
  let tokenizer                              ;

  const cfgFile = findTop("config.json");
  if (cfgFile) {
    hfConfig = parseHfConfigObject(JSON.parse(await vdir.readText(cfgFile))                           );
  }
  const adapterFile = findTop("adapter_config.json");
  if (adapterFile) {
    loraConfig = parseLoraAdapterObject(JSON.parse(await vdir.readText(adapterFile))                           );
  }
  const tokFile = findTop("tokenizer_config.json");
  const jinjaFile = findTop("chat_template.jinja");
  let jinjaSource                    ;
  if (jinjaFile) {
    jinjaSource = await vdir.readText(jinjaFile);
  }
  if (tokFile || jinjaSource !== undefined) {
    const rawTok = tokFile ? (JSON.parse(await vdir.readText(tokFile))                           ) : undefined;
    tokenizer = parseTokenizerFromRaw(rawTok, jinjaSource);
  }

  const safetensorFiles = allEntries.filter((f) => f.toLowerCase().endsWith(".safetensors"));
  const tensors               = [];
  let indexTotalSize                    ;

  if (safetensorFiles.length > 0) {
    for (const file of safetensorFiles) {
      const r = await vdir.openReader(file);
      const sub = await parseSafetensorsReader(r, baseNameOnly(file), undefined, opts);
      tensors.push(...sub.tensors);
    }
  } else {
    const idxFile = findTop("model.safetensors.index.json");
    if (idxFile) {
      const idx = JSON.parse(await vdir.readText(idxFile))     
                                           
                                            
       ;
      indexTotalSize = numOrUndef(idx.metadata?.total_size);
      for (const name of Object.keys(idx.weight_map ?? {})) {
        tensors.push(makeTensorInfo(name, [], "UNKNOWN", { bytesOverride: 0 }));
      }
    }
  }

  const baseName = baseNameOnly(vdir.name);
  const metadata                = {
    architecture: hfConfig?.modelType ?? "hf-checkpoint",
    name: baseName,
    blockCount:
      hfConfig?.numHiddenLayers !== undefined
        ? hfConfig.numHiddenLayers + (hfConfig.mtpNumHiddenLayers ?? 0)
        : undefined,
    contextLength: hfConfig?.maxPositionEmbeddings,
    embeddingLength: hfConfig?.hiddenSize,
    feedForwardLength: hfConfig?.intermediateSize,
    headCount: hfConfig?.numAttentionHeads,
    headCountKv: hfConfig?.numKeyValueHeads,
    keyLength: hfConfig?.headDim,
    valueLength: hfConfig?.headDim,
    nextnPredictLayers: hfConfig?.mtpNumHiddenLayers,
    expertCount: hfConfig?.numLocalExperts,
    expertUsedCount: hfConfig?.numExpertsPerTok,
    fullAttentionInterval: hfConfig?.fullAttentionInterval,
    slidingWindow: hfConfig?.slidingWindow,
    ssmConvKernel: hfConfig?.linearConvKernelDim,
    ssmStateSize: hfConfig?.linearKeyHeadDim,
    ssmGroupCount: hfConfig?.linearNumKeyHeads,
    ssmTimeStepRank: hfConfig?.linearNumValueHeads,
    ssmInnerSize:
      hfConfig?.linearNumValueHeads && hfConfig?.linearValueHeadDim
        ? hfConfig.linearNumValueHeads * hfConfig.linearValueHeadDim
        : undefined,
    recurrentLayers: hfConfig?.layerTypes?.map((lt) => lt === "linear_attention"),
    tieWordEmbeddings: hfConfig?.tieWordEmbeddings,
    chatTemplate: tokenizer?.chatTemplateSource,
  };

  return finalizeModel(
    {
      id: id ?? baseName,
      label: baseName,
      sourceFormat: "hf-dir",
      sourceName: baseName,
      metadata,
      tensors,
      hfConfig,
      loraConfig,
      tokenizer,
    },
    { totalBytesFallback: indexTotalSize },
  );
}

                                 
                
                 
                 
                                                                    
                                   
 

export function parseHeadersJsonObject(
  raw                                ,
  sourceName        ,
  opts                                                ,
)                              {
  const hfBundle = opts?.hfBundle ?? {};
  const result                              = {};
  const cleanSource = baseNameOnly(sourceName);

  for (const [armId, armData] of Object.entries(raw)) {
    if (opts?.arm && armId !== opts.arm) continue;
    if (!armData || typeof armData !== "object" || !armData.table) continue;

    const maxLayer = Object.values(armData.table).reduce(
      (m, v) => Math.max(m, typeof v[0] === "number" ? v[0] : -1),
      -1,
    );
    const blockCount = maxLayer >= 0 ? maxLayer + 1 : hfBundle.hfConfig?.numHiddenLayers;
    const nextn = armData.nextn ?? hfBundle.hfConfig?.mtpNumHiddenLayers ?? 0;
    const mtpStartLayer = blockCount && nextn > 0 ? blockCount - nextn : undefined;

    const tensors               = [];
    for (const [tName, tuple] of Object.entries(armData.table)) {
      if (!Array.isArray(tuple) || tuple.length < 5) {
        throw new Error(`Invalid headers.json tensor entry for ${tName}`);
      }
      if (tensors.length >= MAX_TENSORS) {
        throw new Error(`headers.json tensor count exceeds safety limit: ${MAX_TENSORS}`);
      }
      const [_blk, rawKind, rawShape, rawRole, rawDtype] = tuple;
      const shape = validateTensorShape(rawShape, tName);
      const kind = typeof rawKind === "string" ? rawKind : undefined;
      const dtypeStr = typeof rawDtype === "string" ? rawDtype : "UNKNOWN";
      const inferredRole = classifyTensorRole(tName, shape, mtpStartLayer);
      const role             =
        rawRole === "gdn" || rawRole === "attn" || rawRole === "mlp" || rawRole === "mtp"
          ? (rawRole              )
          : inferredRole;
      const payloadSha256 =
        armData.payload && Object.hasOwn(armData.payload, tName) ? armData.payload[tName] : undefined;
      tensors.push(
        makeTensorInfo(tName, shape, dtypeStr, {
          mtpStartLayer,
          kind,
          roleOverride: role,
          payloadSha256,
        }),
      );
    }

    const hc = hfBundle.hfConfig;
    const metadata                = {
      architecture: armData.arch ?? hc?.modelType ?? "unknown",
      name: `Arm ${armId}`,
      fileType: armData.ftype,
      blockCount,
      contextLength: hc?.maxPositionEmbeddings ?? 262144,
      embeddingLength: hc?.hiddenSize,
      feedForwardLength: hc?.intermediateSize,
      headCount: hc?.numAttentionHeads,
      headCountKv: hc?.numKeyValueHeads,
      keyLength: hc?.headDim,
      valueLength: hc?.headDim,
      nextnPredictLayers: nextn || undefined,
      fullAttentionInterval: hc?.fullAttentionInterval,
      slidingWindow: hc?.slidingWindow,
      ssmConvKernel: hc?.linearConvKernelDim,
      ssmStateSize: hc?.linearKeyHeadDim,
      ssmGroupCount: hc?.linearNumKeyHeads,
      ssmTimeStepRank: hc?.linearNumValueHeads,
      ssmInnerSize:
        hc?.linearNumValueHeads && hc?.linearValueHeadDim
          ? hc.linearNumValueHeads * hc.linearValueHeadDim
          : undefined,
      recurrentLayers: hc?.layerTypes?.map((lt) => lt === "linear_attention"),
      tieWordEmbeddings: hc?.tieWordEmbeddings,
      chatTemplate: hfBundle.tokenizer?.chatTemplateSource,
    };

    result[armId] = finalizeModel({
      id: armId,
      label: `Arm ${armId} (${metadata.architecture})`,
      sourceFormat: "headers-json",
      sourceName: cleanSource,
      metadata,
      tensors,
      hfConfig: hfBundle.hfConfig,
      loraConfig: hfBundle.loraConfig,
      tokenizer: hfBundle.tokenizer,
    });
  }
  return result;
}


//# sourceURL=parser-core.ts