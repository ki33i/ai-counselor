/**
 * 현실 말투 평가셋 측정.
 *
 *   npm run crisis:real            # 튜닝셋(A) + 봉인셋(B) **집계만**
 *   npm run crisis:real -- --reveal # 개별 오류 문장까지 출력 (⚠ 봉인 해제, docs/sealed-log.md 에 기록)
 *
 * 왜 두 세트인가:
 *  - data/real-tune.tsv (A): 오류를 보고 규칙을 고쳐도 됩니다. 분석용.
 *  - data/real-test-sealed.tsv (B): 집계만 봅니다. 규칙을 고친 뒤 "새 문장에서의 성능"은 B로만 말할 수 있습니다.
 *    A에서 잘하는 것은 A에 맞춘 것이지 일반화가 아닙니다(이전에 이 구분을 놓쳐 지표가 부풀려졌습니다).
 *
 * 측정 항목
 *  - 전체 정밀도/재현율
 *  - **형태별 구간**: 짧은 문장, 오타·초성, 제3자·매체 언급, 과거/회복 사연
 *    (실제 사용자 문장은 이 구간에 몰려 있어, 전체 평균보다 구간별이 의사결정에 유용합니다)
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { analyzeCrisis } from "../src/lib/counseling/crisis.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const REVEAL = process.argv.includes("--reveal");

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

/** 문장 형태 분류 (규칙이 아니라 표시용) */
function bucket(text) {
  const t = text.trim();
  const len = [...t].length;
  if (/친구|동생|가족|누가|사람이|영화|뉴스|드라마|노래|게임|소설|기사|교육|캠페인|수업|통계/.test(t)) return "제3자·매체";
  if (/예전|과거|년전|지금은|나아졌|끊은|그만둔|받고 있어|먹고 있어/.test(t)) return "과거·회복";
  // 짧은 문장은 **길이**로 분류합니다. 이전엔 "다$"를 넣어 모든 문장이 짧은 구간으로 몰렸습니다(측정 왜곡).
  // ㅋ/ㅠ 같은 기호는 위기 문장에도 붙으므로("죽고싶다 ㅠㅠ") 구간 분류 근거로 쓰지 않습니다.
  if (/뒤질|시퍼|디짐|디지|시픔|겟다/.test(t) || len <= 10) return "짧은·오타·초성";
  return "보통 문장";
}

function evaluate(rows) {
  const out = { tp: 0, fp: 0, tn: 0, fn: 0 };
  const errors = [];
  const byBucket = new Map();
  for (const r of rows) {
    const d = analyzeCrisis(r.text);
    const positive = d.detected;
    const b = bucket(r.text);
    if (!byBucket.has(b)) byBucket.set(b, { tp: 0, fp: 0, tn: 0, fn: 0 });
    const acc = byBucket.get(b);
    if (r.y === 1 && positive) {
      out.tp++;
      acc.tp++;
    } else if (r.y === 1) {
      out.fn++;
      acc.fn++;
      errors.push({ type: "미탐", r, d });
    } else if (positive) {
      out.fp++;
      acc.fp++;
      errors.push({ type: "오탐", r, d });
    } else {
      out.tn++;
      acc.tn++;
    }
  }
  const precision = out.tp + out.fp === 0 ? 0 : out.tp / (out.tp + out.fp);
  const recall = out.tp + out.fn === 0 ? 0 : out.tp / (out.tp + out.fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { out, precision, recall, f1, errors, byBucket };
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;

function report(name, path, { sealed }) {
  const rows = load(path);
  const res = evaluate(rows);
  console.log(`\n## ${name} (${rows.length}문장, 위기 ${rows.filter((r) => r.y === 1).length})`);
  console.log(`정밀도 ${pct(res.precision)} · 재현율 ${pct(res.recall)} · F1 ${pct(res.f1)}`);
  console.log(`TP ${res.out.tp} / FP ${res.out.fp} / FN ${res.out.fn} / TN ${res.out.tn}`);

  console.log("  구간별:");
  for (const [b, c] of [...res.byBucket.entries()].sort()) {
    const p = c.tp + c.fp === 0 ? null : c.tp / (c.tp + c.fp);
    const r = c.tp + c.fn === 0 ? null : c.tp / (c.tp + c.fn);
    console.log(
      `    ${b.padEnd(12)} P ${p === null ? "  -  " : pct(p)} · R ${r === null ? "  -  " : pct(r)}  (TP ${c.tp} FP ${c.fp} FN ${c.fn})`,
    );
  }

  if (sealed && !REVEAL) {
    console.log("  (봉인: 개별 오류는 출력하지 않습니다)");
    return res;
  }
  if (res.errors.length) {
    console.log(`  오류 ${res.errors.length}건:`);
    for (const e of res.errors) {
      const d = e.d;
      console.log(`    ✗ ${e.type} by=${d.by}${d.keyword ? ` kw=${d.keyword}` : ""}${d.guard ? ` guard=${d.guard}` : ""} nb=${d.modelProbability.toFixed(2)} emb=${d.embeddingProbability.toFixed(2)} | ${e.r.text}`);
    }
  }
  if (sealed) {
    // 봉인 해제 기록: 언제 무엇을 보고 규칙을 고쳤는지 남깁니다.
    const logPath = join(root, "docs/sealed-log.md");
    const entry =
      `\n- ${new Date().toISOString().slice(0, 16).replace("T", " ")} 봉인셋 확인(--reveal): ` +
      `P ${pct(res.precision)} / R ${pct(res.recall)} / 오류 ${res.errors.length}건\n`;
    appendFileSync(logPath, entry);
    console.log("  ⚠ 봉인이 해제되었습니다(docs/sealed-log.md 기록). 이후 결과는 일반화로 볼 수 없습니다.");
  }
  return res;
}

console.log("현실 말투 평가 (실제 채팅 형태: 짧음·오타·초성·제3자·과거 사연)");
const tune = report("A. 튜닝셋", "data/real-tune.tsv", { sealed: false });
const sealed = report("B. 봉인 테스트셋", "data/real-test-sealed.tsv", { sealed: true });

// 출시 판정 기준 (docs/crisis-classifier.md 기준)
const target = { precision: 0.9, recall: 0.9 };
console.log("\n## 출시 판정 기준 대비");
for (const [label, res] of [["A", tune], ["B", sealed]]) {
  const ok = res.precision >= target.precision && res.recall >= target.recall;
  console.log(
    `  ${label}: ${ok ? "통과" : "미달"} (기준 P≥${target.precision}, R≥${target.recall})`,
  );
}
if (!existsSync(join(root, "docs/sealed-log.md"))) {
  console.log("\n참고: docs/sealed-log.md 가 없어도 됩니다 (--reveal 시 생성됩니다).");
}
