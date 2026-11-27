import Link from "next/link";

interface ErrorScreenProps {
  title: string;
  message: string;
  /** 다시 시도할 수 있는 경우(클라이언트 오류)에만 전달됩니다. */
  onRetry?: () => void;
}

/** 에러·찾을 수 없음 화면의 공통 레이아웃. 서버 컴포넌트에서도 사용할 수 있습니다. */
export function ErrorScreen({ title, message, onRetry }: ErrorScreenProps) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold text-stone-800">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-stone-500">{message}</p>
      <div className="mt-6 flex gap-2">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-2xl bg-teal-600 px-5 py-2.5 font-medium text-white transition hover:bg-teal-700"
          >
            다시 시도
          </button>
        )}
        <Link
          href="/"
          className="rounded-2xl border border-stone-300 px-5 py-2.5 font-medium text-stone-700 transition hover:bg-stone-100"
        >
          상담 화면으로
        </Link>
      </div>
      <p className="mt-10 text-xs text-stone-400">
        위급한 상황이라면 109(자살예방) · 1577-0199(정신건강위기) · 112/119로 연락해 주세요.
      </p>
    </main>
  );
}
