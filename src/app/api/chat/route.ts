import { getAiProvider, type AiProvider } from "@/lib/ai";
import { readDeltas } from "@/lib/ai/types";
import { analyzeCrisis } from "@/lib/counseling/crisis";
import { COUNSELOR_SYSTEM_PROMPT } from "@/lib/counseling/system-prompt";
import { getClientIp, rateLimit } from "@/lib/rate-limit";
import { CRISIS_HEADER, type ChatMessage } from "@/types/chat";

const MAX_MESSAGES = 50;
const MAX_MESSAGE_LENGTH = 4000;

/** 남용 방지: IP당 5분에 30회. 상담 대화 흐름을 방해하지 않을 정도로 넉넉하게 잡습니다. */
const RATE_LIMIT_COUNT = 30;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;

const MAX_OUTPUT_TOKENS = 1024;

function parseMessages(body: unknown): ChatMessage[] | null {
  if (typeof body !== "object" || body === null) return null;
  const { messages } = body as { messages?: unknown };
  if (!Array.isArray(messages) || messages.length === 0) return null;

  const parsed: ChatMessage[] = [];
  for (const m of messages) {
    if (
      typeof m !== "object" ||
      m === null ||
      (m.role !== "user" && m.role !== "assistant") ||
      typeof m.content !== "string" ||
      m.content.trim().length === 0 ||
      m.content.length > MAX_MESSAGE_LENGTH
    ) {
      return null;
    }
    parsed.push({ role: m.role, content: m.content });
  }
  // Claude API는 마지막 메시지가 user여야 응답을 생성합니다.
  if (parsed[parsed.length - 1].role !== "user") return null;
  // 컨텍스트 길이 제한: 최근 메시지만 유지 (첫 메시지는 user여야 함)
  let recent = parsed.slice(-MAX_MESSAGES);
  while (recent.length > 0 && recent[0].role !== "user") recent = recent.slice(1);
  return recent;
}

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = rateLimit(`chat:${ip}`, RATE_LIMIT_COUNT, RATE_LIMIT_WINDOW_MS);
  if (!limit.ok) {
    return Response.json(
      { error: `요청이 너무 많아요. 약 ${limit.retryAfter}초 후 다시 말씀해 주세요.` },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter), "Cache-Control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "잘못된 요청 형식입니다." }, { status: 400 });
  }

  const messages = parseMessages(body);
  if (!messages) {
    return Response.json({ error: "메시지 형식이 올바르지 않습니다." }, { status: 400 });
  }

  const crisis = analyzeCrisis(messages[messages.length - 1].content);
  if (crisis.detected) {
    // 어떤 경로로 잡혔는지 남깁니다. 오탐/미탐 검수 때 이 로그가 학습 데이터 후보가 됩니다.
    // (원문 텍스트는 남기지 않습니다 — 상담 내용은 민감정보입니다.)
    console.log(
      `[crisis] by=${crisis.by} keyword=${crisis.keyword ?? "-"} guard=${crisis.guard ?? "-"} ` +
        `nb=${crisis.modelProbability.toFixed(2)} emb=${crisis.embeddingProbability.toFixed(2)}`,
    );
  }

  let ai: AiProvider;
  try {
    ai = getAiProvider();
  } catch (error) {
    console.error(error);
    return Response.json({ error: "서버 설정 오류입니다. 관리자에게 문의하세요." }, { status: 500 });
  }

  const deltas = readDeltas(
    ai.streamText({
      system: COUNSELOR_SYSTEM_PROMPT,
      messages,
      maxTokens: MAX_OUTPUT_TOKENS,
      signal: request.signal,
    }),
  );

  const encoder = new TextEncoder();
  const body$ = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await deltas.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (error) {
        // 스트림이 이미 시작된 뒤에는 상태 코드를 바꿀 수 없으므로 연결을 끊습니다.
        console.error(`${ai.name}/${ai.model} stream error:`, error);
        controller.error(error);
      }
    },
    async cancel() {
      await deltas.close();
    },
  });

  return new Response(body$, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      [CRISIS_HEADER]: String(crisis.detected),
    },
  });
}
