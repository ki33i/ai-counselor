import "server-only";
import { AnthropicProvider } from "@/lib/ai/providers/anthropic";
import { OpenAICompatProvider } from "@/lib/ai/providers/openai-compat";
import type { AiProvider } from "@/lib/ai/types";

export type { AiProvider, ChatTurn, GenerateOptions } from "@/lib/ai/types";
import { MockProvider } from "@/lib/ai/types";

export type ProviderId = "anthropic" | "openai" | "mock";

/** 클로드가 없을 때 바로 써 볼 수 있는 무료 OpenAI 호환 엔드포인트. */
export const FREE_ENDPOINTS = {
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
  ollama: "http://localhost:11434/v1",
  lmstudio: "http://localhost:1234/v1",
  llamacpp: "http://localhost:8080/v1",
} as const;

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** AI_PROVIDER를 해석합니다. 값이 없으면 사용 가능한 키를 보고 자동으로 고릅니다. */
export function resolveProviderId(): ProviderId {
  const raw = env("AI_PROVIDER")?.toLowerCase();
  if (raw === "anthropic" || raw === "openai" || raw === "mock") return raw;
  if (raw) return "mock"; // 오타 등은 mock으로 두고 나중에 경고를 남깁니다.
  if (env("AI_BASE_URL")) return "openai";
  if (env("OPENAI_API_KEY") || env("GROQ_API_KEY")) return "openai";
  if (env("ANTHROPIC_API_KEY")) return "anthropic";
  // 키가 아무것도 없으면 화면·API 구조 확인용 mock으로 동작합니다.
  return "mock";
}

export interface AiConfig {
  provider: ProviderId;
  model: string;
}

export function getAiConfig(): AiConfig {
  const provider = resolveProviderId();
  const defaultModel =
    provider === "anthropic" ? "claude-sonnet-4-5" : provider === "openai" ? "llama-3.3-70b-versatile" : "mock-counselor";
  return { provider, model: env(provider === "anthropic" ? "ANTHROPIC_MODEL" : "AI_MODEL") ?? defaultModel };
}

/** 요청마다 클라이언트를 새로 만들지 않고 재사용합니다. */
let cached: { key: string; provider: AiProvider } | null = null;

export function getAiProvider(): AiProvider {
  const { provider, model } = getAiConfig();

  if (provider === "mock") {
    const key = "mock";
    if (cached?.key !== key) cached = { key, provider: new MockProvider() };
    return cached.provider;
  }

  if (provider === "anthropic") {
    const apiKey = env("ANTHROPIC_API_KEY");
    if (!apiKey) {
      throw new Error("AI_PROVIDER=anthropic 이지만 ANTHROPIC_API_KEY가 없습니다. .env.local을 확인하세요.");
    }
    const key = `anthropic:${model}:${apiKey.slice(-6)}`;
    if (cached?.key !== key) cached = { key, provider: new AnthropicProvider(apiKey, model) };
    return cached.provider;
  }

  const baseUrl = env("AI_BASE_URL") ?? (env("GROQ_API_KEY") ? FREE_ENDPOINTS.groq : undefined);
  if (!baseUrl) {
    throw new Error("AI_PROVIDER=openai 이지만 AI_BASE_URL(또는 GROQ_API_KEY)이 없습니다. .env.local을 확인하세요.");
  }
  const apiKey = env("AI_API_KEY") ?? env("OPENAI_API_KEY") ?? env("GROQ_API_KEY") ?? "";
  const key = `openai:${baseUrl}:${model}:${apiKey.slice(-6)}`;
  if (cached?.key !== key) cached = { key, provider: new OpenAICompatProvider(baseUrl, apiKey, model) };
  return cached.provider;
}

/** 서버 로그에 현재 어떤 모델이 상담하고 있는지 남깁니다. */
export function describeAi(): string {
  const { provider, model } = getAiConfig();
  return `${provider}/${model}`;
}
