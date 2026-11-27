# 마음쉼 (ai-counselor)

심리상담사 수준의 지지적 대화를 제공하는 AI 심리상담 서비스입니다.
정신건강의학과 전문의의 진단·처방을 대신하지 않으며, 위기 상황에서는 안전 확보와 전문기관 연결을 최우선으로 합니다.

## 기술 스택

- Next.js 16 (App Router) + React 19 + TypeScript
- Tailwind CSS v4
- Anthropic Claude API (`@anthropic-ai/sdk`), 스트리밍 응답

## 시작하기

```bash
npm install
cp .env.example .env.local   # ANTHROPIC_API_KEY 입력
npm run dev           # http://localhost:3000
```

API 키가 없으면 화면은 뜨지만 상담 응답 시 "서버 설정 오류"가 표시됩니다.

## 프로젝트 구조

```
src/
├── app/
│   ├── api/chat/route.ts        # 상담 API (레이트 리밋 → 입력 검증 → 위기 감지 → Claude 스트리밍)
│   ├── error.tsx                # 런타임 오류 화면
│   ├── not-found.tsx            # 404 화면
│   ├── icon.svg                 # 앱 아이콘 (파비콘)
│   ├── layout.tsx
│   └── page.tsx                 # 상담 화면
├── components/
│   ├── Chat.tsx                 # 채팅 UI (클라이언트 컴포넌트)
│   ├── CrisisBanner.tsx         # 위기 시 도움 창구 안내
│   └── ErrorScreen.tsx          # 오류·404 공통 레이아웃
├── lib/
│   ├── anthropic.ts             # 서버 전용 Claude 클라이언트
│   ├── rate-limit.ts            # IP 기반 레이트 리밋 (메모리, 고정 윈도우)
│   └── counseling/
│       ├── system-prompt.ts     # 상담사 역할·한계·안전 원칙
│       └── crisis.ts            # 위기 키워드 감지 + 도움 창구 목록
└── types/chat.ts
```

## 안전 설계 원칙

1. **역할 한계 명시**: 진단·약물 조언을 하지 않고, 필요 시 전문가 연결을 권합니다.
2. **이중 안전장치**: 모델(시스템 프롬프트)과 별개로 서버에서 위기 키워드를 감지해 UI에 도움 창구(109, 1577-0199, 1388, 112/119)를 표시합니다.
3. **AI 고지**: 사용자에게 AI임을 항상 명확히 알립니다.
4. **도움 창구 상시 접근**: 위기 신호가 없어도 화면에 "도움 받을 곳 보기" 버튼을 항상 두어, 키워드 감지가 놓친 경우에도 사용자가 직접 안내를 열 수 있습니다.
5. **API 키 보호**: Claude 클라이언트는 `server-only`로 서버에서만 사용됩니다.

## 로드맵

- [x] 위기 키워드 감지 + 도움 창구 UI (수동 열기 포함)
- [x] 레이트 리밋 / 남용 방지 (현재: 메모리 기반 — 다중 인스턴스 배포 시 Redis 등으로 교체 필요)
- [ ] 사용자 인증 및 상담 기록 저장 (민감정보 암호화)
- [ ] 위기 감지 고도화 (키워드 → 분류 모델)
- [ ] 이용약관·개인정보처리방침, 서비스 이용 전 동의 화면
- [ ] 상담 품질 평가 및 프롬프트 개선 체계
- [ ] 테스트 자동화 (API 단위 테스트, E2E)
