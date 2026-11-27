"use client";

import { useEffect } from "react";
import { ErrorScreen } from "@/components/ErrorScreen";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <ErrorScreen
      title="잠시 문제가 생겼어요"
      message="화면을 불러오는 중 오류가 발생했습니다. 다시 시도해 주세요."
      onRetry={reset}
    />
  );
}
