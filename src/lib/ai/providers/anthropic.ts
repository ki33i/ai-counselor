import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { AiProvider, GenerateOptions } from "@/lib/ai/types";

/** Claude 공식 SDK 기반 제공자. API 키는 절대 클라이언트 번들에 포함되면 안 됩니다. */
export class AnthropicProvider implements AiProvider {
  readonly name = "anthropic";
  readonly model: string;
  private readonly client: Anthropic;

  constructor(apiKey: string, model: string) {
    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  async *streamText({ system, messages, maxTokens = 1024, signal }: GenerateOptions): AsyncIterable<string> {
    const stream = this.client.messages.stream(
      { model: this.model, max_tokens: maxTokens, system, messages },
      { signal },
    );

    // SDK 이벤트(콜백)를 async iterator로 바꿉니다.
    const queue: string[] = [];
    let done = false;
    let failure: unknown = null;
    let wake: (() => void) | null = null;
    const notify = () => {
      wake?.();
      wake = null;
    };

    stream.on("text", (delta) => {
      queue.push(delta);
      notify();
    });
    stream.on("end", () => {
      done = true;
      notify();
    });
    stream.on("error", (error) => {
      failure = error;
      done = true;
      notify();
    });
    stream.on("abort", () => {
      done = true;
      notify();
    });

    try {
      for (;;) {
        const delta = queue.shift();
        if (delta !== undefined) {
          yield delta;
          continue;
        }
        if (done) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      if (failure) throw failure;
    } finally {
      stream.abort();
    }
  }
}
