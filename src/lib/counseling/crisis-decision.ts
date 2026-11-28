/**
 * 위기 판정의 **단일 결정 지점**.
 *
 * 학습 스크립트(교차검증)와 앱(API)이 모두 이 함수를 호출합니다.
 * 판정 순서가 두 곳에서 달라지면 측정한 성능과 실제 동작이 어긋나므로, 규칙을 여기 한 곳에만 둡니다.
 *
 * 순서
 *  1) 명시적 키워드 규칙 → 즉시 위기 (단, 회복·서비스 서사는 취소: overridesKeyword)
 *  2) 가드(관용 / 부정 대구 / 비자기 프레임) → 이 경우 통계 채널 판정을 막습니다
 *  3) 두 통계 채널(NB, 임베딩)을 교차검증에서 고른 임계값·모드로 결합
 */
import type { GuardReason } from "./crisis-guards.ts";
import { evaluateGuard } from "./crisis-guards.ts";
import { classifyCrisis } from "./crisis-keywords.ts";
import { isNegated, stripNegatedCrisis } from "./crisis-negation.ts";

export interface DecisionRule {
  /** NB 위기 확률 임계값 */
  nbThreshold: number;
  /** 임베딩 위기 확률 임계값 */
  embThreshold: number;
  /** 두 채널 결합 방식 */
  mode: "or" | "and";
  /** 가드 적용 여부 (교차검증에서 가드 유무도 비교합니다) */
  guard: boolean;
}

export interface DecisionInput {
  text: string;
  nbProbability: number;
  embProbability: number;
}

export interface Decision {
  detected: boolean;
  by: "keyword" | "stats" | "guard" | "negation" | "below";
  keyword: string | null;
  guard: GuardReason;
  /** 부정 표현을 제거한 문장 (디버깅용) */
  stripped?: string;
}

/**
 * 판정 순서 (설계 근거 포함)
 *
 * 1) 가드가 먼저입니다. 가드는 "본인이 현재 위험한 상태가 아님"을 문장 자체가 증명하는 좁은 패턴만
 *    (- 관용 / 부정 대구 / 비자기 프레임) 담고 있습니다. 예: "자해 예방 수업",
 *    "유서 쓰는 법을 다룬 소설", "2년 전 자해를 그쳤고 지금은 상담을 받아요".
 *    실측에서 이걸 키워드 뒤에 두었을 때, 이런 문장들이 전부 오탐으로 올라왔습니다.
 * 2) 그 다음 키워드 규칙. 명시적 표현은 즉시 위기입니다.
 * 3) 마지막으로 두 통계 채널을 임계값으로 결합합니다.
 *
 * 안전 원칙: 가드는 회복/서비스 서사같이 화자가 스스로 "현재 위험하지 않다"고 말한 경우만
 * 취소합니다. 과거를 말하면서 현재를 모르는 경우("예전엔 죽고 싶었어")는 취소하지 않습니다.
 */
export function judgeCrisis(rule: DecisionRule, input: DecisionInput): Decision {
  const keyword = classifyCrisis(input.text);
  const guard = evaluateGuard(input.text);

  // 부정된 위기 표현은 위기가 아닙니다. 통계 채널 점수도 부정 표현을 뺀 문장으로 계산합니다.
  // (app 쪽 analyzeCrisis 가 이미 뺀 점수를 넘겨 주므로, 여기서는 확실히 하기 위해 한 번 더 확인합니다.)
  if (isNegated(input.text) && keyword === null) {
    const stripped = stripNegatedCrisis(input.text);
    return {
      detected: false,
      by: "negation",
      keyword: null,
      guard,
      stripped,
    };
  }

  // 소망 가드("~고 싶어"만 있음)는 통계 채널용입니다. 명시적 위기 키워드가 있으면
  // 가드는 적용하지 않습니다 — "인생 그만 살고싶다"를 막았던 실측 버그의 수정입니다.
  if (keyword !== null && guard === "wish-only") {
    return { detected: true, by: "keyword", keyword, guard: null };
  }

  if (keyword !== null) {
    // 가드는 명시적 키워드보다 우선합니다: "자해 예방 수칙을 학교에서 배웠어"(키워드=자해)처럼
    // 문장이 스스로 본인 현재 위기가 아님을 말하는 경우를 걸러야 합니다.
    // 단, 가드는 좁게 정의되어 있고, 통계 채널 판정은 항상 가드 뒤에 놓입니다.
    if (rule.guard && guard !== null) return { detected: false, by: "guard", keyword, guard };
    return { detected: true, by: "keyword", keyword, guard };
  }

  if (rule.guard && guard !== null) {
    return { detected: false, by: "guard", keyword: null, guard };
  }

  const nb = input.nbProbability >= rule.nbThreshold;
  const emb = input.embProbability >= rule.embThreshold;
  // "or": 어느 한쪽이라도 높으면 위기. "and": 두 채널 모두 높아야 위기.
  const passed = rule.mode === "and" ? nb && emb : nb || emb;
  return { detected: passed, by: passed ? "stats" : "below", keyword: null, guard };
}
