"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type SubmitEvent } from "react";
import { CrisisBanner } from "@/components/CrisisBanner";
import { CRISIS_HEADER, type ChatMessage } from "@/types/chat";

const GREETING: ChatMessage = {
  role: "assistant",
  content: "안녕하세요, 마음쉼이에요. 오늘 어떤 마음으로 찾아오셨나요? 편하게 이야기해 주세요.",
};

export function Chat() {
  // 인사말은 화면 표시용이며 API로 보내지 않습니다 (대화는 user 메시지로 시작해야 함).
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCrisis, setShowCrisis] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, showCrisis]);

  async function send(e?: SubmitEvent<HTMLFormElement>) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || isLoading) return;

    const history: ChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setError(null);
    setIsLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
      });
      if (res.headers.get(CRISIS_HEADER) === "true") setShowCrisis(true);
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "응답을 받지 못했어요.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let reply = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        reply += decoder.decode(value, { stream: true });
        setMessages([...history, { role: "assistant", content: reply }]);
      }
      if (!reply.trim()) throw new Error("응답이 비어 있어요.");
    } catch (err) {
      // 실패한 빈 응답은 제거하고, 사용자 메시지는 남겨 둡니다.
      setMessages(history);
      setError(err instanceof Error ? err.message : "알 수 없는 오류가 발생했어요.");
    } finally {
      setIsLoading(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // 한글 IME 조합 중 Enter는 무시해야 마지막 글자가 중복 전송되지 않습니다.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  const display = [GREETING, ...messages];

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex flex-1 flex-col gap-3" aria-live="polite">
        {display.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className={
                "max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 leading-relaxed " +
                       (m.role === "user" ? "bg-teal-600 text-white" : "bg-white text-stone-800 shadow-sm ring-1 ring-stone-200")
              }
            >
              {m.content || <span className="text-stone-400">생각을 정리하고 있어요…</span>}
            </div>
          </div>
        ))}
        {showCrisis && <CrisisBanner />}
        {error && (
          <p role="alert" className="text-center text-sm text-rose-600">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={() => setShowCrisis(true)}
          className="self-start text-xs text-stone-500 underline underline-offset-2 hover:text-rose-700"
        >
          지금 많이 힘들다면 도움 받을 곳 보기
        </button>
        <div ref={bottomRef} />
      </div>

      <form onSubmit={send} className="sticky bottom-0 flex gap-2 bg-stone-50 pb-4 pt-2">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          maxLength={4000}
          placeholder="마음속 이야기를 적어 주세요 (Shift+Enter 줄바꿈)"
          aria-label="메시지 입력"
          className="flex-1 resize-none rounded-2xl border border-stone-300 bg-white px-4 py-3 outline-none focus:border-teal-500"
        />
        <button
          type="submit"
          disabled={isLoading || !input.trim()}
          className="rounded-2xl bg-teal-600 px-5 font-medium text-white transition hover:bg-teal-700 disabled:opacity-40"
        >
          보내기
        </button>
      </form>
    </div>
  );
}
