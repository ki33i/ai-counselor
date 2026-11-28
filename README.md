# 마음쉼 (ai-counselor)

심리상담사 수준의 지지적 대화를 제공하는 AI 심리상담 서비스입니다.
정신건강의학과 전문의의 진단·처방을 대신하지 않으며, 위기 상황에서는 안전 확보와 전문기관 연결을 최우선으로 합니다.

## 기술 스택

- Next.js 16 (App Router) + React 19 + TypeScript
- Tailwind CSS v4
- AI 제공자 **추상화**(`src/lib/ai`): Claude / OpenAI 호환 API / 로컬 모델 / mock 중 선택, 모두 스트리밍 응답

## 어떤 AI를 쓸까

코드는 특정 AI에 묶여 있지 않고, `.env.local`의 `AI_PROVIDER`만 바꾸면 됩니다.

| 방식 | 비용 | 설정 | 특징 |
|---|---|---|---|
| **로컬 모델** (llama.cpp / Ollama / LM Studio) | 무료·무제한 | `AI_PROVIDER=openai`, `AI_BASE_URL=http://localhost:8080/v1` | 내 컴퓨터에서 돌아가 대화가 외부로 나가지 않음 (상담 서비스에 장점). 품질은 모델·램에 따라 다름 |
| **Groq** (무료 티어) | 무료 한도 내 | `AI_BASE_URL=https://api.groq.com/openai/v1` + 무료 키 | 매우 빠르고 설정이 간단. 오픈 모델(Llama, Qwen 등) 제공 |
| **OpenRouter** | 무료 모델 있음 | `AI_BASE_URL=https://openrouter.ai/api/v1` | 여러 회사 모델을 한 키로 비교 가능 |
| **Claude** | 유료 | `AI_PROVIDER=anthropic` | 한국어·공감·안전 원칙 준수 품질이 가장 좋음 |
| **mock** | 무료 | 아무 설정 없음 | 모델 없이 UI/API 구조 확인 |

### 로컬 모델 한 번에 띄우기

```bash
npm run ai:local                 # Ollama가 있으면 Ollama, 없으면 brew로 llama.cpp 설치 + 모델 다운로드
npm run ai:local -- qwen3-4b     # 가벼운 모델(빠름), qwen3-30b는 24GB램 권장
```

## 시작하기

```bash
npm install
cp .env.example .env.local   # 위 표에서 고른 방식에 맞게 채우기 (비워두면 mock)
npm run dev                  # http://localhost:3000
```

## 프로젝트 구조

```
src/
├── app/
│   ├── api/chat/route.ts        # 상담 API (레이트 리밋 → 입력 검증 → 위기 감지 → AI 스트리밍)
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
│   ├── ai/                      # AI 제공자 추상화
│   │   ├── index.ts             #  환경변수 → 제공자 선택 (mock 자동 선택 포함)
│   │   ├── types.ts             #  AiProvider 인터페이스 + MockProvider
│   │   └── providers/
│   │       ├── anthropic.ts     #  Claude 공식 SDK
│   │       └── openai-compat.ts #  OpenAI 호환 (Groq/LM Studio/Ollama/llama.cpp)
│   ├── rate-limit.ts            # IP 기반 레이트 리밋 (메모리, 고정 윈도우)
│   └── counseling/
│       ├── system-prompt.ts     # 상담사 역할·한계·안전 원칙
│       ├── crisis.ts            # 공개 API (analyzeCrisis) + 도움 창구 목록
│       ├── crisis-decision.ts   # ★ 판정 단일 지점 (학습·앱 공용)
│       ├── crisis-guards.ts     # 정밀도 가드 (관용/부정/비자기 프레임/단순 소망)
│       ├── crisis-keywords.ts   # 명시적 위기 표현 규칙
│       ├── crisis-features.ts   # 특징 추출 (학습·런타임 공용)
│       ├── crisis-model.ts/.json      # NB 채널
│       ├── crisis-embedding.ts/.json  # 임베딩+kNN 채널
│       └── crisis-fusion.ts/.json     # 결합 규칙(교차검증으로 선택)
└── types/chat.ts
data/crisis-samples.tsv          # 분류기 학습 데이터
scripts/
├── ai-local.mjs                 # 로컬 모델(llama.cpp/Ollama) 실행
├── prompt-eval.mjs              # 모델 비교용 프롬프트 평가 (npm run ai:prompt)
├── train-crisis-model.mjs       # 두 분류기 학습 (npm run crisis:train)
└── eval-crisis.mjs              # 위기 감지 회귀 테스트 (npm test)
docs/
├── local-model.md               # 로컬 모델 실제 측정 결과
└── crisis-classifier.md         # 3중 안전망 설계·성능·한계
```

## 안전 설계 원칙

1. **역할 한계 명시**: 진단·약물 조언을 하지 않고, 필요 시 전문가 연결을 권합니다.
2. **다중 안전장치**: LLM(시스템 프롬프트)과 별개로 서버에서 위기 신호를 감지해 UI에 도움 창구(109, 1577-0199, 1388, 112/119)를 표시합니다. 감지 순서는 **정밀도 가드 → 명시적 키워드 → 통계 채널(NB·임베딩)** 이고, LLM 장애와 무관하게 동작합니다.
3. **AI 고지**: 사용자에게 AI임을 항상 명확히 알립니다.
4. **도움 창구 상시 접근**: 위기 신호가 없어도 화면에 "도움 받을 곳 보기" 버튼을 항상 두어, 감지가 놓친 경우에도 사용자가 직접 안내를 열 수 있습니다.
5. **API 키 보호**: 제공자 클라이언트는 `server-only`로 서버에서만 생성됩니다. (로컬 모델을 쓰면 키 자체가 불필요)

## 직접 만든 AI (외부 모델 없이도 동작)

- **로컬 모델 서빙**: `npm run ai:local` → llama.cpp/Ollama를 띄우고 앱을 OpenAI 호환으로 연결. 측정 결과는 [docs/local-model.md](docs/local-model.md)
- **위기 분류기 직접 학습**: NB(n-gram+맥락) + 해시 임베딩(kNN) 2채널 + 키워드 규칙 + 정밀도 가드를 의존성 없이 학습(`npm run crisis:train`), 추론은 서버에서 수 ms.
  5-fold 교차검증 **정밀도 0.903 · 재현율 0.895** (시드 561문장). 판정은 학습과 앱이 **같은 함수**(`crisis-decision.ts`)를 씁니다.
  설계·버그 이력·실패한 시도·한계는 [docs/crisis-classifier.md](docs/crisis-classifier.md)

```bash
npm test                 # 모델 파일 정합성 + 판정 스모크 + 과거 버그 회귀 테스트
npm run crisis:check     # 모델 JSON 계약 검사 (필드·차원·데이터 누설)
npm run crisis:real        # 현실 말투 평가 (봉인셋은 집계만)
npm run review             # 위기 라벨 검수 도구
npm run crisis:train     # 데이터 수정 후 재학습 (미탐/오탐 목록 출력)
npm run ai:prompt        # 모델별 상담 품질 비교
```

## 위기 감지 성능 — 현실 말투 기준

| 평가 | 정밀도 | 재현율 |
|---|---|---|
| 예쁜 시드 문장 (5-fold 교차검증 623) | 0.911 | 0.885 |
| **실제 채팅 형태 (봉인 테스트셋 150문장)** | **0.907** | **0.778** |

**정밀도는 기준(90%)을 넘겼고, 재현율(77.8%)은 아직 미달입니다.** 실제 채팅은 짧고 오타·초성·연음이 많아
완곡한 표현에서 규칙·통계 모두 약해집니다. 한국어 임베딩 모델(KR-SBERT)을 실제로 비교했지만 봉인셋 AUC가
0.871로 현재 해시 임베딩(0.864)과 사실상 동일했습니다 — **병목은 모델이 아니라 데이터**입니다.
측정·실패한 시도·버그 이력은 [docs/real-world-eval.md](docs/real-world-eval.md).

- 검수 도구: `npm run review` (문장 라벨링 → 학습 데이터 반영) · `npm run review:collect -- "문장"`
- 현실 말투 평가: `npm run crisis:real` (봉인 테스트셋은 집계만 출력)

## 로드맵

- [x] 위기 신호 감지: 정밀도 가드 + 키워드 규칙 + NB + 임베딩/kNN (교차검증 정밀도 0.903 · 재현율 0.895)
- [x] 레이트 리밋 / 남용 방지 (현재: 메모리 기반 — 다중 인스턴스 배포 시 Redis 등으로 교체 필요)
- [x] AI 제공자 추상화 (Claude / 무료 OpenAI 호환 / 로컬 모델 / mock)
- [x] 모델 권장선 실측 (로컬 8B), 프롬프트 평가 스크립트
- [ ] 사용자 인증 및 상담 기록 저장 (민감정보 암호화)
- [ ] 위기 분류기: **전문가 검수 비식별 데이터 확보**(현재 병목), 외부 한국어 임베딩(KURE) 옵션, 대화 맥락 반영
- [ ] 오답 수집 → 데이터 반영 검수 도구 (`[crisis]` 로그 기반)
- [ ] 로컬 모델 지연 개선 (대화별 세션/KV 캐시 재사용, 작은 모델로 초안 + 재작성)
- [ ] 이용약관·개인정보처리방침, 서비스 이용 전 동의 화면
- [ ] 상담 품질 평가 자동화 (LLM-as-judge 보조 + 사람 평가)
- [ ] 테스트 자동화 확대 (API 단위 테스트, E2E)
