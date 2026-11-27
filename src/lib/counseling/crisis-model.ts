/**
 * 직접 학습한 위기 분류기 (문자 n-gram 베르누이 나이브 베이즈).
 *
 * 학습: `npm run crisis:train` → `crisis-model.json` 생성 (scripts/train-crisis-model.mjs)
 *
 * 설계 노트:
 *  - 모델 파일(수십 KB)은 코드처럼 커밋합니다. 런타임 의존성이 없고 지연이 0에 가깝습니다.
 *  - 학습 때 쓴 전처리(normalize/features)를 여기에서도 "그대로" 재현해야 합니다.
 *  - 키워드 규칙(`crisis-keywords.ts`)과 OR로 결합합니다: 서로 다른 방식의 미탐을 보완합니다.
 */
import modelJson from "@/lib/counseling/crisis-model.json";

interface CrisisModel {
  version: number;
  trainedAt: string;
  samples: number;
  ngram: number[];
  threshold: number;
  prior: number;
  metrics: { accuracy: number; precision: number; recall: number };
  weights: Record<string, number>;
}

const model = modelJson as CrisisModel;
const [MIN, MAX] = model.ngram;

export const CRISIS_MODEL_META = {
  trainedAt: model.trainedAt,
  samples: model.samples,
  metrics: model.metrics,
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 문장 → 문자 n-gram 집합 (학습 스크립트와 동일한 규칙) */
function features(text: string): Set<string> {
  const out = new Set<string>();
  for (const token of normalize(text).split(" ").filter(Boolean)) {
    for (let n = MIN; n <= MAX; n++) {
      if (token.length < n) continue;
      for (let i = 0; i + n <= token.length; i++) out.add(token.slice(i, i + n));
    }
  }
  return out;
}

export interface CrisisModelResult {
  /** 위기일 확률 (0~1) */
  probability: number;
  /** threshold 이상이면 true */
  positive: boolean;
  /** 판단에 크게 기여한 n-gram (디버깅·설명용) */
  evidence: string[];
}

export function scoreCrisisModel(text: string): CrisisModelResult {
  const diffs: number[] = [];
  const evidence: { feature: string; weight: number }[] = [];

  for (const f of features(text)) {
    const w = model.weights[f];
    if (w === undefined) continue;
    diffs.push(w);
    evidence.push({ feature: f, weight: w });
  }

  if (diffs.length === 0) return { probability: 0.05, positive: false, evidence: [] };

  // 학습 스크립트와 동일: 합 / sqrt(n) + prior
  const sum = diffs.reduce((a, b) => a + b, 0);
  const score = sum / Math.sqrt(diffs.length) + model.prior;
  const probability = 1 / (1 + Math.exp(-score));

  evidence.sort((a, b) => b.weight - a.weight);
  return {
    probability,
    positive: probability >= model.threshold,
    evidence: evidence.slice(0, 5).map((e) => e.feature),
  };
}
