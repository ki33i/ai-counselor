import { Chat } from "@/components/Chat";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4">
      <header className="py-6">
        <h1 className="text-2xl font-semibold text-stone-800">마음쉼</h1>
        <p className="mt-1 text-sm text-stone-500">
          AI 심리상담 동반자입니다. 의료 진단이나 치료를 대신하지 않으며, 위급한 상황에서는 109 또는 112·119로 연락해 주세요.
        </p>
      </header>
      <Chat />
    </main>
  );
}
