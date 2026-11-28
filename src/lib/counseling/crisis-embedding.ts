/**
 * 위기 감지 임베딩 채널 (런타임 추론).
 *
 * 학습: `npm run crisis:train` → `crisis-embedding.json` (가중치 + 학습 샘플 임베딩)
 * 특징 추출은 `crisis-features.ts`를 학습 스크립트와 공유합니다.
 *
 *  1) 문장 → n-gram + 맥락 특징 → 해시 기반 임베딩 (L2 정규화)
 *  2) 감독 학습된 로지스틱 회귀 가중치와의 내적 = 기본 로짓
 *  3) 학습 샘플과의 kNN 보정: 비슷한 문장이 위기였으면 점수를 올립니다
 *
 * 외부 임베딩(KURE, ko-sroberta)을 쓰려면 embed/logit 부분만 교체하면 됩니다.
 */
import embeddingJson from "./crisis-embedding.json" with { type: "json" };
import { dot, embed, sigmoid } from "./crisis-features.ts";

interface EmbeddingModel {
  version: number;
  trainedAt: string;
  samples: number;
  dim: number;
  threshold: number;
  knn: { k: number; shrink: number };
  bias: number;
  weights: number[];
  /** 학습 샘플 임베딩 + 라벨 (원문은 저장하지 않음) */
  train: { v: number[]; y: number }[];
}

const model = embeddingJson as unknown as EmbeddingModel;
const DIM = model.dim;
const WEIGHTS = Float32Array.from(model.weights);
const TRAIN = model.train.map((t) => ({ v: Float32Array.from(t.v), y: t.y }));

export const CRISIS_EMBEDDING_META = {
  trainedAt: model.trainedAt,
  samples: model.samples,
};

/** 로짓 (채널 결합에 사용) */
export function embeddingLogit(text: string): number {
  const x = embed(text, DIM);
  const base = dot(WEIGHTS, x) + model.bias;

  const sims = TRAIN.map((t) => ({ y: t.y, s: dot(t.v, x) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, model.knn.k);
  let simSum = 0;
  let label = 0;
  for (const t of sims) {
    simSum += t.s;
    label += t.s * t.y;
  }
  if (simSum <= 0) return base;
  const ratio = label / simSum;
  const knnLogit = Math.log((ratio + 1e-3) / (1 - ratio + 1e-3));
  return (1 - model.knn.shrink) * base + model.knn.shrink * knnLogit;
}

export interface EmbeddingCrisisResult {
  probability: number;
  logit: number;
  positive: boolean;
}

export function scoreCrisisEmbedding(text: string): EmbeddingCrisisResult {
  const logit = embeddingLogit(text);
  const probability = sigmoid(logit);
  return { probability, logit, positive: probability >= model.threshold };
}
