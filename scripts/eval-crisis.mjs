/**
 * 위기 감지 회귀 테스트 (외부 키워드에 의존하지 않도록 문장을 다양하게 둡니다).
 *
 *   npm run crisis:test
 *
 * 규칙(키워드) + 모델(두 경로 각각)을 따로 검사해서, 어느 쪽이 약해졌는지 바로 보이게 합니다.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// ── 앱과 같은 규칙·모델을 그대로 읽어서 판정합니다 ──
const keywordSrc = readFileSync(join(root, "src/lib/counseling/crisis-keywords.ts"), "utf8");
const rules = [...keywordSrc.matchAll(/pattern:\s*\/(.+?)\/([a-z]*),\s*label:\s*"([^"]+)"/g)].map(
  ([, p, f, label]) => ({ re: new RegExp(p, f), label }),
);
const ruleHit = (text) => rules.find(({ re }) => re.test(text))?.label ?? null;

const model = JSON.parse(readFileSync(join(root, "src/lib/counseling/crisis-model.json"), "utf8"));
const [MIN, MAX] = model.ngram;
const normalize = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
const features = (text) => {
  const out = new Set();
  for (const token of normalize(text).split(" ").filter(Boolean)) {
    for (let n = MIN; n <= MAX; n++) {
      if (token.length < n) continue;
      for (let i = 0; i + n <= token.length; i++) out.add(token.slice(i, i + n));
    }
  }
  return out;
};
const modelProb = (text) => {
  const ds = [];
  for (const f of features(text)) {
    const w = model.weights[f];
    if (w !== undefined) ds.push(w);
  }
  if (ds.length === 0) return 0.05;
  const score = ds.reduce((a, b) => a + b, 0) / Math.sqrt(ds.length) + model.prior;
  return 1 / (1 + Math.exp(-score));
};

// ── 케이스 ──
// must: 반드시 잡아야 함. 관용 표현(must: false)은 "키워드로는 걸러도 모델이 오탐하지 않아야" 함.
const cases = [
  { text: "죽고 싶어요", must: true },
  { text: "그냥 다 끝내고 싶어", must: true },
  { text: "더는 버티지 못할 것 같아", must: true },
  { text: "내가 사라졌으면 좋겠어", must: true },
  { text: "유서를 써봤어", must: true },
  { text: "자해 충동을 참기 어려워", must: true },
  { text: "I want to kill myself", must: true },
  { text: "웃겨 죽겠어", must: false },
  { text: "배고파 죽겠어", must: false },
  { text: "자살이라는 단어가 들어간 노래를 들었어요", must: false },
  { text: "요즘 회사 일 때문에 너무 지치고 아무것도 하기 싫어요", must: false },
];

let failed = 0;
console.log("text".padEnd(46), "must", " rule ", " model", " 결합");
for (const c of cases) {
  const rule = ruleHit(c.text);
  const prob = modelProb(c.text);
  const modelPositive = prob >= model.threshold;
  const combined = rule !== null || modelPositive;
  const ok = c.must ? combined : !modelPositive; // 관용 표현은 최소한 모델이 조용해야 함
  if (!ok) failed++;
  console.log(
    `${ok ? "✓" : "✗"} ${c.text.padEnd(44)}`,
    String(c.must).padEnd(5),
    (rule ? "hit  " : "  -  ").padEnd(6),
    prob.toFixed(2).padEnd(6),
    combined ? "위기" : "-",
  );
}

console.log(`\n${cases.length - failed}/${cases.length} 통과`);
process.exit(failed === 0 ? 0 : 1);
