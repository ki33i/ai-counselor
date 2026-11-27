import type { Metadata } from "next";
import { ErrorScreen } from "@/components/ErrorScreen";

export const metadata: Metadata = { title: "페이지를 찾을 수 없어요 · 마음쉼" };

export default function NotFound() {
  return (
    <ErrorScreen
      title="페이지를 찾을 수 없어요"
      message="주소가 바뀌었거나 삭제된 페이지입니다. 상담 화면으로 돌아가 이야기를 이어가 주세요."
    />
  );
}
