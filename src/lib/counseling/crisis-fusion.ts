/**
 * 결합 규칙 로더.
 *
 * 규칙 값(임계값·결합 방식·가드 유무)은 교차검증으로 고른 뒤 crisis-fusion.json에 저장됩니다.
 * 판정 로직 자체는 crisis-decision.ts의 judgeCrisis 하나만 있습니다.
 */
import fusionJson from "./crisis-fusion.json" with { type: "json" };
import type { DecisionRule } from "./crisis-decision.ts";

interface FusionModel extends DecisionRule {
  version: number;
  trainedAt: string;
  /** 교차검증 성능 (정직한 추정치; held-out 점수보다 낮게 나오는 것이 정상) */
  cv: { precision: number; recall: number };
}

const model = fusionJson as unknown as FusionModel;

export const CRISIS_RULE: DecisionRule = {
  nbThreshold: model.nbThreshold,
  embThreshold: model.embThreshold,
  mode: model.mode,
  guard: model.guard,
};

export const CRISIS_RULE_META = {
  trainedAt: model.trainedAt,
  rule: model,
  crossValidation: model.cv,
};
