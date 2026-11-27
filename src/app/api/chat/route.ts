import Anthropic from "@anthropic-ai/sdk";
import { COUNSELOR_MODEL, MAX_OUTPUT_TOKENS, getAnthropicClient } from "@/lib/anthropic";
import { detectCrisis } from "@/lib/counseling/crisis";
import { COUNSELOR_SYSTEM_PROMPT } from "@/lib/counseling/system-prompt";
import { getClientIp, rateLimit } from "@/lib/rate-limit";
import { CRISIS_HEADER, type ChatMessage } from "@/types/chat";

const MAX_MESSAGES = 50;
const MAX_MESSAGE_LENGTH = 4000;

/** 남용 방지: IP당 5분에 30회. 상담 대화 흐름을 방해하지 않을 정도로 넉넉하게 잡습니다. */
const RATE_LIMIT_COUNT = 30;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;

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

  const crisisDetected = detectCrisis(messages[messages.length - 1].content);

  let anthropic: Anthropic;
  try {
    anthropic = getAnthropicClient();
  } catch (error) {
    console.error(error);
    return Response.json({ error: "서버 설정 오류입니다. 관리자에게 문의하세요." }, { status: 500 });
  }

  const stream = anthropic.messages.stream(
    {
      model: COUNSELOR_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: COUNSELOR_SYSTEM_PROMPT,
      messages,
    },
    { signal: request.signal },
  );

  const encoder = new TextEncoder();
  const body$ = new ReadableStream<Uint8Array>({
    start(controller) {
      stream.on("text", (delta) => controller.enqueue(encoder.encode(delta)));
      stream.on("end", () => controller.close());
      stream.on("error", (error) => {
        console.error("Anthropic stream error:", error);
        controller.error(error);
      });
      stream.on("abort", () => controller.close());
    },
    cancel() {
      stream.abort();
    },
  });

  return new Response(body$, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      [CRISIS_HEADER]: String(crisisDetected),
    },
  });
}
