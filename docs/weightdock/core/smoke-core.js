             
                        
               
                          
                     
              
                 
                  
                    

export const ALL_SMOKE_CHECKS                          = [
  "utf8-logprobs",
  "logprobs-contract",
  "template-minja",
  "tool-choice",
  "parity-kl-jsd",
];

const EPS_LOG = 1e-12;
const LN2 = Math.LN2;

                               
             
                 
 

export const PARITY_PROMPTS                          = [
  {
    id: "en-mc-arith",
    prompt: "Answer with a single letter (A, B, C, or D).\nWhat is 17 + 25?\nA) 41\nB) 42\nC) 43\nD) 44\nAnswer:",
  },
  {
    id: "ko-mc-capital",
    prompt: "다음 객관식 질문에 알파벳 한 글자(A, B, C, D)로만 답하시오.\n대한민국의 수도는?\nA) 부산\nB) 서울\nC) 대전\nD) 인천\nAnswer:",
  },
  {
    id: "code-mc-py",
    prompt: "Choose A, B, C, or D.\nIn Python, what does len([1, 2, 3]) return?\nA) 2\nB) 3\nC) 4\nD) None\nAnswer:",
  },
  {
    id: "json-mc-type",
    prompt: "Choose A, B, C, or D.\nWhich is valid JSON?\nA) {'a': 1}\nB) {\"a\": 1}\nC) {a: 1}\nD) [1,]\nAnswer:",
  },
];

export const PARITY_PROMPT_IDS = new Set(PARITY_PROMPTS.map((p) => p.id));

function asRec(v         )                                 {
  return v && typeof v === "object" && !Array.isArray(v) ? (v                           ) : null;
}

                                          
              
                  
                          
                  
                            
                                                        
 

export function validateRawTopLogprobs(
  entries                                                   ,
)                          {
  if (entries.length === 0) {
    return { ok: false, reason: "empty top_logprobs", orderInversions: 0, rawMass: 0, duplicateTokens: [], badSamples: [] };
  }
  const badSamples                                            = [];
  const seen = new Set        ();
  const duplicateTokens           = [];
  for (const e of entries) {
    if (!Number.isFinite(e.logprob) || e.logprob > 1e-4 || e.logprob < -100) {
      badSamples.push(e);
    }
    if (seen.has(e.token)) {
      duplicateTokens.push(e.token);
    } else {
      seen.add(e.token);
    }
  }
  if (badSamples.length > 0) {
    return {
      ok: false,
      reason: `out-of-range/corrupted logprob (${badSamples[0].token}=${badSamples[0].logprob})`,
      orderInversions: 0,
      rawMass: 0,
      duplicateTokens,
      badSamples,
    };
  }
  if (duplicateTokens.length > 0) {
    return {
      ok: false,
      reason: `duplicate tokens in top_logprobs (${duplicateTokens.slice(0, 3).join(", ")})`,
      orderInversions: 0,
      rawMass: 0,
      duplicateTokens,
      badSamples,
    };
  }
  let orderInversions = 0;
  for (let i = 1; i < entries.length; i++) {
    if (entries[i].logprob > entries[i - 1].logprob + 1e-5) {
      orderInversions++;
    }
  }
  const rawMass = entries.reduce((acc, e) => acc + Math.exp(Math.min(0, e.logprob)), 0);
  if (orderInversions > 0) {
    return {
      ok: false,
      reason: `orderInversions=${orderInversions}`,
      orderInversions,
      rawMass,
      duplicateTokens,
      badSamples,
    };
  }
  if (rawMass <= 0 || rawMass > 1.01) {
    return {
      ok: false,
      reason: `invalid probability mass sum(exp(lp))=${rawMass.toFixed(6)}`,
      orderInversions,
      rawMass,
      duplicateTokens,
      badSamples,
    };
  }
  return { ok: true, orderInversions: 0, rawMass, duplicateTokens: [], badSamples: [] };
}

export function normalizeTopLogprobs(
  promptId        ,
  entries                                                   ,
)                 {
  const check = validateRawTopLogprobs(entries);
  if (!check.ok) {
    throw new Error(`Invalid top_logprobs for '${promptId}': ${check.reason}`);
  }
  const topTokens                    = entries
    .map((e) => ({
      token: e.token,
      logprob: e.logprob,
      prob: Math.exp(Math.min(0, e.logprob)),
    }))
    .sort((a, b) => b.logprob - a.logprob);

  let observedMass = topTokens.reduce((acc, x) => acc + x.prob, 0);
  if (observedMass > 1.0) {
    for (const t of topTokens) {
      t.prob = t.prob / observedMass;
      t.logprob = Math.log(Math.max(EPS_LOG, t.prob));
    }
    observedMass = 1.0;
  }
  const residualProb = Math.max(0, 1.0 - observedMass);
  const minObservedProb = topTokens[topTokens.length - 1].prob;

  return {
    promptId,
    topTokens,
    observedMass,
    residualProb,
    minObservedProb,
    top1Token: topTokens[0].token,
    top1Logprob: topTokens[0].logprob,
  };
}

export function parseAndValidateBaselineSnapshot(raw         )                        {
  const rec = asRec(raw);
  if (!rec || rec.schema !== "preflight-smoke-baseline-v1" || !Array.isArray(rec.distributions)) {
    throw new Error("Invalid baseline snapshot schema (expected preflight-smoke-baseline-v1 with distributions[])");
  }
  const seenIds = new Set        ();
  const recomputed                   = [];
  for (const item of rec.distributions) {
    const d = asRec(item);
    if (!d || typeof d.promptId !== "string" || !PARITY_PROMPT_IDS.has(d.promptId)) {
      throw new Error(`Unknown or invalid promptId in baseline snapshot: ${String(d?.promptId ?? "")}`);
    }
    if (seenIds.has(d.promptId)) {
      throw new Error(`Duplicate promptId '${d.promptId}' in baseline snapshot`);
    }
    seenIds.add(d.promptId);
    if (!Array.isArray(d.topTokens) || d.topTokens.length === 0) {
      throw new Error(`Missing topTokens for '${d.promptId}' in baseline snapshot`);
    }
    const rawEntries                                            = [];
    for (const tokItem of d.topTokens) {
      const t = asRec(tokItem);
      if (!t || typeof t.token !== "string" || typeof t.logprob !== "number" || !Number.isFinite(t.logprob)) {
        throw new Error(`Non-finite or malformed token entry in baseline '${d.promptId}'`);
      }
      if (t.prob !== undefined && (typeof t.prob !== "number" || !Number.isFinite(t.prob))) {
        throw new Error(`Malformed prob field in baseline '${d.promptId}'`);
      }
      rawEntries.push({ token: t.token, logprob: t.logprob });
    }
    recomputed.push(normalizeTopLogprobs(d.promptId, rawEntries));
  }
  if (recomputed.length !== PARITY_PROMPTS.length) {
    throw new Error(
      `Incomplete baseline snapshot: expected all ${PARITY_PROMPTS.length} parity prompts, found ${recomputed.length}`,
    );
  }
  return {
    schema: "preflight-smoke-baseline-v1",
    createdAt: typeof rec.createdAt === "string" ? rec.createdAt : new Date().toISOString(),
    model: typeof rec.model === "string" ? rec.model : undefined,
    distributions: recomputed,
  };
}

export function validateSmokeReport(raw         )              {
  const rec = asRec(raw);
  if (!rec || rec.schema !== "preflight-smoke-report-v1") {
    throw new Error("Invalid smoke report schema (expected preflight-smoke-report-v1)");
  }
  const sum = asRec(rec.summary);
  if (
    !sum ||
    typeof sum.status !== "string" ||
    !["PASS", "WARN", "FAIL", "SKIP"].includes(sum.status) ||
    typeof sum.passes !== "number" || !Number.isFinite(sum.passes) ||
    typeof sum.warns !== "number" || !Number.isFinite(sum.warns) ||
    typeof sum.fails !== "number" || !Number.isFinite(sum.fails) ||
    typeof sum.skips !== "number" || !Number.isFinite(sum.skips) ||
    typeof sum.totalLatencyMs !== "number" || !Number.isFinite(sum.totalLatencyMs)
  ) {
    throw new Error("Malformed summary fields in smoke report");
  }
  if (!Array.isArray(rec.checks)) {
    throw new Error("Missing checks[] array in smoke report");
  }
  const validIds = new Set        (ALL_SMOKE_CHECKS);
  for (const item of rec.checks) {
    const c = asRec(item);
    if (
      !c ||
      typeof c.id !== "string" || !validIds.has(c.id) ||
      typeof c.status !== "string" || !["PASS", "WARN", "FAIL", "SKIP"].includes(c.status) ||
      typeof c.latencyMs !== "number" || !Number.isFinite(c.latencyMs) ||
      typeof c.message !== "string"
    ) {
      throw new Error("Malformed check entry in smoke report");
    }
  }
  if (rec.parity !== undefined && rec.parity !== null) {
    const par = asRec(rec.parity);
    if (
      !par ||
      typeof par.meanJsdLb !== "number" || !Number.isFinite(par.meanJsdLb) ||
      typeof par.maxJsdLb !== "number" || !Number.isFinite(par.maxJsdLb) ||
      typeof par.top1AgreementPct !== "number" || !Number.isFinite(par.top1AgreementPct) ||
      !Array.isArray(par.perPrompt)
    ) {
      throw new Error("Malformed parity section in smoke report");
    }
    for (const pp of par.perPrompt) {
      const r = asRec(pp);
      if (
        !r ||
        typeof r.promptId !== "string" ||
        typeof r.jsdLb !== "number" || !Number.isFinite(r.jsdLb) ||
        typeof r.klPQ !== "number" || !Number.isFinite(r.klPQ) ||
        typeof r.klQP !== "number" || !Number.isFinite(r.klQP) ||
        typeof r.massA !== "number" || !Number.isFinite(r.massA) ||
        typeof r.massB !== "number" || !Number.isFinite(r.massB)
      ) {
        throw new Error("Malformed perPrompt entry in smoke report parity");
      }
    }
  }
  return rec                          ;
}

function discreteJsd(pVec          , qVec          )         {
  let jsd = 0;
  for (let i = 0; i < pVec.length; i++) {
    const p = Math.max(0, pVec[i]);
    const q = Math.max(0, qVec[i]);
    const m = 0.5 * (p + q);
    if (m <= 0) continue;
    if (p > 0) jsd += 0.5 * p * Math.log(p / m);
    if (q > 0) jsd += 0.5 * q * Math.log(q / m);
  }
  return Math.max(0, Math.min(LN2, jsd));
}

function smoothedKl(pVec          , qVec          , eps = 1e-9)         {
  const k = pVec.length;
  const denom = 1.0 + k * eps;
  let kl = 0;
  for (let i = 0; i < k; i++) {
    const p = (Math.max(0, pVec[i]) + eps) / denom;
    const q = (Math.max(0, qVec[i]) + eps) / denom;
    kl += p * Math.log(p / q);
  }
  return Math.max(0, kl);
}

export function computeDistributionDivergence(
  a                ,
  b                ,
)                          {
  const mapA = new Map(a.topTokens.map((t) => [t.token, t.prob]));
  const mapB = new Map(b.topTokens.map((t) => [t.token, t.prob]));

  const union = new Set        ([...mapA.keys(), ...mapB.keys()]);
  const intersection           = [];
  const onlyA           = [];
  const onlyB           = [];
  for (const tok of union) {
    const inA = mapA.has(tok);
    const inB = mapB.has(tok);
    if (inA && inB) intersection.push(tok);
    else if (inA) onlyA.push(tok);
    else onlyB.push(tok);
  }

  const pInter           = [];
  const qInter           = [];
  let sumInterA = 0;
  let sumInterB = 0;
  for (const tok of intersection) {
    const pa = mapA.get(tok) ?? 0;
    const qb = mapB.get(tok) ?? 0;
    pInter.push(pa);
    qInter.push(qb);
    sumInterA += pa;
    sumInterB += qb;
  }
  pInter.push(Math.max(0, 1.0 - sumInterA));
  qInter.push(Math.max(0, 1.0 - sumInterB));

  let jsdLb = discreteJsd(pInter, qInter);
  let klPQ = smoothedKl(pInter, qInter);
  let klQP = smoothedKl(qInter, pInter);

  if (onlyA.length > 0) {
    const pOnlyA = Math.min(1.0, onlyA.reduce((acc, tok) => acc + (mapA.get(tok) ?? 0), 0));
    const qMaxOnOnlyA = Math.min(b.residualProb, onlyA.length * b.minObservedProb);
    if (pOnlyA > qMaxOnOnlyA) {
      const pBin = [pOnlyA, Math.max(0, 1.0 - pOnlyA)];
      const qBin = [qMaxOnOnlyA, Math.max(0, 1.0 - qMaxOnOnlyA)];
      jsdLb = Math.max(jsdLb, discreteJsd(pBin, qBin));
      klPQ = Math.max(klPQ, smoothedKl(pBin, qBin));
      klQP = Math.max(klQP, smoothedKl(qBin, pBin));
    }
  }

  if (onlyB.length > 0) {
    const qOnlyB = Math.min(1.0, onlyB.reduce((acc, tok) => acc + (mapB.get(tok) ?? 0), 0));
    const pMaxOnOnlyB = Math.min(a.residualProb, onlyB.length * a.minObservedProb);
    if (qOnlyB > pMaxOnOnlyB) {
      const pBin = [pMaxOnOnlyB, Math.max(0, 1.0 - pMaxOnOnlyB)];
      const qBin = [qOnlyB, Math.max(0, 1.0 - qOnlyB)];
      jsdLb = Math.max(jsdLb, discreteJsd(pBin, qBin));
      klPQ = Math.max(klPQ, smoothedKl(pBin, qBin));
      klQP = Math.max(klQP, smoothedKl(qBin, pBin));
    }
  }

  return {
    promptId: a.promptId,
    top1A: a.top1Token,
    top1B: b.top1Token,
    top1Match: a.top1Token !== "" && a.top1Token === b.top1Token,
    intersectionSize: intersection.length,
    unionSize: union.size,
    massA: a.observedMass,
    massB: b.observedMass,
    jsdLb: Math.max(0, jsdLb),
    klPQ: Math.max(0, klPQ),
    klQP: Math.max(0, klQP),
  };
}

/**
 * Pure client/CLI offline comparison between two saved baseline snapshots
 * (e.g. BF16 baseline vs Q4_K_M or GDN-Q8_0 candidate dropped into the static Web IDE).
 */
export function compareBaselineSnapshots(
  baselineA                       ,
  baselineB                       ,
  opts                                                                           ,
)              {
  const warnJsd = opts?.warnJsd ?? 0.01;
  const failJsd = opts?.failJsd ?? 0.05;
  const mapB = new Map(baselineB.distributions.map((d) => [d.promptId, d]));
  const perPrompt                            = [];
  for (const distA of baselineA.distributions) {
    const distB = mapB.get(distA.promptId);
    if (!distB) {
      throw new Error(`Prompt '${distA.promptId}' missing in second baseline snapshot`);
    }
    perPrompt.push(computeDistributionDivergence(distA, distB));
  }
  const meanJsdLb = perPrompt.reduce((acc, r) => acc + r.jsdLb, 0) / Math.max(1, perPrompt.length);
  const maxJsdLb = perPrompt.reduce((acc, r) => Math.max(acc, r.jsdLb), 0);
  const meanKlPQ = perPrompt.reduce((acc, r) => acc + r.klPQ, 0) / Math.max(1, perPrompt.length);
  const meanKlQP = perPrompt.reduce((acc, r) => acc + r.klQP, 0) / Math.max(1, perPrompt.length);
  const maxKlPQ = perPrompt.reduce((acc, r) => Math.max(acc, r.klPQ), 0);
  const matches = perPrompt.filter((r) => r.top1Match).length;
  const top1AgreementPct = Number(((matches / Math.max(1, perPrompt.length)) * 100).toFixed(1));
  const status = maxJsdLb >= failJsd ? "FAIL" : maxJsdLb >= warnJsd ? "WARN" : "PASS";
  const parity                     = {
    promptCount: perPrompt.length,
    comparableCount: perPrompt.length,
    meanJsdLb,
    maxJsdLb,
    meanKlPQ,
    meanKlQP,
    maxKlPQ,
    top1AgreementPct,
    perPrompt,
  };
  return {
    schema: "preflight-smoke-report-v1",
    targetUrl: opts?.labelA ?? baselineA.model ?? "baseline-A",
    compareUrl: opts?.labelB ?? baselineB.model ?? "baseline-B",
    model: baselineB.model ?? baselineA.model,
    checksRun: ["parity-kl-jsd"],
    summary: {
      status,
      passes: status === "PASS" ? 1 : 0,
      warns: status === "WARN" ? 1 : 0,
      fails: status === "FAIL" ? 1 : 0,
      skips: 0,
      totalLatencyMs: 0,
    },
    checks: [
      {
        id: "parity-kl-jsd",
        title: "Offline Baseline Parity (JSD_LB / KL)",
        status,
        latencyMs: 0,
        message: `Offline baseline parity (${perPrompt.length} prompts): mean JSD_LB=${meanJsdLb.toFixed(6)} nats, max=${maxJsdLb.toFixed(6)} nats, Top-1=${top1AgreementPct}%.`,
        fix:
          status === "PASS"
            ? undefined
            : "Inspect high-divergence prompts; consider protecting sensitive GDN/SSM/router tensors at Q8_0.",
      },
    ],
    parity,
  };
}


//# sourceURL=smoke-core.ts