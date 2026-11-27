import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "마음쉼 · AI 심리상담",
  description: "언제든 편하게 마음을 털어놓을 수 있는 AI 심리상담 동반자",
  applicationName: "마음쉼",
  keywords: ["AI 심리상담", "마음쉼", "심리상담", "고민 상담"],
  robots: { index: true, follow: true },
  openGraph: {
    title: "마음쉼 · AI 심리상담",
    description: "언제든 편하게 마음을 털어놓을 수 있는 AI 심리상담 동반자",
    locale: "ko_KR",
    type: "website",
  },
};

/** 모바일 브라우저 UI 색상 (상단 테마) */
export const viewport: Viewport = {
  themeColor: "#fafaf9",
  colorScheme: "light",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
