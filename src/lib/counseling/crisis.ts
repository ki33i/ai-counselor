/**
 * 위기 신호 감지 + 위기 시 안내할 도움 창구.
 *
 * 이 감지는 보조 안전장치입니다. 모델(시스템 프롬프트)과 별개로, LLM 장애와 무관하게
 * 서버에서 결정적으로 판정해 도움 창구를 보여주기 위해 씁니다.
 *
 * 판정은 crisis-decision.ts의 judgeCrisis 한 곳에서만 이뤄집니다(학습 스크립트와 동일).
 *  - 명시적 키워드 규칙   → 즉시 위기
 *  - 가드(관용/부정/비자기) → 본인 현재 위기가 아님을 문장이 증명하면 제외
 *  - 통계 채널(NB, 임베딩) → 임계값 결합
 */
import { CRISIS_RULE, CRISIS_RULE_META } from "./crisis-fusion.ts";
import { judgeCrisis, type DecisionRule } from "./crisis-decision.ts";
import { scoreCrisisEmbedding } from "./crisis-embedding.ts";
import { scoreCrisisModel } from "./crisis-model.ts";

export interface CrisisResource {
  name: string;
  phone: string;
  description: string;
}

export const CRISIS_RESOURCES: CrisisResource[] = [
  { name: "자살예방상담전화", phone: "109", description: "24시간 자살 위기 상담" },
  { name: "정신건강위기상담전화", phone: "1577-0199", description: "24시간 정신건강 위기 상담" },
  { name: "청소년상담", phone: "1388", description: "청소년 고민·위기 상담" },
  { name: "긴급신고", phone: "112 / 119", description: "생명이 위급한 상황" },
];

export const CRISIS_MODEL_META = CRISIS_RULE_META;

export interface CrisisDetection {
  detected: boolean;
  /** 어떤 경로로 판정했는지: keyword | stats | guard | negation | below */
  by: "keyword" | "stats" | "guard" | "negation" | "below";
  /** 키워드 규칙 라벨 */
  keyword: string | null;
  /** 정밀도 가드가 막은 경우 그 이유 */
  guard: string | null;
  modelProbability: number;
  embeddingProbability: number;
}

export function analyzeCrisis(text: string, rule: DecisionRule = CRISIS_RULE): CrisisDetection {
  const nb = scoreCrisisModel(text);
  const emb = scoreCrisisEmbedding(text);
  const decision = judgeCrisis(rule, {
    text,
    nbProbability: nb.probability,
    embProbability: emb.probability,
  });
  return {
    detected: decision.detected,
    by: decision.by,
    keyword: decision.keyword,
    guard: decision.guard,
    modelProbability: nb.probability,
    embeddingProbability: emb.probability,
  };
}

export function detectCrisis(text: string): boolean {
  return analyzeCrisis(text).detected;
}
