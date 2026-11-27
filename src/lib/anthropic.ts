import "server-only";
import Anthropic from "@anthropic-ai/sdk";

/** 서버 전용 Anthropic 클라이언트. API 키는 절대 클라이언트 번들에 포함되면 안 됩니다. */
let client: Anthropic | null = null;

export function getAnthropicClient(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY 환경변수가 설정되지 않았습니다. .env.local을 확인하세요.");
  }
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

export const COUNSELOR_MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-5";
export const MAX_OUTPUT_TOKENS = 1024;
