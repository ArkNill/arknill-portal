                                                                           

function shapesEqual(a                   , b                   )          {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Compares two parsed models or arms (e.g. W vs U, QW vs PW, or HF vs GGUF snapshot).
 * Detects dtype changes, shape changes, payload SHA-256 changes, and added/removed tensors.
 */
export function diffModels(modelA             , modelB             )             {
  const mapA = new Map(modelA.tensors.map((t) => [t.name, t]));
  const mapB = new Map(modelB.tensors.map((t) => [t.name, t]));
  const allNames = [...new Set([...mapA.keys(), ...mapB.keys()])].sort();

  const entries                    = [];
  let matchedCount = 0;
  let dtypeChangedCount = 0;
  let shapeChangedCount = 0;
  let payloadChangedCount = 0;
  let addedCount = 0;
  let removedCount = 0;

  for (const name of allNames) {
    const a = mapA.get(name);
    const b = mapB.get(name);

    if (a && !b) {
      removedCount++;
      entries.push({
        name,
        layer: a.layer,
        role: a.role,
        status: "removed",
        dtypeA: a.dtype,
        shapeA: a.shape,
        bytesA: a.bytes,
        bytesB: 0,
        deltaBytes: -a.bytes,
        shaA: a.payloadSha256,
      });
      continue;
    }

    if (!a && b) {
      addedCount++;
      entries.push({
        name,
        layer: b.layer,
        role: b.role,
        status: "added",
        dtypeB: b.dtype,
        shapeB: b.shape,
        bytesA: 0,
        bytesB: b.bytes,
        deltaBytes: b.bytes,
        shaB: b.payloadSha256,
      });
      continue;
    }

    if (!a || !b) continue;
    matchedCount++;

    const shapeSame = shapesEqual(a.shape, b.shape);
    const dtypeSame = a.dtype === b.dtype;
    const shaChanged =
      Boolean(a.payloadSha256) &&
      Boolean(b.payloadSha256) &&
      a.payloadSha256 !== b.payloadSha256;

    if (!shapeSame) {
      shapeChangedCount++;
      entries.push({
        name,
        layer: a.layer,
        role: a.role,
        status: "shape_changed",
        dtypeA: a.dtype,
        dtypeB: b.dtype,
        shapeA: a.shape,
        shapeB: b.shape,
        bytesA: a.bytes,
        bytesB: b.bytes,
        deltaBytes: b.bytes - a.bytes,
        shaA: a.payloadSha256,
        shaB: b.payloadSha256,
      });
    } else if (!dtypeSame) {
      dtypeChangedCount++;
      entries.push({
        name,
        layer: a.layer,
        role: a.role,
        status: "dtype_changed",
        dtypeA: a.dtype,
        dtypeB: b.dtype,
        shapeA: a.shape,
        shapeB: b.shape,
        bytesA: a.bytes,
        bytesB: b.bytes,
        deltaBytes: b.bytes - a.bytes,
        shaA: a.payloadSha256,
        shaB: b.payloadSha256,
      });
    } else if (shaChanged) {
      payloadChangedCount++;
      entries.push({
        name,
        layer: a.layer,
        role: a.role,
        status: "payload_changed",
        dtypeA: a.dtype,
        dtypeB: b.dtype,
        shapeA: a.shape,
        shapeB: b.shape,
        bytesA: a.bytes,
        bytesB: b.bytes,
        deltaBytes: 0,
        shaA: a.payloadSha256,
        shaB: b.payloadSha256,
      });
    }
  }

  return {
    armA: modelA.id,
    armB: modelB.id,
    totalTensorsA: modelA.tensors.length,
    totalTensorsB: modelB.tensors.length,
    matchedCount,
    dtypeChangedCount,
    shapeChangedCount,
    payloadChangedCount,
    addedCount,
    removedCount,
    bytesA: modelA.totalBytes,
    bytesB: modelB.totalBytes,
    deltaBytes: modelB.totalBytes - modelA.totalBytes,
    bpwA: modelA.effectiveBpw,
    bpwB: modelB.effectiveBpw,
    deltaBpw: modelB.effectiveBpw - modelA.effectiveBpw,
    entries,
  };
}


//# sourceURL=diff.ts