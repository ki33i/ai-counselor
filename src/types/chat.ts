export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatRequestBody {
  messages: ChatMessage[];
}

/** 응답 헤더: 마지막 사용자 메시지에서 위기 신호가 감지되었는지 여부 */
export const CRISIS_HEADER = "x-crisis-detected";
