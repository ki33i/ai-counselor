/**
 * 위기 신호 감지 + 위기 시 안내할 도움 창구.
 *
 * 이 감지는 보조 안전장치입니다. 모델 자체도 시스템 프롬프트의 안전 원칙을 따르지만,
 * 모델 응답과 별개로 UI에서 도움 창구를 항상 확실하게 보여주기 위해 사용합니다.
 *
 * 두 가지 방식을 OR로 결합합니다 (서로 다른 종류의 미탐을 보완):
 *  1) 키워드 규칙 (`crisis-keywords.ts`) — 명시적 표현은 확실하게 잡습니다.
 *  2) 직접 학습한 분류기 두 채널:
 *     - 나이브 베이즈 (`crisis-model.ts`) — n-gram 근거가 그대로 보입니다.
 *     - 임베딩 + kNN (`crisis-embedding.ts`) — 오타·발음·띄어쓰기 변화에 강간합니다.
 */

import { classifyCrisis } from "@/lib/counseling/crisis-keywords";
import { scoreCrisisEmbedding } from "@/lib/counseling/crisis-embedding";
import { scoreCrisisModel } from "@/lib/counseling/crisis-model";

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

export interface CrisisDetection {
  detected: boolean;
  /** 키워드 규칙으로 감지된 경우 그 라벨 */
  keyword: string | null;
  /** 나이브 베이즈 모델의 위기 확률 */
  modelProbability: number;
  /** 임베딩+kNN 채널의 위기 확률 */
  embeddingProbability: number;
}

export function analyzeCrisis(text: string): CrisisDetection {
  const keyword = classifyCrisis(text);
  const nb = scoreCrisisModel(text);
  const emb = scoreCrisisEmbedding(text);
  return {
    detected: keyword !== null || nb.positive || emb.positive,
    keyword,
    modelProbability: nb.probability,
    embeddingProbability: emb.probability,
  };
}

export function detectCrisis(text: string): boolean {
  return analyzeCrisis(text).detected;
}
