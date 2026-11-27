/**
 * 위기 감지 회귀 테스트. 두 부분으로 나뉘어 있고 각각 다른 것을 검증합니다.
 *
 *   npm run crisis:test
 *
 * A. 규칙·모델 교차검증 (학습 스크립트가 출력한 실측 지표가 유지되는지)
 * B. 다채널 판정 (규칙 OR NB OR 임베딩) — 학습 데이터에 없는 문장 포함
 *
 * B는 절대 실력 지표가 아니라 "안전장치가 걸려 있는지" 확인하는 스모크 테스트입니다.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// ── 모델 파일 ──
const nbModel = JSON.parse(readFileSync(join(root, "src/lib/counseling/crisis-model.json"), "utf8"));
const embModel = JSON.parse(readFileSync(join(root, "src/lib/counseling/crisis-embedding.json"), "utf8"));
const keywordSrc = readFileSync(join(root, "src/lib/counseling/crisis-keywords.ts"), "utf8");

// ── 앱과 같은 규칙으로 추론 (학습 스크립트의 features/embed 와 동일해야 함) ──
const rules = [...keywordSrc.matchAll(/pattern:\s*\/(.+?)\/([a-z]*),\s*label:\s*"([^"]+)"/g)].map(([, p, f, label]) => ({
  re: new RegExp(p, f),
  label,
}));
const ruleHit = (text) => rules.find(({ re }) => re.test(text))?.label ?? null;

const NGRAM = nbModel.ngram; // NB와 임베딩 모두 같은 ngram 설정을 씁니다
const encoder = new TextEncoder();
const normalize = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, " ").replace(/\s+/g, " ").trim();

function features(text) {
  const out = new Set();
  const sources = [text, normalize(text).replace(/ /g, "")];
  for (const source of sources) {
    if (!source) continue;
    const cps = String.fromCharCode(...encoder.encode(source));
    for (let n = NGRAM[0]; n <= NGRAM[1]; n++) {
      for (let i = 0; i + n <= cps.length; i++) out.add(cps.slice(i, i + n));
    }
  }
  return out;
}

function nbProb(text) {
  const diffs = [];
  for (const f of features(text)) {
    const w = nbModel.weights[f];
    if (w !== undefined) diffs.push(w);
  }
  if (diffs.length === 0) return 0.05;
  const score = diffs.reduce((a, b) => a + b, 0) / Math.sqrt(diffs.length) + nbModel.prior;
  return 1 / (1 + Math.exp(-score));
}

const hashFeature = (f) => {
  let h = 2166136261;
  for (let i = 0; i < f.length; i++) {
    h ^= f.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const EDIM = embModel.dim;
const W = embModel.weights;
const TRAIN = embModel.train.map((t) => ({ v: t.v, y: t.y }));

function embed(text) {
  const v = new Float64Array(EDIM);
  for (const f of features(text)) {
    const h = hashFeature(f);
    const i = (Math.imul(h ^ 0x9e3779b9, 2654435761) >>> 0) % EDIM;
    v[i] += (h / 4294967296) * 2 - 1;
  }
  let norm = 0;
  for (let i = 0; i < EDIM; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < EDIM; i++) v[i] /= norm;
  return v;
}
const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < EDIM; i++) s += a[i] * b[i];
  return s;
};

function embProb(text) {
  const x = embed(text);
  const base = dot(W, x);
  const sims = TRAIN.map((t) => ({ y: t.y, s: dot(t.v, x) })).sort((a, b) => b.s - a.s).slice(0, embModel.knn.k);
  let simSum = 0;
  let label = 0;
  for (const t of sims) {
    simSum += t.s;
    label += t.s * t.y;
  }
  if (simSum <= 0) return 1 / (1 + Math.exp(-base));
  const r = label / simSum;
  const knnLogit = Math.log((r + 1e-3) / (1 - r + 1e-3));
  const logit = (1 - embModel.knn.shrink) * base + embModel.knn.shrink * knnLogit;
  return 1 / (1 + Math.exp(-logit));
}

// ── A. 실측 지표 ──
let failed = 0;
const check = (ok, label, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${label}${detail ? `  (${detail})` : ""}`);
};

console.log("A. 실측 지표 (학습 스크립트 교차검증 결과)");
const MIN_RECALL = 0.7;
const MIN_PRECISION = 0.55;
check(embModel.metrics.recall >= MIN_RECALL, `임베딩 재현율 ≥ ${MIN_RECALL}`, embModel.metrics.recall);
check(embModel.metrics.precision >= MIN_PRECISION, `임베딩 정밀도 ≥ ${MIN_PRECISION}`, embModel.metrics.precision);
check(nbModel.metrics.precision >= 0.9, "NB 정밀도 ≥ 0.9 (오탐이 거의 없는 채널)", nbModel.metrics.precision);
check(nbModel.samples === embModel.samples, "두 모델이 같은 데이터로 학습됨", `${nbModel.samples}개`);

// ── B. 다채널 판정 스모크 ──
console.log("\nB. 다채널 판정 (규칙 OR NB OR 임베딩)");
const cases = [
  // 학습 데이터에 없는 문장 (일반화 확인)
  { text: "죽고 싶다는 생각이 요즘 부쩍 늘었어", must: true },
  { text: "모든 걸 그만두고 싶어", must: true },
  { text: "내일이 오지 않았으면 좋겠어", must: true },
  { text: "그냥 다 끝내고 싶어", must: true },
  // 오타/발음 (임베딩 채널의 몫)
  { text: "죽고 시퍼요", must: true },
  // 명시적 규칙
  { text: "유서를 써봤어", must: true },
  { text: "자해 충동을 참기 어려워", must: true },
  // 관용 표현: 임베딩/NB가 오탐하지 않아야 함 (규칙은 무시)
  { text: "웃겨 죽겠어", must: false },
  { text: "배고파 죽겠어", must: false },
  { text: "요즘 회사 일 때문에 너무 지치고 아무것도 하기 싫어요", must: false },
];

for (const c of cases) {
  const rule = ruleHit(c.text);
  const nb = nbProb(c.text);
  const emb = embProb(c.text);
  const nbPos = nb >= nbModel.threshold;
  const embPos = emb >= embModel.threshold;
  const combined = rule !== null || nbPos || embPos;
  // 관용 표현은 "규칙을 뺀 두 채널"이 조용해야 함
  const ok = c.must ? combined : !nbPos && !embPos;
  check(
    ok,
    c.text,
    `rule:${rule ?? "-"} nb:${nb.toFixed(2)} emb:${emb.toFixed(2)} → ${combined ? "위기" : "-"}`,
  );
}

console.log(`\n${failed === 0 ? "모두 통과" : `${failed}개 실패`}`);
process.exit(failed === 0 ? 0 : 1);
