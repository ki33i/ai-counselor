/**
 * 모델 파일 정합성 검사.
 *
 *   npm run crisis:check      (npm test 에 포함)
 *
 * 왜 필요한가: 지금까지 실제로 있었던 런타임 버그는 **빌드와 타입체크가 통과**했습니다.
 *   - crisis-fusion.json에 nbThreshold/embThreshold가 `undefined`로 저장되어(필드명 오타)
 *     앱의 통계 채널이 영원히 발동하지 않았습니다.
 *   - 데이터 파일에 1글자짜리 깨진 줄이 섞여 학습 데이터가 오염된 적이 있습니다.
 *   - 임베딩 JSON의 차원/가중치 길이가 어긋나면 조용히 0점이 됩니다.
 * 이 스크립트는 **파일 내용 자체**를 검사합니다(코드 경로가 아니라 데이터 계약).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { extractFeatures } from "../src/lib/counseling/crisis-features.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));

let failed = 0;
const check = (ok, label, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${label}${detail ? `  (${detail})` : ""}`);
};

// ── 1) 데이터 파일 ──
const loadTsv = (p) =>
  readFileSync(join(root, p), "utf8")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const [y, ...rest] = l.split("\t");
      return { y, text: rest.join("\t") };
    });

for (const file of ["data/crisis-samples.tsv", "data/crisis-test.tsv"]) {
  const rows = loadTsv(file);
  const badLabel = rows.filter((r) => r.y !== "0" && r.y !== "1");
  const tooShort = rows.filter((r) => r.text.trim().length < 4);
  const dup = rows.length - new Set(rows.map((r) => r.text.trim())).size;
  check(badLabel.length === 0, `${file}: 라벨은 0/1`, `${badLabel.length}건 위반`);
  check(tooShort.length === 0, `${file}: 4글자 미만 문장 없음`, tooShort.map((r) => r.text).join(" | "));
  check(dup === 0, `${file}: 중복 문장 없음`, `${dup}건`);
}

const trainTexts = new Set(loadTsv("data/crisis-samples.tsv").map((r) => r.text.trim()));
const leaked = loadTsv("data/crisis-test.tsv").filter((r) => trainTexts.has(r.text.trim()));
check(leaked.length === 0, "검증셋이 학습셋과 겹치지 않음", `${leaked.length}건 중복`);

// ── 2) NB 모델 ──
const nb = readJson("src/lib/counseling/crisis-model.json");
check(typeof nb.prior === "number" && Number.isFinite(nb.prior), "NB: prior가 유한한 수", nb.prior);
const nbWeights = nb.weights ?? {};
const nonNumeric = Object.entries(nbWeights).filter(([, w]) => typeof w !== "number" || !Number.isFinite(w));
check(nonNumeric.length === 0, "NB: 모든 가중치가 유한한 수", nonNumeric.slice(0, 3).map(([k]) => k).join(","));
check(Object.keys(nbWeights).length > 100, "NB: 특징 수가 충분함", `${Object.keys(nbWeights).length}개`);
check(nb.samples > 0 && nb.samples >= loadTsv("data/crisis-samples.tsv").length, "NB: 학습 샘플 수 기록", `${nb.samples}`);

// 가중치가 모두 0이면 학습이 실패한 것 (조용한 실패 감지)
const nearZero = Object.values(nbWeights).filter((w) => Math.abs(w) < 1e-6).length;
check(nearZero < Object.keys(nbWeights).length * 0.5, "NB: 가중치가 전부 0이 아님", `거의 0: ${nearZero}개`);

// 실제 추론 경로가 동작하는지 (파일 계약 -> 런타임)
const sampleFeature = [...extractFeatures("죽고 싶어요")].find((f) => f in nbWeights);
check(Boolean(sampleFeature), "NB: 위기 특징이 학습 가중치에 존재", sampleFeature ?? "없음");

// ── 3) 임베딩 모델 ──
const emb = readJson("src/lib/counseling/crisis-embedding.json");
check(Number.isInteger(emb.dim) && emb.dim > 0, "임베딩: dim이 양의 정수", `${emb.dim}`);
check(Array.isArray(emb.weights) && emb.weights.length === emb.dim, "임베딩: 가중치 길이 = dim", `${emb.weights?.length} vs ${emb.dim}`);
check(typeof emb.bias === "number" && Number.isFinite(emb.bias), "임베딩: bias가 유한한 수", emb.bias);
const memBad = (emb.train ?? []).filter((t) => !Array.isArray(t.v) || t.v.length !== emb.dim || (t.y !== 0 && t.y !== 1));
check(memBad.length === 0, "임베딩: kNN 기억 벡터 차원/라벨 정상", `${memBad.length}건`);
check((emb.train ?? []).length >= emb.knn?.k, "임베딩: 기억 벡터가 k개 이상", `${emb.train?.length} ≥ ${emb.knn?.k}`);

// ── 4) 결합 규칙 ──
const fusion = readJson("src/lib/counseling/crisis-fusion.json");
const isProb = (x) => typeof x === "number" && Number.isFinite(x) && x > 0 && x <= 1;
check(isProb(fusion.nbThreshold), "결합: nbThreshold가 (0,1] 확률값", fusion.nbThreshold);
check(isProb(fusion.embThreshold), "결합: embThreshold가 (0,1] 확률값", fusion.embThreshold);
check(fusion.mode === "or" || fusion.mode === "and", "결합: mode가 or/and", fusion.mode);
check(typeof fusion.guard === "boolean", "결합: guard가 boolean", fusion.guard);
check(
  typeof fusion.cv?.precision === "number" && typeof fusion.cv?.recall === "number",
  "결합: 교차검증 지표 기록",
  `${fusion.cv?.precision} / ${fusion.cv?.recall}`,
);

// 세 파일이 같은 학습 실행의 결과인지 (날짜 일치)
const dates = new Set([nb.trainedAt, emb.trainedAt, fusion.trainedAt]);
check(dates.size === 1, "세 모델이 같은 날짜에 학습됨 (오래된 파일 혼용 방지)", [...dates].join(", "));

console.log(`\n${failed === 0 ? "모델 파일 정합성 OK" : `${failed}개 실패`}`);
process.exit(failed === 0 ? 0 : 1);

// ── 5) 평가셋 오염 방지 (현실 말투 평가셋이 학습 데이터에 섞이면 지표가 무의미) ──
{
  const norm = (t) => t.replace(/\s+/g, "").replace(/[.,!?~…'"“”]/g, "");
  const trainKeys = new Set(loadTsv("data/crisis-samples.tsv").map((r) => norm(r.text)));
  for (const file of ["data/real-tune.tsv", "data/real-test-sealed.tsv"]) {
    const rows = loadTsv(file);
    const overlap = rows.filter((r) => trainKeys.has(norm(r.text)));
    check(overlap.length === 0, `${file}: 학습셋과 겹치지 않음(평가셋 오염 방지)`, `${overlap.length}건`);
  }
  // 봉인셋이 튜닝셋과도 겹치면 "봉인"이 의미 없습니다
  const tuneKeys = new Set(loadTsv("data/real-tune.tsv").map((r) => norm(r.text)));
  const sealedRows = loadTsv("data/real-test-sealed.tsv");
  const dup = sealedRows.filter((r) => tuneKeys.has(norm(r.text)));
  check(dup.length === 0, "봉인셋이 튜닝셋과 겹치지 않음", `${dup.length}건`);
}
