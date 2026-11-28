/**
 * NB 채널: n-gram + 맥락(cue) 특징의 로그 오즈비.
 *
 * 학습: `npm run crisis:train` → `crisis-model.json`
 * 특징 추출은 `crisis-features.ts`를 학습 스크립트와 공유합니다.
 */
import modelJson from "./crisis-model.json" with { type: "json" };
import { extractFeatures, sigmoid } from "./crisis-features.ts";

interface NbModel {
  version: number;
  trainedAt: string;
  samples: number;
  ngram: number[];
  threshold: number;
  prior: number;
  weights: Record<string, number>;
}

const model = modelJson as unknown as NbModel;

export const CRISIS_MODEL_META = {
  trainedAt: model.trainedAt,
  samples: model.samples,
};

/** 로짓 (채널 결합에 사용) */
export function modelLogit(text: string): number {
  const s = nbSum(text);
  if (s === null) return -6;
  return s;
}

/** † 합 / √n 귕정화. 평범한 문장은 위기 n-gram이 거의 없어 음수가 크게 나오고, 위기 문장은 강한 양수가 나옵니다.
 * 합만 쓰면 긴 문장이 무조건 위기로 몰리고, 평균을 쓰면 짧은 문장("죽고 싶어")이 과소평가됩니다. */
function nbSum(text: string): number | null {
  const diffs: number[] = [];
  for (const f of extractFeatures(text)) {
    const w = model.weights[f];
    if (w !== undefined) diffs.push(w);
  }
  if (diffs.length === 0) return null;
  // 합 / √n: 긴 문장이 무조건 위기로 몰리지 않고, 짧은 문장이 과소평가되지 않게
  return diffs.reduce((a, b) => a + b, 0) / Math.sqrt(diffs.length) + model.prior;
}

export interface CrisisModelResult {
  probability: number;
  logit: number;
  positive: boolean;
  /** 판단에 크게 기여한 특징 (디버깅·설명용) */
  evidence: string[];
}

export function scoreCrisisModel(text: string): CrisisModelResult {
  const evidence: { feature: string; weight: number }[] = [];
  const diffs: number[] = [];
  for (const f of extractFeatures(text)) {
    const w = model.weights[f];
    if (w === undefined) continue;
    diffs.push(w);
    evidence.push({ feature: f, weight: w });
  }
  evidence.sort((a, b) => b.weight - a.weight);

  const logit = diffs.length === 0 ? -6 : diffs.reduce((a, b) => a + b, 0) / Math.sqrt(diffs.length) + model.prior;
  const probability = sigmoid(logit);
  return {
    probability,
    logit,
    positive: probability >= model.threshold,
    evidence: evidence.slice(0, 6).map((e) => e.feature),
  };
}
