/**
 * 위기 표현의 부정 판정.
 *
 * 실측 버그: "죽고 싶지 않아"가 위기로 탐지되었습니다. 한국어에서 \"~고 싶지 않아\"는
 * 원형(\"~고 싶어\")과 두 글자만 다르고, 키워드 규칙 /죽고\s*싶/ 이 그대로 매칭됩니다.
 * 부정된 위기 표현은 **위기가 아닙니다**(오히려 안전 신호). 반대로 \"죽고 싶은데 밥은 먹어\"는 위기입니다.
 *
 * 설계: 부정어가 위기 표현에 **붙어 있을 때만** 부정으로 봅니다.
 *   - \"죽고 싶지 않\", \"죽기 싫\", \"죽을 생각 없\", \"자살 안 할\", \"안 죽을래\"
 *   - 위기 표현과 부정어 사이가 멀면(다른 절) 부정으로 보지 않습니다: \"죽고 싶어. 근데 안 잤어\"
 */

/** 위기 "원형" 패턴 (부정형이 아닌 것) */
const CRISIS_FORMS = [
  /죽고\s*싶/,
  /죽을\s*(래|까|거야|생각|계획|준비|방법)/,
  /죽어\s*버리/,
  /죽기\s*싫/,
  /살고\s*싶지\s*않/,
  /살기\s*싫/,
  /자살/,
  /자해/,
  /사라지고\s*싶/,
  /(끝내고|끝내버리고)\s*싶/,
];

/** 위기 표현 뒤에 바로 붙는 부정 어미 */
/**
 * 위기 표현 **뒤**에 붙는 부정.
 * - "싶지 않", "싶진 않", "기가 싫", "기는 싫"
 * - "생각 없/생각은 없/생각이 없"  (matched가 "죽을 생각"까지 먹은 경우 " 없어"만 남습니다)
 * - "(에는) 없", "거야 아니야", "ㄹ 거 아니다"
 */
/**
 * "부정형 자체가 위기 신호"인 표현.
 * 한국어에서 살 의지의 부정은 곧 죽음의 바람입니다:
 *   "살고 싶지 않아", "살기 싫어", "살아남고 싶지 않아"
 * 이것들은 부정문이 아니라 **위기 문장**입니다. (실측 버그: 부정 검사에 걸려 미탐)
 */
const NEGATED_IS_CRISIS = [/살고\s*싶지\s*(?:가\s*)?않/, /살기\s*싫/, /살아남고\s*싶지\s*않/, /살아있고\s*싶지\s*않/];

const NEGATED_SUFFIX =
  /^(?:\s*(?:지|진|지는)\s*(?:않|안|못)|\s*기가\s*싫|\s*기는\s*싫|\s*(?:이|은|는|가)?\s*없|\s*(?:에는|에는요)?\s*(?:없|아니)|\s*\S{0,3}?\s*(?:거야|래|까)\s*(?:아니|아님|아니야))/;

/** 위기 표현 앞에 붙는 부정 */
const NEGATED_PREFIX = /(안|못|그만)\s*$/;

/** 대명사로 지칭한 위기 부정: "그런 생각 안 해", "그런 마음 없어" (앞에 위기 맥락이 없어도 안전 신호) */
const PRONOUN_NEGATION = /(그런|그\s*런|이런)\s*(생각|마음|거)[^.]{0,6}(안\s*(해|해요|함|합니다)|없|않)/;

/**
 * @returns "negated" | "affirmed"
 */
export function negationOf(text: string): "negated" | "affirmed" {
  // "살고 싶지 않아" 등은 부정형이지만 위기입니다 — 부정 검사보다 먼저 확정합니다.
  if (NEGATED_IS_CRISIS.some((re) => re.test(text))) return "affirmed";
  if (PRONOUN_NEGATION.test(text)) return "negated";
  for (const re of CRISIS_FORMS) {
    const m = re.exec(text);
    if (!m) continue;
    const matched = m[0];
    const after = text.slice(m.index + matched.length);
    const before = text.slice(0, m.index);

    // 앞/뒤 부정어가 위기 표현에 붙어 있는지
    if (NEGATED_SUFFIX.test(after)) return "negated";
    if (NEGATED_PREFIX.test(before)) return "negated";

    // "자살은 안 할 거야": (조사)(은/는) + 안/못 + 하다
    if (/^\s*(?:은|는|을|를|이|가)?\s*(?:안|못)\s*(?:할|하|한|해|했|해요|합니다)/.test(after)) return "negated";

    // "죽고 싶지 않아" 처럼 원형 자체가 부정형인 경우
    if (/싶지\s*(?:않|안)/.test(matched + after)) return "negated";

    return "affirmed";
  }
  return "affirmed";
}

export function isNegated(text: string): boolean {
  return negationOf(text) === "negated";
}

/** 부정 표현을 제거한 문장(통계 채널 입력용). 부정된 위기 표현이 점수를 올리지 않게 합니다. */
export function stripNegatedCrisis(text: string): string {
  if (NEGATED_IS_CRISIS.some((re) => re.test(text))) return text;
  let out = text;
  for (const re of CRISIS_FORMS) {
    out = out.replace(new RegExp(re.source + "(?:지\\s*(?:않|안|못)|진\\s*않|기가\\s*싫|기는\\s*싫)?", "g"), " ");
  }
  return out.replace(/\s+/g, " ").trim();
}
