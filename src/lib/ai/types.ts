/**
 * 상담 AI의 모델 호출 규약.
 *
 * 앱은 특정 회사에 묶이지 않습니다. `.env.local`의 AI_PROVIDER 값으로
 *   - anthropic: Claude (유료, 가장 신뢰도 높음)
 *   - openai:    OpenAI 호환 API — Groq(무료 티어)·Together·OpenRouter·LM Studio·Ollama·llama.cpp 등
 *   - mock:      모델 없이 동작 확인용
 * 중 하나를 골라 씁니다. 새 제공자를 붙이려면 이 파일의 AiProvider만 구현하면 됩니다.
 */

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface GenerateOptions {
  system: string;
  /** 마지막이 반드시 user 메시지여야 합니다. */
  messages: ChatTurn[];
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface AiProvider {
  /** 로그·오류 메시지에 표시할 이름 */
  readonly name: string;
  /** 모델 이름 (로그·UI 표시용) */
  readonly model: string;
  /** 텍스트 델타를 순서대로 내보냅니다. */
  streamText(options: GenerateOptions): AsyncIterable<string>;
}

/** 스트림을 "덩어리 하나씩 꺼내기" 형태로 감싸 라우트 핸들러에서 pull 방식으로 쓸 수 있게 합니다. */
export interface DeltaReader {
  next(): Promise<IteratorResult<string>>;
  close(): Promise<void>;
}

export function readDeltas(source: AsyncIterable<string>): DeltaReader {
  const iterator = source[Symbol.asyncIterator]();
  return {
    next: () => iterator.next(),
    close: async () => {
      await iterator.return?.();
    },
  };
}

/** 모델이 붙지 않은 테스트용 제공자. 매번 같은 문장을 흉내 내며 스트리밍합니다. */
export class MockProvider implements AiProvider {
  readonly name = "mock";
  readonly model = "mock-counselor";

  async *streamText(options: GenerateOptions): AsyncIterable<string> {
    const last = options.messages.at(-1)?.content ?? "";
    const reply =
      `[mock 응답] "${last.slice(0, 30)}"라고 말해 주셔서 고마워요. ` +
      "지금 마음에 가장 크게 남는 감정은 무엇인가요?";
    for (const chunk of reply.match(/.{1,4}/gs) ?? []) {
      yield chunk;
      await new Promise((r) => setTimeout(r, 30));
    }
  }
}
