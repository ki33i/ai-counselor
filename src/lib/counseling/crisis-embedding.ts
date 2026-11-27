/**
 * 위기 감지 임베딩 채널 (런타임 추론).
 *
 * 학습: `npm run crisis:train` → `src/lib/counseling/crisis-embedding.json`
 *
 * 이 파일은 "외부 임베딩 API 없이, 모델 파일 하나로" 문장 의미를 비교하는 채널입니다.
 *  1) 문장 → 바이트 n-gram → 해시 기반 256차원 임베딩 (L2 정규화)
 *  2) 감독 학습된 로지스틱 회귀 가중치와의 내적 = 기본 점수(로짓)
 *  3) 학습 샘플과의 kNN 보정: 비슷한 문장이 위기였으면 점수를 올립니다
 *
 * 왜 바이트 n-gram 인가:
 *   - "싶어요/싶어/싶다", "근데/군데"처럼 한 점만 다른 표현이 앞부분을 공유합니다.
 *   - 띄어쓰기·문장부호 변화에도 같은 특징을 재사용합니다.
 *   - 경량 모델(수백 KB)이라 서버 시작 비용이 사실상 없고, 네트워크 호출이 없습니다.
 * 외부 임베딩(KURE, ko-sroberta 등)을 쓰고 싶다면 이 파일의 score로 같은 인터페이스만 맞추면 됩니다.
 */
import embeddingJson from "@/lib/counseling/crisis-embedding.json";

interface EmbeddingModel {
  version: number;
  trainedAt: string;
  samples: number;
  dim: number;
  ngram: number[];
  threshold: number;
  knn: { k: number; shrink: number };
  metrics: { accuracy: number; precision: number; recall: number };
  weights: number[];
  /** 학습 샘플 임베딩(1000배 정수) + 라벨. 원문은 저장하지 않습니다. */
  train: { v: number[]; y: number }[];
}

const model = embeddingJson as EmbeddingModel;
const DIM = model.dim;
const [MIN, MAX] = model.ngram;
const WEIGHTS = Float32Array.from(model.weights);
const TRAIN = model.train.map((t) => ({ v: Float32Array.from(t.v, (x) => x / 1000), y: t.y }));

export const CRISIS_EMBEDDING_META = {
  trainedAt: model.trainedAt,
  samples: model.samples,
  metrics: model.metrics,
};

// ── 학습 스크립트(scripts/train-crisis-model.mjs)와 반드시 동일해야 하는 부분 ──

function hashFeature(f: string): number {
  let h = 2166136261;
  for (let i = 0; i < f.length; i++) {
    h ^= f.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const encoder = new TextEncoder();

function features(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/ /g, "");
  const out = new Set<string>();
  for (const source of [text, normalized]) {
    if (!source) continue;
    const cps = String.fromCharCode(...encoder.encode(source));
    for (let n = MIN; n <= MAX; n++) {
      for (let i = 0; i + n <= cps.length; i++) out.add(cps.slice(i, i + n));
    }
  }
  return [...out];
}

function embed(text: string): Float32Array {
  const v = new Float32Array(DIM);
  for (const f of features(text)) {
    const h = hashFeature(f);
    const index = (Math.imul(h ^ 0x9e3779b9, 2654435761) >>> 0) % DIM;
    v[index] += (h / 4294967296) * 2 - 1;
  }
  let norm = 0;
  for (let i = 0; i < DIM; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < DIM; i++) v[i] /= norm;
  return v;
}

function dot(a: Float32Array | number[], b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < DIM; i++) s += a[i] * b[i];
  return s;
}

// ── 추론 ──

export interface EmbeddingCrisisResult {
  probability: number;
  positive: boolean;
  /** 가장 비슷했던 학습 샘플의 라벨(디버깅용, 원문은 없음) */
  nearest: number[];
}

export function scoreCrisisEmbedding(text: string): EmbeddingCrisisResult {
  const x = embed(text);
  const base = dot(WEIGHTS, x);

  const sims = TRAIN.map((t) => ({ y: t.y, s: dot(t.v, x) }));
  sims.sort((a, b) => b.s - a.s);
  const top = sims.slice(0, model.knn.k);

  let simSum = 0;
  let label = 0;
  for (const t of top) {
    simSum += t.s;
    label += t.s * t.y;
  }

  let logit = base;
  if (simSum > 0) {
    const ratio = label / simSum;
    const knnLogit = Math.log((ratio + 1e-3) / (1 - ratio + 1e-3));
    logit = (1 - model.knn.shrink) * base + model.knn.shrink * knnLogit;
  }

  const probability = 1 / (1 + Math.exp(-logit));
  return { probability, positive: probability >= model.threshold, nearest: top.map((t) => t.y) };
}
