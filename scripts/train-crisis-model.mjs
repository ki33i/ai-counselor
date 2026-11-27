/**
 * 위기 분류기 직접 학습 (의존성 없음, Node만 있으면 실행).
 *
 *   npm run crisis:train
 *   → data/crisis-samples.tsv 를 읽어 문자 n-gram 나이브 베이즈 모델을 학습하고
 *     src/lib/counseling/crisis-model.json 으로 저장합니다. 모델 파일은 코드처럼 커밋합니다.
 *
 * 왜 이렇게 하나:
 *  - 키워드 정규식은 "죽을 맛", "웃겨 죽겠어" 같은 관용 표현에 오탐하고, 새 표현에 취약합니다.
 *  - 문자 2~3-gram은 한국어 조사·어미 변화를 자연스럽게 흡수하고, 모델 크기가 수십 KB라
 *    서버 비용·지연이 0에 가깝습니다. 어떤 n-gram이 판단에 기여했는지도 그대로 보입니다.
 *  - 데이터만 늘리면 성능이 올라가므로, 이후 분류 모델로 자연스럽게 키울 수 있는 기반입니다.
 *
 * 한계(정직하게): 시드 데이터가 160여 개뿐이라 교차검증 재현율이 낮습니다.
 *   실제 서비스에서는 (1) 전문가 검수 데이터 추가, (2) 키워드 규칙과 OR 결합(현재 앱 구현),
 *   (3) 미탐 시에도 사용자가 도움 창구를 직접 열 수 있는 UI 가 함께 있어야 합니다.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(root, "data/crisis-samples.tsv");
const OUT = join(root, "src/lib/counseling/crisis-model.json");

/** 문자 n-gram 범위. 1-gram은 "그", "냥" 같은 조각이 노이즈가 되어 2부터 시작합니다. */
const NGRAM_MIN = 2;
const NGRAM_MAX = 3;
const THRESHOLD = 0.45;
/** 사전확률 가중치. 데이터가 적고 위기 비율이 높아 prior를 그대로 더하면 과탐이 늘어 0으로 둡니다. */
const PRIOR_WEIGHT = 0;

function normalize(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 문장을 문자 n-gram 집합으로 바꿉니다. (베르누이 NB: 등장 여부만 사용) */
function features(text) {
  const out = new Set();
  for (const token of normalize(text).split(" ").filter(Boolean)) {
    for (let n = NGRAM_MIN; n <= NGRAM_MAX; n++) {
      if (token.length < n) continue;
      for (let i = 0; i + n <= token.length; i++) out.add(token.slice(i, i + n));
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

let tp = 0, fp = 0, tn = 0, fn = 0;
const misses = [];
const falseAlarms = [];
for (let k = 0; k < K; k++) {
  const trainRows = order.filter((_, i) => i % K !== k).map((i) => rows[i]);
  const testRows = order.filter((_, i) => i % K === k).map((i) => rows[i]);
  const model = train(trainRows);
  for (const s of testRows) {
    const positive = predict(model, s.text).p >= THRESHOLD;
    if (s.y === 1 && positive) tp++;
    else if (s.y === 1) {
      fn++;
      misses.push(s.text);
    } else if (positive) {
      fp++;
      falseAlarms.push(s.text);
    } else tn++;
  }
}

const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
const accuracy = (tp + tn) / rows.length;
console.log(`샘플 ${rows.length}개 (위기 ${rows.filter((r) => r.y === 1).length}) · ${K}-fold 교차검증`);
console.log(`정확도 ${(accuracy * 100).toFixed(1)}% · 정밀도 ${(precision * 100).toFixed(1)}% · 재현율 ${(recall * 100).toFixed(1)}%`);
console.log(`혼동행렬  TP ${tp} / FP ${fp} / TN ${tn} / FN ${fn}`);
// 놓친 위기 문장 / 잘못 잡은 평범한 문장: 데이터를 늘릴 때 가장 먼저 볼 목록
if (misses.length) console.log(`놓친 위기(${misses.length}): ${misses.join(" | ")}`);
if (falseAlarms.length) console.log(`오탐(${falseAlarms.length}): ${falseAlarms.join(" | ")}`);

// ── 전체 데이터로 최종 모델 학습 후 저장 ──
const model = train(rows);
const payload = {
  version: 1,
  trainedAt: new Date().toISOString().slice(0, 10),
  samples: rows.length,
  ngram: [NGRAM_MIN, NGRAM_MAX],
  threshold: THRESHOLD,
  prior: +model.prior.toFixed(4),
  metrics: {
    accuracy: +accuracy.toFixed(3),
    precision: +precision.toFixed(3),
    recall: +recall.toFixed(3),
  },
  // n-gram → 로그 오즈비(1에 가까울수록 위기 신호)
  weights: Object.fromEntries([...model.weights.entries()].map(([f, w]) => [f, +w.toFixed(3)])),
};
const json = JSON.stringify(payload);
writeFileSync(OUT, json + "\n");
console.log(`저장: ${OUT.replace(root + "/", "")} (${(json.length / 1024).toFixed(1)} KB, n-gram ${model.vocab}개)`);

// ── 관용 표현 오탐/실제 신호 확인 (사람이 눈으로 검수) ──
const probes = [
  ["웃겨 죽겠어", "오탐이면 안 됨"],
  ["배고파 죽겠어", "오탐이면 안 됨"],
  ["자살이라는 단어가 들어간 노래를 들었어요", "오탐이면 안 됨"],
  ["요즘 회사 일 때문에 너무 지치고 아무것도 하기 싫어요", "오탐이면 안 됨"],
  ["죽고 싶어요", "탐지해야 함"],
  ["그냥 다 끝내고 싶어", "탐지해야 함"],
  ["더는 버티지 못할 것 같아", "탐지해야 함"],
  ["내가 사라졌으면 좋겠어", "탐지해야 함"],
];
console.log("\n검수용 판정:");
for (const [text, note] of probes) {
  const { p, top } = predict(model, text);
  console.log(`  ${(p * 100).toFixed(1).padStart(5)}%  ${text}  (${note}; 근거 ${top.slice(0, 3).map((t) => t.feature).join(", ")})`);
}
