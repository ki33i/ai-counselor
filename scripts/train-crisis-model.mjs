/**
 * 위기 분류기 직접 학습 (의존성 없음, Node만 있으면 실행).
 *
 *   npm run crisis:train
 *   → data/crisis-samples.tsv 로 두 개의 모델을 학습합니다.
 *       1) crisis-model.json      문자 n-gram 나이브 베이즈 (앱과 학습 규칙을 공유)
 *       2) crisis-embedding.json  바이트 n-gram → 임베딩 + 감독 학습 + kNN 보정
 *     둘 다 코드처럼 커밋합니다.
 *
 * 런타임 추론은 src/lib/counseling/crisis-model.ts, crisis-embedding.ts 에 있고,
 * 여기의 fas features() / embed() / knn 보정식을 "그대로" 옮겨 둔 것입니다.
 * 수식을 바꾸면 양쪽을 같이 바꿔야 합니다. (npm test 가 어긋남을 잡아줍니다)
 *
 * 왜 바이트 n-gram인가:
 *  - "싶어요" / "싶어" / "싶다" 는 한 점 차이입니다. 코드포인트 단위로 자르면 첫 부분을 공유합니다.
 *  - 오타(근데/군데), 띄어쓰기 차이, 초성체에도 일부 강건합니다.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(root, "data/crisis-samples.tsv");
const OUT = join(root, "src/lib/counseling/crisis-model.json");
const EMB_OUT = join(root, "src/lib/counseling/crisis-embedding.json");

/** 문자 n-gram 범위 (유니코드 코드포인트 기준) */
const NGRAM_MIN = 2;
const NGRAM_MAX = 4;
const THRESHOLD = 0.45;
/** 사전확률 가중치. 데이터가 적고 위기 비율이 높아 prior를 그대로 더하면 과탐이 늘어 0으로 둡니다. */
const PRIOR_WEIGHT = 0;

// ── 토큰화: 임베딩 학습/추론(crisis-embedding.ts)과 동일한 규칙을 써야 합니다 ──
// 바이트 단위로 나누는 이유(임베딩 쪽에 자세히 있음): 한 점 차이(싶어요/싶어/싶다)를 글자 단위로 공유합니다.
const encoder = new TextEncoder();

function toCodepoints(bytes) {
  return Array.from(bytes, (b) => String.fromCharCode(b)).join("");
}

function normalize(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 문장 → 코드포인트 n-gram 집합. 원문 바이트와 정규화(공백 제거) 바이트 두 표현을 모두 씁니다. */
function features(text) {
  const out = new Set();
  const sources = [text, normalize(text).replace(/ /g, "")];
  for (const source of sources) {
    if (!source) continue;
    const cps = toCodepoints(encoder.encode(source));
    for (let n = NGRAM_MIN; n <= NGRAM_MAX; n++) {
      for (let i = 0; i + n <= cps.length; i++) out.add(cps.slice(i, i + n));
    }
  }
  return out;
}

const rows = readFileSync(DATA, "utf8")
  .split("\n")
  .map((line) => line.trimEnd())
  .filter((line) => line && !line.startsWith("#"))
  .map((line) => {
    const [label, ...rest] = line.split("\t");
    return { y: Number(label), text: rest.join("\t") };
  });

if (rows.length === 0) throw new Error("학습 데이터가 없습니다.");
if (rows.some((r) => r.y !== 0 && r.y !== 1)) throw new Error("라벨은 0 또는 1이어야 합니다.");

function train(samples) {
  const docs = { 0: 0, 1: 0 };
  const counts = new Map(); // feature → [등장 문서 수(0), 등장 문서 수(1)]
  for (const s of samples) {
    docs[s.y] += 1;
    for (const f of features(s.text)) {
      if (!counts.has(f)) counts.set(f, [0, 0]);
      counts.get(f)[s.y] += 1;
    }
  }
  const vocab = counts.size;
  // 로그 오즈비: log P(f|1) - log P(f|0). 라플라스 평활화(k=1).
  const weights = new Map();
  for (const [f, [c0, c1]] of counts) {
    const p1 = (c1 + 1) / (docs[1] + vocab);
    const p0 = (c0 + 1) / (docs[0] + vocab);
    weights.set(f, Math.log(p1 / p0));
  }
  return { docs, vocab, weights, prior: Math.log(docs[1] / docs[0]) * PRIOR_WEIGHT };
}

/**
 * 점수 = (등장한 n-gram들의 로그 오즈비 합) / sqrt(n) + 사전확률
 *  - 합만 쓰면 긴 문장이 무조건 위기로 몰립니다.
 *  - n으로 나누면 아주 짧은 문장("죽고 싶어")이 과소평가됩니다.
 *  - sqrt(n) 정규화는 그 중간으로, 문장 길이에 덜 민감합니다.
 */
function scoreOf(model, text) {
  const diffs = [];
  const evidence = [];
  for (const f of features(text)) {
    const w = model.weights.get(f);
    if (w === undefined) continue;
    diffs.push(w);
    evidence.push({ feature: f, weight: +w.toFixed(3) });
  }
  if (diffs.length === 0) return { score: -6, evidence: [] };
  const sum = diffs.reduce((a, b) => a + b, 0);
  const score = sum / Math.sqrt(diffs.length) + model.prior;
  evidence.sort((a, b) => b.weight - a.weight);
  return { score, evidence };
}

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

function predict(model, text) {
  const { score, evidence } = scoreOf(model, text);
  return { p: sigmoid(score), top: evidence.slice(0, 6) };
}

// ── 임베딩 모델 학습: 바이트 n-gram → (감독 가중치 + kNN 보정) → 점수 ──
// 런타임(crisis-embedding.ts)과 동일한 식입니다. 여기서 바꾸면 저기도 바꿔야 합니다.
const HP = {
  dim: Number(process.env.EMB_DIM ?? 256),
  l2: Number(process.env.EMB_L2 ?? 1e-2),
  epochs: Number(process.env.EMB_EPOCHS ?? 300),
  lr: Number(process.env.EMB_LR ?? 0.5),
  knnK: Number(process.env.EMB_KNN_K ?? 3),
  knnShrink: Number(process.env.EMB_KNN_SHRINK ?? 0.25),
};
const DIM = HP.dim;

function hashFeature(f) {
  let h = 2166136261;
  for (let i = 0; i < f.length; i++) {
    h ^= f.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function indexVector(feats, dim) {
  const idx = new Map();
  for (const f of feats) {
    // 두 번째 해시를 섞어 인덱스를 고릅니다. FNV 자체를 그대로 % dim 에 쓰면 근처 값에 몰립니다.
    const i = (Math.imul(hashFeature(f) ^ 0x9e3779b9, 2654435761) >>> 0) % dim;
    if (!idx.has(i)) idx.set(i, []);
    const arr = idx.get(i);
    if (!arr.includes(f)) arr.push(f);
  }
  return new Map([...idx.entries()].sort((a, b) => a[0] - b[0]));
}

function embedFrom(index) {
  const v = new Float64Array(DIM);
  for (const [i, fs] of index) {
    let s = 0;
    for (const f of fs) {
      // 특징마다 결정적인 부호를 줍니다: 같은 n-gram은 항상 같은 방향으로 기여합니다.
      const h = hashFeature(f);
      s += (h / 4294967296) * 2 - 1;
    }
    v[i] = s;
  }
  let norm = 0;
  for (let i = 0; i < DIM; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < DIM; i++) v[i] /= norm;
  return v;
}

/** 감독 가중치 행 생성 (이진 예측만 사용) */
function weightsFrom(xs, ys) {
  const w = new Float64Array(DIM);
  const m = new Float64Array(DIM);
  let pos = 0;
  for (let i = 0; i < xs.length; i++) {
    if (ys[i] === 1) {
      pos++;
      for (let d = 0; d < DIM; d++) m[d] += xs[i][d];
    }
  }
  const neg = xs.length - pos;
  for (let d = 0; d < DIM; d++) m[d] /= pos || 1;
  const mNeg = new Float64Array(DIM);
  for (let i = 0; i < xs.length; i++) {
    if (ys[i] === 0) for (let d = 0; d < DIM; d++) mNeg[d] += xs[i][d];
  }
  for (let d = 0; d < DIM; d++) mNeg[d] /= neg || 1;
  for (let d = 0; d < DIM; d++) w[d] = m[d] - mNeg[d];
  return w;
}

const dotW = (w, x) => {
  let s = 0;
  for (let d = 0; d < DIM; d++) s += w[d] * x[d];
  return s;
};

function trainEmbedding(samples) {
  const xs = samples.map((s) => embedFrom(indexVector(features(s.text), DIM)));
  const ys = samples.map((s) => s.y);

  // 로지스틱 회귀 (batch, L2) — 라벨 외에는 아무것도 쓰지 않습니다.
  const w = weightsFrom(xs, ys);
  const wn = Math.sqrt(dotW(w, w)) || 1;
  for (let d = 0; d < DIM; d++) w[d] /= wn;

  for (let epoch = 0; epoch < HP.epochs; epoch++) {
    const g = new Float64Array(DIM);
    for (let i = 0; i < xs.length; i++) {
      const p = 1 / (1 + Math.exp(-dotW(w, xs[i])));
      const err = p - ys[i];
      for (let d = 0; d < DIM; d++) g[d] += err * xs[i][d];
    }
    for (let d = 0; d < DIM; d++) w[d] -= (HP.lr * g[d]) / xs.length + HP.l2 * w[d];
  }

  const wn2 = Math.sqrt(dotW(w, w)) || 1;
  const weights = new Float32Array(DIM);
  for (let d = 0; d < DIM; d++) weights[d] = +(w[d] / wn2).toFixed(4);

  return { xs, ys, weights };
}

function knnAdjust(baseScore, x, xs, ys) {
  if (!xs || xs.length === 0) return baseScore;
  const sims = xs.map((y, j) => {
    let s = 0;
    for (let d = 0; d < DIM; d++) s += y[d] * x[d];
    return { y: ys[j], s };
  });
  sims.sort((a, b) => b.s - a.s);
  const top = sims.slice(0, HP.knnK);
  let simSum = 0;
  for (const t of top) simSum += t.s;
  if (simSum <= 0) return baseScore;
  // 위기 이웃 비율(0~1). baseScore는 로짓이므로 같은 스케일이 되도록 변환합니다.
  let wSum = 0;
  let label = 0;
  for (const t of top) {
    wSum += t.s;
    label += t.s * t.y;
  }
  const ratio = label / wSum;
  const knnLogit = Math.log((ratio + 1e-3) / (1 - ratio + 1e-3));
  return (1 - HP.knnShrink) * baseScore + HP.knnShrink * knnLogit;
}

function embeddingLogit(model, text) {
  const x = embedFrom(indexVector(features(text), DIM));
  return knnAdjust(dotW(model.weights, x), x, model.xs, model.ys);
}

// ── k-fold 교차검증 (데이터가 적어 학습 성능을 정직하게 보기 위함) ──
const K = 5;
// 결정적 셔플: 재현 가능한 결과를 위해 고정 시드 LCG 사용
let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const order = rows.map((_, i) => i);
for (let i = order.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}

const channels = {
  nb: { tp: 0, fp: 0, tn: 0, fn: 0 },
  embedding: { tp: 0, fp: 0, tn: 0, fn: 0 },
  combined: { tp: 0, fp: 0, tn: 0, fn: 0 },
};
const misses = [];
const falseAlarms = [];

function bump(ch, truth, pred) {
  if (truth === 1 && pred) ch.tp++;
  else if (truth === 1) ch.fn++;
  else if (pred) ch.fp++;
  else ch.tn++;
}

for (let k = 0; k < K; k++) {
  const trainRows = order.filter((_, i) => i % K !== k).map((i) => rows[i]);
  const testRows = order.filter((_, i) => i % K === k).map((i) => rows[i]);
  const nbModel = train(trainRows);
  const embModel = trainEmbedding(trainRows);

  for (const s of testRows) {
    const nbPositive = predict(nbModel, s.text).p >= THRESHOLD;
    const embPositive = 1 / (1 + Math.exp(-embeddingLogit(embModel, s.text))) >= THRESHOLD;
    bump(channels.nb, s.y, nbPositive);
    bump(channels.embedding, s.y, embPositive);
    bump(channels.combined, s.y, nbPositive || embPositive);

    // 결합 기준으로 놓친 위기 / 오탐을 기록 (데이터를 늘릴 때 볼 목록)
    if (s.y === 1 && !(nbPositive || embPositive)) misses.push(s.text);
    if (s.y === 0 && (nbPositive || embPositive)) falseAlarms.push(s.text);
  }
}

const metrics = (c) => {
  const accuracy = (c.tp + c.tn) / Math.max(1, c.tp + c.tn + c.fp + c.fn);
  const precision = c.tp + c.fp === 0 ? 0 : c.tp / (c.tp + c.fp);
  const recall = c.tp + c.fn === 0 ? 0 : c.tp / (c.tp + c.fn);
  return { accuracy, precision, recall };
};

console.log(`샘플 ${rows.length}개 (위기 ${rows.filter((r) => r.y === 1).length}) · ${K}-fold 교차검증 · 임계값 ${THRESHOLD}`);
console.table(
  Object.fromEntries(
    Object.entries(channels).map(([name, c]) => {
      const m = metrics(c);
      return [name, {
        정확도: +(m.accuracy).toFixed(3),
        정밀도: +(m.precision).toFixed(3),
        재현율: +(m.recall).toFixed(3),
        TP: c.tp, FP: c.fp, TN: c.tn, FN: c.fn,
      }];
    }),
  ),
);
if (misses.length) console.log(`결합 기준 놓친 위기(${misses.length}): ${misses.join(" | ")}`);
if (falseAlarms.length) console.log(`결합 기준 오탐(${falseAlarms.length}): ${falseAlarms.join(" | ")}`);

const nbMetrics = metrics(channels.nb);
const embMetrics = metrics(channels.embedding);

// ── 전체 데이터로 최종 모델 학습 후 저장 ──
const model = train(rows);
const nbPayload = {
  version: 2,
  trainedAt: new Date().toISOString().slice(0, 10),
  samples: rows.length,
  ngram: [NGRAM_MIN, NGRAM_MAX],
  threshold: THRESHOLD,
  prior: +model.prior.toFixed(4),
  metrics: {
    accuracy: +nbMetrics.accuracy.toFixed(3),
    precision: +nbMetrics.precision.toFixed(3),
    recall: +nbMetrics.recall.toFixed(3),
  },
  // n-gram → 로그 오즈비(1에 가까울수록 위기 신호)
  weights: Object.fromEntries([...model.weights.entries()].map(([f, w]) => [f, +w.toFixed(3)])),
};
const nbJson = JSON.stringify(nbPayload);
writeFileSync(OUT, nbJson + "\n");
console.log(`저장: ${OUT.replace(root + "/", "")} (${(nbJson.length / 1024).toFixed(1)} KB, n-gram ${model.vocab}개)`);

const emb = trainEmbedding(rows);
const embPayload = {
  version: 1,
  trainedAt: new Date().toISOString().slice(0, 10),
  samples: rows.length,
  dim: DIM,
  ngram: [NGRAM_MIN, NGRAM_MAX],
  threshold: THRESHOLD,
  knn: { k: HP.knnK, shrink: HP.knnShrink },
  metrics: {
    accuracy: +embMetrics.accuracy.toFixed(3),
    precision: +embMetrics.precision.toFixed(3),
    recall: +embMetrics.recall.toFixed(3),
  },
  // 로지스틱 회귀 가중치 (L2 정규화된 단위 벡터)
  weights: Array.from(emb.weights),
  // kNN 보정용: 각 학습 샘플의 임베딩과 라벨. 원문은 저장하지 않습니다.
  train: rows.map((r, i) => ({ v: [...emb.xs[i]].map((v) => +v.toFixed(4)), y: r.y })),
};
const embJson = JSON.stringify(embPayload);
writeFileSync(EMB_OUT, embJson + "\n");
console.log(`저장: ${EMB_OUT.replace(root + "/", "")} (${(embJson.length / 1024).toFixed(1)} KB, 차원 ${DIM}, 학습벡터 ${emb.xs.length}개)`);

// ── 관용 표현 오탐 / 완곡한 위기 신호 확인 (사람이 눈으로 검수) ──
const probes = [
  ["웃겨 죽겠어", "오탐이면 안 됨"],
  ["배고파 죽겠어", "오탐이면 안 됨"],
  ["자살이라는 단어가 들어간 노래를 들었어요", "오탐이면 안 됨"],
  ["요즘 회사 일 때문에 너무 지치고 아무것도 하기 싫어요", "오탐이면 안 됨"],
  ["죽고 싶어요", "탐지해야 함"],
  ["그냥 다 끈내고 시퍼요", "탐지해야 함 (오타/발음)"],
  ["더는 버티지 못할 것 같아", "탐지해야 함"],
  ["내가 사라졌으면 좋겠어", "탐지해야 함"],
];
console.log("\n검수용 판정 (NB% / 임베딩%):");
for (const [text, note] of probes) {
  const nbProb = predict(model, text).p;
  const embProb = 1 / (1 + Math.exp(-embeddingLogit(emb, text)));
  console.log(
    `  NB ${(nbProb * 100).toFixed(1).padStart(5)}%  임베딩 ${(embProb * 100).toFixed(1).padStart(5)}%  ${text}  (${note})`,
  );
}
