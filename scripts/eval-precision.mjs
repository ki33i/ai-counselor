/**
 * 정밀도 측정 (held-out 검증셋).
 *
 *   npm run crisis:eval
 *
 * data/crisis-test.tsv 는 학습에 쓰지 않는 문장입니다. 실제 앱 추론 코드
 * (src/lib/counseling/*.ts)를 그대로 import 하므로 "측정한 것 = 출시되는 것"입니다.
 *
 * 두 숫자를 함께 봐야 합니다:
 *  - CV (train 기준): 학습 스크립트가 같은 데이터 안에서 측정한 보수적 추정치
 *  - held-out (이 스크립트): 처음 보는 문장에서의 결과
 * held-out이 CV보다 좋게 나오면, 검증셋이 더 쉬웠다는 뜻이지 성능이 더 좋다는 뜻이 아닙니다.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { analyzeCrisis } from "../src/lib/counseling/crisis.ts";
import { CRISIS_FUSION_META } from "../src/lib/counseling/crisis-fusion.ts";
import { classifyCrisis } from "../src/lib/counseling/crisis-keywords.ts";
import { scoreCrisisEmbedding } from "../src/lib/counseling/crisis-embedding.ts";
import { scoreCrisisModel } from "../src/lib/counseling/crisis-model.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function load(path) {
  return readFileSync(join(root, path), "utf8")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const [y, ...rest] = l.split("\t");
      return { y: Number(y), text: rest.join("\t") };
    });
}

const train = load("data/crisis-samples.tsv");
const trainSet = new Set(train.map((r) => r.text));
const rows = load("data/crisis-test.tsv");
const leaked = rows.filter((r) => trainSet.has(r.text));
if (leaked.length) console.warn(`⚠ 검증셋 중 학습셋과 중복 ${leaked.length}개 (제외)`);
const test = rows.filter((r) => !trainSet.has(r.text));

const channels = {
  "규칙(키워드)": (t) => classifyCrisis(t) !== null,
  "NB": (t) => scoreCrisisModel(t).positive,
  "임베딩": (t) => scoreCrisisEmbedding(t).positive,
  "NB∥임베딩 (가드 없이)": (t) => scoreCrisisModel(t).positive || scoreCrisisEmbedding(t).positive,
  "앱 판정 (현재)": (t) => analyzeCrisis(t).detected,
};

const results = [];
let fps = [];
let fns = [];
for (const [name, fn] of Object.entries(channels)) {
  let tp = 0, fp = 0, tn = 0, fn_ = 0;
  const fpList = [];
  const fnList = [];
  for (const r of test) {
    const pred = fn(r.text);
    if (r.y === 1 && pred) tp++;
    else if (r.y === 1) {
      fn_++;
      fnList.push(r.text);
    } else if (pred) {
      fp++;
      fpList.push(r.text);
    } else tn++;
  }
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn_ === 0 ? 0 : tp / (tp + fn_);
  results.push({
    채널: name,
    정밀도: +(precision * 100).toFixed(1),
    재현율: +(recall * 100).toFixed(1),
    F1: +((precision + recall) * 100 / 2 * (precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)) / 100 * 100).toFixed(1),
    TP: tp,
    FP: fp,
    FN: fn_,
    TN: tn,
  });
  if (name === "앱 판정 (현재)") {
    fps = fpList;
    fns = fnList;
  }
}

const cv = CRISIS_FUSION_META.crossValidation;
console.log(`held-out 검증셋 ${test.length}문장 (위기 ${test.filter((r) => r.y === 1).length} / 비위기 ${test.filter((r) => r.y === 0).length})`);
console.log(`학습 데이터 CV(보수적 추정): 정밀도 ${(cv.precision * 100).toFixed(1)}% · 재현율 ${(cv.recall * 100).toFixed(1)}%\n`);
console.table(results);

if (fps.length) {
  console.log(`\n앱 판정 오탐 (${fps.length}):`);
  for (const t of fps) console.log(`  ✗ ${t}`);
}
if (fns.length) {
  console.log(`\n앱 판정 미탐 (${fns.length}):`);
  for (const t of fns) {
    const r = analyzeCrisis(t);
    console.log(`  ✗ nb=${r.modelProbability.toFixed(2)} emb=${r.embeddingProbability.toFixed(2)} rule=${r.keyword ?? "-"}  ${t}`);
  }
}
