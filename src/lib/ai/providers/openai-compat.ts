import "server-only";
import type { AiProvider, GenerateOptions } from "@/lib/ai/types";

/**
 * OpenAI 호환 Chat Completions API 제공자.
 *
 * 아래 서비스는 모두 같은 `/v1/chat/completions` + SSE 형식을 쓰기 때문에
 * 한 번 구현으로 전부 커버됩니다 (baseURL만 바꿔서 사용).
 *
 *   무료 티어:  Groq(https://api.groq.com/openai/v1), OpenRouter, Google AI Studio의 OpenAI 호환 엔드포인트
 *   로컬/오픈소스: LM Studio(http://localhost:1234/v1), Ollama(http://localhost:11434/v1), llama.cpp(llama-server)
 *   유료:       OpenAI, Together, DeepSeek 등
 */
export class OpenAICompatProvider implements AiProvider {
  readonly name = "openai-compatible";
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(baseUrl: string, apiKey: string, model: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.model = model;
  }

  async *streamText({ system, messages, maxTokens = 1024, signal }: GenerateOptions): AsyncIterable<string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    // 로컬 서버(LM Studio, llama.cpp)는 키가 필요 없습니다.
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify({
        model: this.model,
        stream: true,
        max_tokens: maxTokens,
        temperature: 0.7,
        messages: [{ role: "system", content: system }, ...messages],
      }),
    });

    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => "");
      throw new Error(`${this.name} 응답 실패 (${res.status}): ${detail.slice(0, 300)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE 이벤트는 빈 줄로 구분됩니다.
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const event = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        for (const line of event.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") return;
          try {
            const delta = JSON.parse(data).choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta) yield delta;
          } catch {
            // 주석(: keep-alive)이나 불완전한 조각은 무시합니다.
          }
        }
      }
    }
  }
}
