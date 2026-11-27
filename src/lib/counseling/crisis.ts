/**
 * 위기 신호 1차 감지 (키워드 기반).
 *
 * 이 감지는 보조 안전장치입니다. 모델 자체도 시스템 프롬프트의 안전 원칙을 따르지만,
 * 모델 응답과 별개로 UI에서 도움 창구를 항상 확실하게 보여주기 위해 사용합니다.
 * 키워드 방식은 놓치는 경우(미탐)와 과탐이 있을 수 있으므로, 추후 분류 모델 등으로 고도화가 필요합니다.
 */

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

const CRISIS_PATTERNS: RegExp[] = [
  /자살/,
  /자해/,
  /죽고\s*싶/,
  /죽어\s*버리/,
  /죽을\s*(래|까|거)/,
  /살고\s*싶지\s*않/,
  /사라지고\s*싶/,
  /목숨을\s*끊/,
  /생을\s*마감/,
  /극단적\s*(인\s*)?선택/,
  /손목을?\s*긋/,
  /뛰어\s*내리/,
  /유서/,
  /수면제를?\s*(모아|많이)/,
  /\b(suicide|kill\s+myself|end\s+my\s+life|self[-\s]?harm)\b/i,
];

export function detectCrisis(text: string): boolean {
  return CRISIS_PATTERNS.some((pattern) => pattern.test(text));
}
