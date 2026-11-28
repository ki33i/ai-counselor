/**
 * 위기 분류기 학습 (의존성 없음, Node만 있으면 실행).
 *
 *   npm run crisis:train      # 학습 + 교차검증 + held-out 점검 + 오탐/미탐 목록
 *
 * 특징 추출은 src/lib/counseling/crisis-features.ts, 가드는 crisis-guards.ts를
 * 학습·런타임이 **공유**합니다. 이 스크립트는 "학습"만 하고, 최종 판정 규칙
 * (임계값/AND·OR/가드 유무)은 아래에서 교차검증으로 고른 값을 JSON에 저장합니다.
 *
 * 이 스크립트가 만드는 파일
 *   1) crisis-model.json      NB: n-gram + 맥락(cue) + 주제(topic) 특징의 로그 오즈비
 *   2) crisis-embedding.json  해시 임베딩 + 로지스틱 회귀 + kNN 기억 보정
 *   3) crisis-fusion.json     채널 결합 규칙 + 교차검증 성능
 *
 * 측정 원칙 (초기에 이 원칙을 어겨 지표가 부풀려졌던 이력이 있습니다)
 *  - 교차검증 지표는 **그 fold를 학습하지 않은 모델**로 예측한 값만 씁니다(in-sample 금지).
 *  - 규칙 선택은 학습 fold 안에서만, 최종 보고는 학습에 쓰지 않은 fold로 합니다.
 *  - held-out(data/crisis-test.tsv)은 오탐/미탐 **사례를 보는 용도**로만 씁니다.
 *    문장 수가 적고 제가 직접 골라서, 여기 점수만으로 "정밀도 100%"라고 말하면 안 됩니다.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { NGRAM_MIN, NGRAM_MAX, embed, dot, extractFeatures, sigmoid } from "../src/lib/counseling/crisis-features.ts";
import { judgeCrisis } from "../src/lib/counseling/crisis-decision.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_NB = join(root, "src/lib/counseling/crisis-model.json");
const OUT_EMB = join(root, "src/lib/counseling/crisis-embedding.json");
const OUT_FUSION = join(root, "src/lib/counseling/crisis-fusion.json");

// ── 설정 ────────────────────────────────────────────────────────────
const K = 5;
/** 정밀도 하한. 이보다 낮은 규칙은 고르지 않고, 넘는 규칙 중 F1이 가장 높은 것을 고릅니다. */
const MIN_PRECISION = Number(process.env.MIN_PRECISION ?? 0.85);
const PRIOR_WEIGHT = 0; // 양성 비율이 높은 시드 데이터에서 prior를 더하면 과탐이 늘어 0

// 임베딩 학습 하이퍼파라미터. 교차검증으로 비교한 결과는 docs/crisis-classifier.md 참고.
// (lr 2/400 epoch는 로짓이 눌혀 AUC 0.86, lr 5/1500은 0.90 — 후자가 더 넓은 임계값 영역을 줍니다)
const HP = {
  dim: Number(process.env.EMB_DIM ?? 1024),
  lr: Number(process.env.EMB_LR ?? 5),
  epochs: Number(process.env.EMB_EPOCHS ?? 1500),
  l2: Number(process.env.EMB_L2 ?? 1e-4),
  knnK: Number(process.env.EMB_KNN_K ?? 5),
  knnShrink: Number(process.env.EMB_KNN_SHRINK ?? 0.25),
};

const RULE_GRID = {
  nb: [0.4, 0.5, 0.6, 0.7],
  emb: [0.3, 0.4, 0.5, 0.6, 0.7],
  mode: ["or", "and"],
  guard: [true, false],
};

// ── 데이터 ──────────────────────────────────────────────────────────
const readTsv = (path) =>
  readFileSync(path, "utf8")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const [y, ...rest] = l.split("\t");
      return { y: Number(y), text: rest.join("\t") };
    });

const rows = readTsv(join(root, "data/crisis-samples.tsv"));
const testRows = readTsv(join(root, "data/crisis-test.tsv"));

if (rows.length === 0) throw new Error("학습 데이터가 없습니다.");
if (rows.some((r) => r.y !== 0 && r.y !== 1)) throw new Error("라벨은 0 또는 1이어야 합니다.");
for (const r of testRows) {
  if (!r.text || r.text.length < 4) throw new Error(`검증셋에 비정상 문장: ${JSON.stringify(r)}`);
}

// ── NB 채널 ─────────────────────────────────────────────────────────
function trainNb(samples) {
  const docs = { 0: 0, 1: 0 };
  const counts = new Map();
  for (const s of samples) {
    docs[s.y] += 1;
    for (const f of extractFeatures(s.text)) {
      if (!counts.has(f)) counts.set(f, [0, 0]);
      counts.get(f)[s.y] += 1;
    }
  }
  const vocab = counts.size;
  const weights = new Map();
  // 라플라스 평활화(k=1) 로그 오즈비
  for (const [f, [c0, c1]] of counts) {
    weights.set(f, Math.log(((c1 + 1) / (docs[1] + vocab)) / ((c0 + 1) / (docs[0] + vocab))));
  }
  return { docs, vocab, weights, prior: Math.log(docs[1] / docs[0]) * PRIOR_WEIGHT };
}

/** 합 / √n : 긴 문장이 무조건 위기로 몰리지 않고, 짧은 문장이 과소평가되지 않게. */
function nbLogit(model, text) {
  const diffs = [];
  for (const f of extractFeatures(text)) {
    const w = model.weights.get(f);
    if (w !== undefined) diffs.push(w);
  }
  if (diffs.length === 0) return -6;
  return diffs.reduce((a, b) => a + b, 0) / Math.sqrt(diffs.length) + model.prior;
}

// ── 임베딩 채널 ─────────────────────────────────────────────────────
const DIM = HP.dim;

/**
 * 학습 샘플을 두 부분으로 나눕니다.
 *  - fitting: 로지스틱 가중치 학습
 *  - memory: kNN이 참고하는 "기억" 벡터
 * 같은 샘플로 가중치를 학습하면서 kNN 기억으로도 쓰면, kNN이 자기 자신을 이웃으로 찾아
 * 점수가 1.0에 달라붙습니다(실측: 재현율 붕괴). 그래서 5개 중 1개는 기억 전용으로 뺍니다.
 */
function splitMemory(samples) {
  const memory = [];
  const fitting = [];
  for (let i = 0; i < samples.length; i++) {
    if (i % 5 === 0) memory.push(samples[i]);
    else fitting.push(samples[i]);
  }
  return { fitting, memory };
}

function knnLogitFrom(memoryXs, memoryYs, x) {
  const sims = memoryXs.map((v, j) => ({ y: memoryYs[j], s: dot(v, x) })).sort((a, b) => b.s - a.s).slice(0, HP.knnK);
  let simSum = 0;
  let labelSum = 0;
  for (const t of sims) {
    simSum += t.s;
    labelSum += t.s * t.y;
  }
  if (simSum <= 0) return 0;
  const ratio = labelSum / simSum;
  return Math.log((ratio + 1e-3) / (1 - ratio + 1e-3));
}

/** 로지스틱 회귀 (배치 경사하강 + L2 + 클래스 가중). 반환값은 가중치와 kNN 기억입니다. */
function trainEmbedding(samples) {
  const { fitting, memory } = splitMemory(samples);
  const xs = fitting.map((s) => embed(s.text, DIM));
  const ys = fitting.map((s) => s.y);
  const pos = ys.filter((y) => y === 1).length;
  const neg = ys.length - pos;
  if (pos === 0 || neg === 0) return null; // 한 클래스뿐인 fold는 학습 불가

  const w = new Float64Array(DIM);
  let bias = 0;
  const posW = ys.length / (2 * pos);
  const negW = ys.length / (2 * neg);

  for (let epoch = 0; epoch < HP.epochs; epoch++) {
    const g = new Float64Array(DIM);
    let gb = 0;
    for (let i = 0; i < xs.length; i++) {
      const err = (sigmoid(dot(w, xs[i]) + bias) - ys[i]) * (ys[i] === 1 ? posW : negW);
      for (let d = 0; d < DIM; d++) g[d] += err * xs[i][d];
      gb += err;
    }
    for (let d = 0; d < DIM; d++) w[d] -= HP.lr * (g[d] / xs.length + HP.l2 * w[d]);
    bias -= HP.lr * (gb / xs.length);
  }

  return {
    weights: w,
    bias,
    memXs: memory.map((s) => embed(s.text, DIM)),
    memYs: memory.map((s) => s.y),
  };
}

function embLogit(model, text) {
  const x = embed(text, DIM);
  const base = dot(model.weights, x) + model.bias;
  const knn = knnLogitFrom(model.memXs, model.memYs, x);
  return (1 - HP.knnShrink) * base + HP.knnShrink * knn;
}

// ── 판정 규칙 ───────────────────────────────────────────────────────
/** 앱과 **같은 함수**(judgeCrisis)로 판정합니다. 여기서 규칙을 다시 구현하지 않습니다. */
function judge(rule, s) {
  return judgeCrisis(rule, { text: s.text, nbProbability: s.nb, embProbability: s.emb });
}

function evaluateRule(rule, samples) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const s of samples) {
    const { detected } = judge(rule, s);
    if (s.y === 1 && detected) tp++;
    else if (s.y === 1) fn++;
    else if (detected) fp++;
    else tn++;
  }
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1, tp, fp, tn, fn };
}

// ── 교차검증 ────────────────────────────────────────────────────────
/** fold 모델로 예측한 (라벨, 점수)만 모읍니다. 학습한 샘플은 다시 예측하지 않습니다. */
function crossValidate(samples) {
  const folds = [];
  for (let k = 0; k < K; k++) {
    const train = samples.filter((_, i) => i % K !== k);
    const test = samples.filter((_, i) => i % K === k);
    const nb = trainNb(train);
    const emb = trainEmbedding(train);
    folds.push(
      test.map((s) => ({
        y: s.y,
        text: s.text,
        nb: sigmoid(nbLogit(nb, s.text)),
        emb: emb ? sigmoid(embLogit(emb, s.text)) : 0,
      })),
    );
  }
  return folds;
}

function selectRule(folds) {
  const flat = folds.flat();
  let best = null;
  for (const nb of RULE_GRID.nb) {
    for (const emb of RULE_GRID.emb) {
      for (const mode of RULE_GRID.mode) {
        for (const guard of RULE_GRID.guard) {
          const rule = { nbThreshold: nb, embThreshold: emb, mode, guard };
          const m = evaluateRule(rule, flat);
          // 정밀도 하한을 넘는 규칙 중 F1 최대. 하한을 못 넘으면 순위에서 제외.
          const score = m.precision >= MIN_PRECISION ? m.f1 : -1;
          if (!best || score > best.score) best = { rule, m, score };
        }
      }
    }
  }
  return best;
}

const cvFolds = crossValidate(rows);
const { rule: finalRule, m: cvMetrics } = selectRule(cvFolds);

// 채널별 비교 (모두 fold 예측 기준)
// 주의: 한 채널만 켜려면 **mode는 or**로 두고, 끌 채널의 임계값을 확률 범위 밖(1.1)으로 둡니다.
// mode를 and로 두면 끈 채널 때문에 전체가 항상 거짓이 되어 "키워드만"과 같아집니다.
// (초기 버전이 이 실수로 NB만/임베딩만 행이 키워드와 동일하게 나왔습니다 — 표가 같은 숫자면 의심하세요.)
const flat = cvFolds.flat();
const OFF = 1.1; // 확률은 0..1 이므로 어떤 채널도 통과할 수 없습니다.
const channelTable = {
  "키워드 규칙만(가드 없음)": evaluateRule({ nbThreshold: OFF, embThreshold: OFF, mode: "or", guard: false }, flat),
  "키워드+가드": evaluateRule({ nbThreshold: OFF, embThreshold: OFF, mode: "or", guard: true }, flat),
  "NB만(+가드)": evaluateRule({ nbThreshold: finalRule.nbThreshold, embThreshold: OFF, mode: "or", guard: true }, flat),
  "임베딩만(+가드)": evaluateRule({ nbThreshold: OFF, embThreshold: finalRule.embThreshold, mode: "or", guard: true }, flat),
  "결합+가드 (최종)": cvMetrics,
};

const fmt = (m) => ({
  정밀도: +m.precision.toFixed(3),
  재현율: +m.recall.toFixed(3),
  F1: +m.f1.toFixed(3),
  TP: m.tp, FP: m.fp, FN: m.fn, TN: m.tn,
});

console.log(`학습 데이터 ${rows.length}개 (위기 ${rows.filter((r) => r.y === 1).length}) · ${K}-fold 교차검증`);
console.log(`선택된 규칙: ${JSON.stringify(finalRule)}  (정밀도 하한 ${MIN_PRECISION})`);
console.table(Object.fromEntries(Object.entries(channelTable).map(([k, m]) => [k, fmt(m)])));

// ── 최종 모델 학습 후 저장 ──────────────────────────────────────────
const nbModel = trainNb(rows);
const embModel = trainEmbedding(rows);
if (!embModel) throw new Error("임베딩 학습 실패 (한 클래스만 존재)");

const nbJson = JSON.stringify({
  version: 4,
  trainedAt: new Date().toISOString().slice(0, 10),
  samples: rows.length,
  ngram: [NGRAM_MIN, NGRAM_MAX],
  prior: +nbModel.prior.toFixed(4),
  weights: Object.fromEntries([...nbModel.weights.entries()].map(([f, w]) => [f, +w.toFixed(3)])),
});
writeFileSync(OUT_NB, nbJson + "\n");

const embJson = JSON.stringify({
  version: 3,
  trainedAt: new Date().toISOString().slice(0, 10),
  samples: rows.length,
  dim: DIM,
  knn: { k: HP.knnK, shrink: HP.knnShrink },
  bias: +embModel.bias.toFixed(4),
  weights: Array.from(embModel.weights, (v) => +v.toFixed(4)),
  train: embModel.memXs.map((v, i) => ({ v: Array.from(v, (x) => +x.toFixed(4)), y: embModel.memYs[i] })),
});
writeFileSync(OUT_EMB, embJson + "\n");

const fusionJson = JSON.stringify({
  version: 3,
  trainedAt: new Date().toISOString().slice(0, 10),
  mode: finalRule.mode,
  // 결정 규칙의 필드명은 judgeCrisis의 DecisionRule과 같아야 합니다.
  // (전에는 nb/emb 소문자 필드를 읽어 undefined가 저장됐고, 그 결과 앱의 통계 채널이
  //  영원히 발동하지 않았습니다 — 테스트·빌드는 통과하는 런타임 버그였습니다.)
  nbThreshold: finalRule.nbThreshold,
  embThreshold: finalRule.embThreshold,
  guard: finalRule.guard,
  cv: { precision: +cvMetrics.precision.toFixed(3), recall: +cvMetrics.recall.toFixed(3) },
});

// 저장 전 검증: 필수 필드가 undefined/NaN이면 학습을 실패시킵니다.
const saved = JSON.parse(fusionJson);
for (const key of ["nbThreshold", "embThreshold"]) {
  if (typeof saved[key] !== "number" || Number.isNaN(saved[key])) {
    throw new Error(`결합 규칙 ${key}가 숫자가 아닙니다 (${JSON.stringify(finalRule)}). 판정 규칙 선택을 확인하세요.`);
  }
}
if (!["or", "and"].includes(saved.mode)) throw new Error(`결합 mode가 잘못되었습니다: ${saved.mode}`);
writeFileSync(OUT_FUSION, fusionJson + "\n");

console.log(
  `저장: crisis-model.json ${(nbJson.length / 1024).toFixed(1)}KB / ` +
    `crisis-embedding.json ${(embJson.length / 1024).toFixed(1)}KB / crisis-fusion.json`,
);

// ── held-out: 최종 모델로 사례 점검 (점수 주장 X, 사례 확인용) ──────
const held = testRows.filter((r) => !rows.some((tr) => tr.text === r.text));
const scored = held.map((s) => ({
  y: s.y,
  text: s.text,
  nb: sigmoid(nbLogit(nbModel, s.text)),
  emb: sigmoid(embLogit(embModel, s.text)),
}));
const heldMetrics = evaluateRule(finalRule, scored);
console.log(`\nheld-out(사례 점검용) ${held.length}개: 정밀도 ${heldMetrics.precision.toFixed(3)} · 재현율 ${heldMetrics.recall.toFixed(3)}`);

const fps = scored.filter((s) => s.y === 0 && judge(finalRule, s).detected);
const fns = scored.filter((s) => s.y === 1 && !judge(finalRule, s).detected);
if (fps.length) {
  console.log(`\n오탐 ${fps.length}건:`);
  for (const s of fps) console.log(`  ✗ nb=${s.nb.toFixed(2)} emb=${s.emb.toFixed(2)} [${judge(finalRule, s).by}] ${s.text}`);
}
if (fns.length) {
  console.log(`\n미탐 ${fns.length}건:`);
  for (const s of fns) console.log(`  ✗ nb=${s.nb.toFixed(2)} emb=${s.emb.toFixed(2)} [${judge(finalRule, s).by}] ${s.text}`);
}
