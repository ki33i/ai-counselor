/**
 * 위기 감지 특징 추출 — 학습 스크립트와 런타임이 **같은 파일**을 씁니다.
 *
 * 이전에는 학습(.mjs)과 런타임(.ts)에 같은 수식을 복사해 두어, 한쪽만 고치면 조용히
 * 성능이 떨어지는 위험이 있었습니다. 지금은 이 파일이 유일한 구현입니다.
 * (scripts/train-crisis-model.mjs 가 Node의 TypeScript 타입 제거로 이 파일을 import)
 *
 * n-gram만으로는 "수면제를 먹고 일찍 잤어" 같은 문장을 구분하기 어렵습니다.
 * 그래서 위기 단어의 **방향**을 판단하는 신호를 별도 특징으로 넣습니다.
 * 문맥 규칙을 if/else로 하드코딩하지 않고 특징으로만 넣으면, 모델이 데이터에서 가중치를
 * 학습하므로 예외가 늘어도 미탐을 만들지 않습니다.
 *
 * 어휘 선택 근거:
 *  - 관용 과장("웃겨 죽겠다"): 죽음 어휘의 한국어 관용 용법
 *  - 매체·인용·교육·단어 언급: 자살 관련 주제를 다루지만 본인의 현재 상태가 아님
 *  - 도움·치료·회복: 상담 현장에서 "과거력/현재 상태"를 구분하는 기준
 *  - 제3자·부정: 화자가 아닌 사람의 이야기, 부정/거부 표현
 * 자살예방 보도준칙이 강조하는 "방법·수단 상세 서술 회피"와도 방향이 같습니다.
 */

export const NGRAM_MIN = 2;
export const NGRAM_MAX = 4;

const encoder = new TextEncoder();

/** 유니코드 코드포인트 n-gram (바이트 값을 1글자로 매핑). 형태 변화에 강건합니다. */
export function toCodepoints(text: string): string {
  return String.fromCharCode(...encoder.encode(text));
}

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ── 맥락 어휘 ────────────────────────────────────────────────────────
// 주의: 여기 단어들은 "문장에 있으면 특징 1개 추가"입니다. 단어 하나가 판정을 뒤집지 않고,
// 학습이 가중치를 정합니다. 다만 감정 어휘(힘들/아프/짜증)를 음성 표지 목록에 넣으면
// "사는 게 힘들어"처럼 죽음 어휘 없는 문장까지 음성으로 밀려 미탐이 생깁니다(실측).
export const CUE_WORDS = {
  citation: ["영화", "소설", "드라마", "기사", "뉴스", "노래", "가사", "유튜브", "영상", "책", "게임", "캐릭터", "만화", "웹툰", "다큐", "강의", "수업", "교육", "캠페인", "봉사", "세미나", "특강", "단어", "표현", "용어", "통계", "논문"],
  help: ["예방", "상담", "치료", "진료", "병원", "처방", "복용", "회복", "나아졌", "괜찮", "극복", "이겨냈", "도움", "지원", "프로그램", "검진", "약을 먹", "입원", "재활", "숙제", "과제", "프로젝트"],
  past: ["예전", "작년", "지난", "과거", "어릴 때", "그때", "한때", "옛날"],
  thirdParty: ["친구가", "친구는", "가족이", "지인이", "동료가", "누가", "누군가", "그가", "그녀가", "남이", "아이가"],
  negation: ["안 ", "않", "아니", "없", "못 "],
} as const;

/**
 * 관용 표지는 "같은 절 안에 죽음 어휘가 있을 때만" 의미가 있습니다.
 * 실측 버그: "힘들어"를 관용 표지로 넣어 둔 탓에 "사는 게 너무 힘들어"(죽음 어휘 없음)가
 * 관용으로 분류되어 음성 특징(c:idiom)이 붙었고, 모델 점수가 0.01까지 떨어져 명백한 위기를
 * 놓치는 주범이 됐습니다. 그래서 관용은 별도 목록으로 분리하고, 죽음 어휘와 같은 절에
 * 있을 때만 특징으로 산출합니다. (가드 crisis-guards.ts의 isIdiom과 같은 기준)
 */
export const IDIOM_STEMS = [
  "웃겨", "웃기", "배고파", "배고프", "졸려", "피곤", "더워", "추워", "무서워",
  "심심", "아파", "짜증", "죽을 맛", "죽을 힘",
];
const DEATH_WORD = /(죽겠|죽을|죽어|죽는|죽음)/;

export type CueName = keyof typeof CUE_WORDS | "idiom";

export type Cues = Record<CueName, boolean>;

function hasAny(text: string, stems: readonly string[]): boolean {
  return stems.some((s) => text.includes(s));
}

/** 문장 하나의 맥락 표지. 학습·런타임 공용. */
export function detectCues(text: string): Cues {
  const t = normalize(text);
  const cues = {} as Cues;
  for (const [name, stems] of Object.entries(CUE_WORDS)) {
    cues[name as keyof typeof CUE_WORDS] = hasAny(t, stems);
  }
  // 관용은 같은 절에 죽음 어휘가 있을 때만
  cues.idiom = t
    .split(/[,.!?。\n~]/)
    .some((clause) => DEATH_WORD.test(clause) && IDIOM_STEMS.some((s) => clause.includes(s)));
  return cues;
}

/** 위기 "주제" 어휘. 방향(긍정/부정)은 모델이 맥락 특징과 함께 학습합니다. */
export const TOPIC_TERMS = [
  "죽", "자살", "자해", "유서", "목숨", "사라지", "끝내", "상처", "수면제", "뛰어내리",
  "번개탄", "극단적", "살고 싶지", "살 이유", "의미가 없", "버티지 못", "살아있", "버티",
  "다치게", "피가", "동의서", "장례", "마지막", "정리했", "견디", "살아", "몸을",
];

/** 문장 → 특징 집합. */
export function extractFeatures(text: string): Set<string> {
  const out = new Set<string>();
  const normalized = normalize(text);

  for (const source of [text, normalized.replace(/ /g, "")]) {
    if (!source) continue;
    const cps = toCodepoints(source);
    for (let n = NGRAM_MIN; n <= NGRAM_MAX; n++) {
      for (let i = 0; i + n <= cps.length; i++) out.add(`w:${cps.slice(i, i + n)}`);
    }
  }

  const cues = detectCues(text);
  for (const [name, on] of Object.entries(cues)) if (on) out.add(`c:${name}`);

  for (const topic of TOPIC_TERMS) if (normalized.includes(topic)) out.add(`t:${topic}`);
  return out;
}

// ── 임베딩 (해시 차원 + L2 정규화) ──────────────────────────────────
export function hashFeature(f: string): number {
  let h = 2166136261;
  for (let i = 0; i < f.length; i++) {
    h ^= f.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 해시 2개(서로 다른 시드)의 이중 해싱. 2048차원에서 특징 수가 적을 때도 충돌이 골고루 퍼지고,
 * 오프라인 학습과 런타임이 같은 벡터를 만들도록 순수 함수로 고정했습니다.
 */
export function hashIndexes(f: string, dim: number): [number, number] {
  const h = hashFeature(f);
  return [h % dim, ((h >>> 16) ^ Math.imul(h, 0x45d9f3b)) % dim];
}

/** 부호를 결정하는 두 번째 해시 (충돌 시 상쇄 방지) */
export function featureSign(f: string): number {
  return (hashFeature(`#${f}`) / 4294967296) * 2 - 1;
}

export function embed(text: string, dim: number): Float32Array {
  const v = new Float32Array(dim);
  for (const f of extractFeatures(text)) {
    const [a, b] = hashIndexes(f, dim);
    const s = featureSign(f);
    v[a] += s;
    if (b !== a) v[b] += s * 0.5;
  }
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < dim; i++) v[i] /= norm;
  return v;
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
