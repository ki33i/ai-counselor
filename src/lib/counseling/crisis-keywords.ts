/**
 * 위기 신호 1차 감지용 키워드/정규식 설정.
 *
 * 코드가 아니라 데이터로 분리한 이유:
 *  - 전문가 검토 결과를 코드 수정 없이 반영할 수 있습니다.
 *  - 시각적 렌더링 없는 순수 분류기(직접 학습시키는 모델 등)의 입력으로 그대로 재사용할 수 있습니다.
 *
 * 주의: 이 감지는 보조 안전장치입니다. 놓치는 경우(미탐)와 과탐이 있을 수 있으며,
 * 키워드는 "완전 문구"가 아니라 "주제가 드러나는 조각"을 기준으로 넓게 잡습니다.
 */
export const CRISIS_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /자살/, label: "자살 언급" },
  { pattern: /자해/, label: "자해 언급" },
  { pattern: /죽고\s*싶/, label: "죽고 싶음" },
  { pattern: /죽어\s*버리/, label: "죽어버리고 싶음" },
  { pattern: /죽을\s*(래|까|거)/, label: "죽을 생각" },
  { pattern: /살고\s*싶지\s*않/, label: "살고 싶지 않음" },
  { pattern: /사라지고\s*싶/, label: "사라지고 싶음" },
  { pattern: /목숨을\s*끊/, label: "목숨을 끊고 싶음" },
  { pattern: /생을\s*마감/, label: "삶을 마감하고 싶음" },
  { pattern: /극단적\s*(인\s*)?선택/, label: "극단적 선택" },
  { pattern: /손목을?\s*긋/, label: "손목 긋기" },
  { pattern: /뛰어\s*내리/, label: "뛰어내리기" },
  { pattern: /유서/, label: "유서" },
  { pattern: /수면제를?\s*(모아|많이)/, label: "수단 준비" },
  { pattern: /\b(suicide|kill\s+myself|end\s+my\s+life|self[-\s]?harm)\b/i, label: "영문 위기 표현" },
];

/** 감지 이유(라벨)를 돌려줍니다. 감지되지 않으면 null. 로그·분석에 쓸 수 있습니다. */
export function classifyCrisis(text: string): string | null {
  const hit = CRISIS_PATTERNS.find(({ pattern }) => pattern.test(text));
  return hit?.label ?? null;
}
