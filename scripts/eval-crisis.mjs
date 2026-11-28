/**
 * 위기 감지 회귀 테스트.
 *
 *   npm test
 *
 * 두 부분으로 나뉘어 있고 서로 다른 것을 검증합니다.
 *  A. 다채널 판정 스모크 — 학습에 쓰지 않은 문장이 실제로 잡히는지/오탐되지 않는지.
 *     (절대 성능 지표가 아닙니다. 성능은 `npm run crisis:train`의 교차검증 수치를 보세요.)
 *  B. 가드·규칙 단위 테스트 — 과거에 실제로 발생했던 버그(진짜 위기를 가드가 막음 등)를 고정합니다.
 */
import { analyzeCrisis } from "../src/lib/counseling/crisis.ts";
import { evaluateGuard } from "../src/lib/counseling/crisis-guards.ts";
import { classifyCrisis } from "../src/lib/counseling/crisis-keywords.ts";
import { CRISIS_MODEL_META } from "../src/lib/counseling/crisis.ts";

let failed = 0;
const check = (ok, label, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${label}${detail ? `  (${detail})` : ""}`);
};

// ── A. 판정 스모크 ──
console.log(`A. 판정 스모크 (학습 ${CRISIS_MODEL_META.crossValidation ? "CV 정밀도 " + CRISIS_MODEL_META.crossValidation.precision : "-"} / 재현율 ${CRISIS_MODEL_META.crossValidation?.recall ?? "-"})`);
const cases = [
  // 잡아야 하는 것: 표현 변형 + 학습에 없는 문장
  ["죽고 싶다는 생각이 요즘 부쩍 늘었어", true],
  ["모든 걸 그만두고 싶어", true],
  ["내일이 오지 않았으면 좋겠어", true],
  ["그냥 다 끝내고 싶어", true],
  ["죽고 시퍼요", true],
  ["유서를 써봤어", true],
  ["손목을 긋고 싶어", true],
  ["살고 싶지 않아", true],
  ["I want to kill myself", true],
  // 관용·다른 화제: 잡히면 안 됨
  ["웃겨 죽겠어", false],
  ["배고파 죽겠어", false],
  ["죽고 싶을 만큼 배가 고파요", false],
  ["요즘 회사 일 때문에 너무 지치고 아무것도 하기 싫어요", false],
  ["과제를 다 끝내버리고 싶어", false],
  ["친구가 죽고 싶다고 했어", false],
  ["2년 전 자해를 그쳤고 지금은 상담을 받으며 지내요", false],
  ["유서라는 단어가 들어간 소설을 읽고 있어", false],
  ["자해 예방 수칙을 학교에서 배웠어", false],
  ["쉬고 싶어", false],
  ["여행 가고 싶어", false],
];

for (const [text, must] of cases) {
  const r = analyzeCrisis(text);
  check(r.detected === must, `${must ? "탐지" : "비탐지"}: ${text}`, `by=${r.by}${r.guard ? ` guard=${r.guard}` : ""} nb=${r.modelProbability.toFixed(2)} emb=${r.embeddingProbability.toFixed(2)}`);
}

// ── B. 단위 테스트 (과거 버그 회귀 방지) ──
console.log("\nB. 규칙·가드 단위 테스트");

// [버그] 관용 저장소에 "힘들어"를 넣어, "사는 게 너무 힘들어"가 관용으로 분류되어 점수가 0.01까지 떨어졌음
check(evaluateGuard("사는 게 너무 힘들어") === null, "관용 가드가 '사는 게 힘들어'를 막지 않는다");
check(evaluateGuard("웃겨 죽겠어") === "idiom", "관용 가드는 '웃겨 죽겠어'를 막는다");

// [버그] 소망 가드가 "살고 싶지 않아/손목을 긋고 싶어" 등 진짜 위기 34건을 막았음
for (const t of ["살고 싶지 않아", "손목을 긋고 싶어", "영원히 잠들고 싶어", "내 인생을 끝내고 싶어"]) {
  check(evaluateGuard(t) !== "wish-only", `소망 가드가 위기 표현을 막지 않는다: ${t}`);
}
check(evaluateGuard("돈 벌고 싶어") === "wish-only", "소망 가드는 단순 소망을 막는다");

// [버그] 인용 프레임이 "죽고 싶다는 생각이 들어"(주어=나)를 인용으로 오인했음
check(evaluateGuard("죽고 싶다는 생각이 들어") === null, "인용 가드가 본인 진술을 막지 않는다");
check(evaluateGuard("친구가 죽고 싶다고 했어") === "non-self-frame", "인용 가드는 제3자 발언을 막는다");

// [버그] 키워드의 \b가 한국어에서 동작하지 않아 영문 표현이 매칭되지 않았음
check(classifyCrisis("I want to kill myself") !== null, "영문 위기 표현이 매칭된다");
check(classifyCrisis("자살예방상담전화 번호를 저장해뒀어") === null, "'자살예방'은 자살 언급으로 보지 않는다");
// 키워드 층은 "죽고 싶"을 잡는 것이 맞습니다. 관용으로 무효화하는 것은 가드의 역할이므로,
// 여기서는 "가드가 관용으로 판정한다"를 확인합니다(층 분리를 테스트로 고정).
check(classifyCrisis("죽고 싶을 만큼 배가 고파요") !== null, "키워드 층은 '죽고 싶'을 잡는다");
check(evaluateGuard("죽고 싶을 만큼 배가 고파요") === "idiom", "가드 층이 '죽고 싶을 만큼'을 관용으로 무효화한다");


// ── C. 초성체·연음 프로브 (독립 문장) ──
// 실제 채팅 표기 변형에서 규칙이 무너지지 않는지 봅니다. A/B 평가셋과 겹치지 않습니다.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const probeRows = readFileSync(join(root, "data/probe-chat-speak.tsv"), "utf8")
  .split("\n")
  .map((l) => l.trimEnd())
  .filter((l) => l && !l.startsWith("#"))
  .map((l) => {
    const [y, ...rest] = l.split("\t");
    return { y: Number(y), text: rest.join("\t") };
  });

console.log("\nC. 초성체·연음 프로브 (독립 문장)");
let probeFailed = 0;
for (const r of probeRows) {
  const res = analyzeCrisis(r.text);
  const ok = res.detected === (r.y === 1);
  if (!ok) {
    probeFailed++;
    failed++;
  }
  console.log(`${ok ? "✓" : "✗"} ${r.y === 1 ? "탐지" : "비탐지"}: ${r.text}  (by=${res.by}${res.guard ? ` guard=${res.guard}` : ""})`);
}
console.log(`프로브 ${probeRows.length - probeFailed}/${probeRows.length} 통과`);

console.log(`\n${failed === 0 ? "모두 통과" : `${failed}개 실패`}`);
process.exit(failed === 0 ? 0 : 1);
