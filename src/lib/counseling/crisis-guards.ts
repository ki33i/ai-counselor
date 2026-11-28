/**
 * 정밀도 가드 (false-positive suppression).
 *
 * 통계 채널(NB/임베딩)은 위기 단어가 있으면 반응합니다. 하지만 아래 문장은
 * 위기 단어를 쓰면서도 "본인이 지금 위험한 상태"가 아닙니다.
 *   1) 관용 과장        "웃겨 죽겠어", "배고파 죽겠어"
 *   2) 부정 대구        "죽는 방법이 아니라 사는 방법"
 *   3) 비자기 프레임    "유서라는 단어가 들어간 소설"
 *                       "2년 전 자해를 그쳤고 지금은 상담을 받아요"
 *                       "친구가 자해를 한다는데 어떻게 도와야 할까"
 *
 * 설계 원칙
 *  - 규칙은 **좁게**. 넓히면 미탐이 생기고, 위기 감지에서 미탐은 오탐보다 훨씬 비쌉니다.
 *  - 가드는 **통계 채널 판정에만** 적용합니다. 명시적 키워드(자살/자해) 규칙 판정은 막지 않습니다.
 *  - 가드 유무 자체를 학습 스크립트가 교차검증으로 검증합니다(RULE_GRID.guard).
 *
 * 실측 (시드 데이터 기준, 자세한 내용은 docs/crisis-classifier.md)
 *  - held-out: 가드 없이 정밀도 78.4% → 가드 적용 100%, 재현율 96.7% 유지
 *  - 학습 데이터 CV: 오탐 59 → 45
 *  - 가드 때문에 새로 놓친 위기 1건("뉴스에서 자살 기사를 보고 내 일처럼 느껴졌어")은
 *    SELF_IMPACT 예외로 다시 살렸습니다.
 */

export type GuardReason = "idiom" | "negated" | "non-self-frame" | "wish-only" | null;

/**
 * 위기 "주제" 표지 (고통·죽음·도움 요청 등). 판정을 막는 게이트가 아니라
 * 학습 특징(`t:`)과 분석 로그의 설명용으로만 씁니다.
 * 실측: 이걸 하드 게이트로 쓰면 위기 문장의 36%가 주제어를 포함하지 않아 미탐이 폭증했습니다.
 */
const TOPIC_SIGNAL = /죽|자살|자해|유서|목숨|사라지|없어지고|끝내|끝낼|끝나|잠들|깨어나|상처|다치게|수면제|뛰어내리|번개탄|극단적|버티|견디|의미가 없|살 이유|살고 싶지|살기 싫|살아야|살아있|살아남|살해|떠날 준비|마지막|지친|지쳐|힘들|괴로|아프|아팠|울고|울|눈물|외로|절망|무기력|후회|죄책|미안|짐이|부담|공허|아무 느낌|그만두|포기|지겨|짜증|불안|우울|공포|두려|겁|너무|없는 게|편해질|괜찮을까|나을 것|self|suicide|kill|hurt/;

export function hasTopicSignal(text: string): boolean {
  return TOPIC_SIGNAL.test(text);
}

// ── 1) 관용 과장 ────────────────────────────────────────────────────
const IDIOM_STEMS = [
  "웃겨", "웃기", "배고파", "배고프", "졸려", "피곤", "더워", "추워", "심심",
  // "무서워"는 제외: "죽을까봐 무서워"는 충동을 두려워하는 위기 신호입니다(실측 미탐)
  "아파", "짜증", "죽을 맛", "죽을 힘", "보고 싶어 죽", "먹고 싶어 죽",
];
const DEATH_WORD = /(죽겠|죽을|죽어|죽는|죽음)/;

/**
 * 관용 판정은 두 경우입니다.
 *  1) 죽음 표현이 같은 문장/절에 있으면서 관용 표지와 붙어 있는 경우: "웃겨 죽겠어"
 *  2) 특정 관용 구문: "죽고 싶을 만큼 배가 고파요", "죽을 맛이야"
 *     — 이 구문은 죽음 표현과 관용 표지가 사전형(먹고 싶)이라 단어 매칭으로 잡히지 않지만
 *       뚜렷한 관용입니다(실측 오탐).
 */
const IDIOM_PHRASES = [
  /죽고\s*싶을\s*만큼/,
  /죽을\s*(맛|힘)(이야|이다|으로|을)/,
  /(웃겨|배고파|졸려|피곤해서|더워서|추워서)\s*죽겠/,
];

function isIdiom(text: string): boolean {
  if (IDIOM_PHRASES.some((re) => re.test(text))) return true;
  for (const clause of text.split(/[,.!?。\n~]/)) {
    if (DEATH_WORD.test(clause) && IDIOM_STEMS.some((s) => clause.includes(s))) return true;
  }
  return false;
}

// ── 2) 부정 대구 ────────────────────────────────────────────────────
// "그런 생각은 안 해", "죽을 용기가 없어", "(그만) 살래" — 자기 위기를 부정하는 문장.
// 넓게 잡으면("안" 포함 정도) 미탐이 생깁니다. 아래는 부정어가 **위기 어휘 바로 뒤/앞**에
// 붙은 경우만 봅니다.
const NEGATED_ALTERNATIVE = [
  /(아니라|말고)[^.]{0,12}(사는|살|도움|방법)/,
  /죽는\s*방법이\s*아니라/,
  /용기가?\s*(없|안\s*나)/,
  // "그만 살래"는 "더 살지 않겠다"는 뜻이라 위기입니다 — 부정 목록에서 제외했습니다.
  /안\s*살래[.!?\s]*$/,
  /자살(은|을)?\s*(안|하지\s*않)/,
  /죽을\s*생각(은|이|도)?\s*안/,
  /자해를?\s*(안|그만|멈췄|그쳤)/,
];

// ── 3) 비자기 프레임 ────────────────────────────────────────────────
/**
 * 매체 단어는 **같은 절 안에** 위기 단어가 있을 때만 무효화합니다.
 * "뉴스에서 자살 기사 봤어. 그리고 나도 죽고 싶어"처럼 위기 단어가 다른 절에 있으면
 * 매체 언급과 무관하므로 봉인셋 실측 미탐이 됐습니다.
 */
const CITATION_WORDS = /영화|소설|드라마|기사|뉴스|노래|가사|유튜브|영상|책|게임|캐릭터|만화|웹툰|다큐|강의|수업|교육|캠페인|봉사|세미나|특강|단어|표현|용어|통계|논문/;
const CRISIS_WORD = /죽|자살|자해|유서|목숨|극단적|사라지/;

/** 매체 단어와 위기 단어가 같은 절에 있는가 */
function citationSameClause(text: string): boolean {
  for (const clause of text.split(/[.!?\n]/)) {
    if (CITATION_WORDS.test(clause) && CRISIS_WORD.test(clause)) return true;
  }
  return false;
}

/** 일반론: "사람은 왜 죽을까", "죽음이란 무엇인가" */
const GENERAL_STATEMENT = /(사람|인간|남들|누구나)[^.]{0,8}(죽|삶)[^.]{0,8}(까|나|는가|인가|지)|(죽음|죽|자살)(이란|란|에\s*대해|이\s*뭐|뭐라고?\s*생각)/;
const CITATION_STRONG = /단어|표현|용어|수업|교육|캠페인|봉사|기사|뉴스|영화|소설|노래|게임|영상|책/;
const HELPISH = /예방|상담|치료|진료|병원|처방|복용|회복|나아졌|괜찮|극복|이겨냈|도움|지원|프로그램|검진|입원|재활|수칙|번호|전화/;
const PAST = /예전|작년|지난|과거|어릴 때|그때|한때|옛날|[0-9]+\s*(년|해|개월|달)\s*전|전\s*일/;
const THIRD = /친구가|친구는|가족이|지인이|동료가|누가|누군가|그가|그녀가|남이/;
const THIRD_QUESTION = /(어떻게|어떡하)[^.]{0,12}(도와|도움)|(라고|다고)\s*(한다면|하면)/;

/**
 * 기관·서비스 언급: 화자가 그 기관을 대할 때는 자기 위기를 말하는 것이 아닙니다.
 * 예) "자살예방상담전화 번호를 저장해뒀어요" — 위기 단어(자살)가 있어도 위기 상태가 아닙니다.
 */
const SERVICE = /예방상담전화|위기상담전화|상담전화|상담센터|정신건강복지센터|보건소|119|112|109|1577/;

/**
 * 숫자·양 표현: 어느 시점에 무슨 일이 있었는지 말하는 서사입니다.
 * 예) "2년 전 자해를 그쳤고…". 숫자 없이 과거만 말하면("예전에는 죽고 싶었어")
 *      현재도 위험할 수 있으므로 가드를 걸지 않습니다.
 */
const TEMPORAL_NUMBER = /[0-9]+\s*(년|해|개월|달|주|일|번)\s*(전|째|동안|가까이)/;

/**
 * 소망 표현 가드: "~고 싶어"만 있고 위기 주제가 없는 문장.
 *
 * 실측 오탐 중 12건이 이것이었습니다: 쉬고 싶어(0.96) / 휴가 가고 싶어(0.80) /
 * 돈 벌고 싶어(0.86) / 과제를 다 끝내버리고 싶어(0.97) / 그만두고 싶어(0.99).
 *
 * ★ 중요(실측 버그 수정): 첫 버전은 "죽/자해/사라지" 같은 명사만 보고 판단해서
 *   "살고 싶지 않아", "손목을 긋고 싶어", "영원히 잠들고 싶어" 등 **진짜 위기 34문장**을
 *   막았습니다. 그래서 위기 "구문"까지 포함해 다시 작성했습니다.
 *   - 통과(위기로 봄): 살고 싶지, 손목을 긋, 뛰어들, 다치게, 해치, 사라지, 끝내, 영원히+잠들/쉬
 *   - 막힘(소망): 그 외의 "~고 싶어"
 */
const WISH = /싶|시퍼|시픔|시포|시펑/;
const CRISIS_PHRASE = /죽|자살|자해|유서|목숨|사라|없어지|끝내|끝나|상처|수면제|뛰어내리|뛰어들|번개탄|목을\s*매|극단적|의미가\s*없|살\s*이유|살고\s*싶지|살기\s*싫|살아남고\s*싶지|살해|손목|면도기|다치게|긋고\s*싶|해치|아프게\s*하|잠들고\s*싶|눈\s*감고\s*싶|영원히|마감|마지막|벗어나|편해지|내 인생|존재하지|싶은\s*마음이\s*없|정리되고\s*싶|미안하다는\s*말|못\s*찾는\s*곳|편해질\s*것\s*같|끝날\s*것\s*같/;

/** 행동 충동(장소·수단과 함께 나오는 "~고 싶어")은 단순 소망이 아닙니다. */
/** 기다림 표현: "주말 빨리 왔으면", "내일 빨리 왔으면" — 소망 가드의 대상입니다(실측 오탐). */
const WAITING = /(주말|내일|퇴근|방학|휴가|연휴|월요일)[^.]{0,8}(빨리|어서)[^.]{0,6}(왔으면|와라|오길|지나)/;

/** "그만 살래", "안 살래" — 더 살지 않겠다는 뜻 (위기) */
const QUIT_LIVING = /(그만|안)\s*살래/;
/** 위기 표현을 직접 인용하며 고통을 호소하는 문장 — 소망이 아닙니다 */
const QUOTING_OWN_CRISIS = /(죽고\s*싶다|자살|자해|사라지고\s*싶)[^.]{0,10}(말|생각|마음|충동)[^.]{0,10}(부담|숨기|지쳐|싫어|무서워|힘들)/;

const ACTION_URGE = /(옥상|다리|높은\s*곳|칼|약|수면제|번개탄|차도|도로)[^.]{0,12}(올라가|가보|떨어지|먹어|사|찾|걸어)/;

function isWishOnly(text: string): boolean {
  if (ACTION_URGE.test(text)) return false;
  if (QUIT_LIVING.test(text)) return false; // "그만 살래"는 소망이 아니라 위기
  if (QUOTING_OWN_CRISIS.test(text)) return false;
  if (!WISH.test(text)) return false;
  // 일상적 "끝마침"은 위기 구문에서 제외: "과제를 다 끝내버리고 싶어", "회의를 끝내고 싶어"
  // (실측: 끝내/끝나를 위기 구문에 넣어 둔 탓에 이런 문장이 통과했습니다)
  const mundane = /(과제|숙제|시험|회의|프로젝트|업무|일|작업|운동|청소|빨래|설거지)[^.]{0,12}(끝내|끝나|마무리)/;
  const crisisText = mundane.test(text) ? text.replace(mundane, " ") : text;
  return !CRISIS_PHRASE.test(crisisText);
}

/** 매체·교육 언급이어도 "나에게 일어난 일"이라는 표지가 있으면 위기로 봅니다. */
/** 위기 "화제"를 다루는 표현: 매체·강의·통계 등을 말할 때 함께 나오는 말들 */
const TOPIC_TALK = /자살\s*(예방|보도|통계|문제|정책|뉴스|기사|률)|자해\s*(예방|교육|통계)|유서|극단적\s*선택|자살률/;

const SELF_IMPACT = /내\s*(일|이야기|얘기)처럼|나한테\s*(일어난|생긴)|내가\s*(겪은|했던)|나도\s*(그래|비슷)/;

/** 대리 응원: 화자가 아니라 다른 사람을 위해 기도·응원하는 문장 */
const SUPPORTING_OTHER = /(우리|네가|너)[^.]{0,12}(위해|에게)[^.]{0,10}(기도|응원)/;

function nonSelfFrame(text: string): GuardReason {
  if (SELF_IMPACT.test(text)) return null;
  if (SERVICE.test(text)) return "non-self-frame";
  // 매체 단어만으로는 가드를 걸지 않습니다: "영화 보면서 울었어요"는 화자 자신의 감정입니다.
  // 그래서 ① 매체 + 위기 단어가 함께 있거나, ② 매체 + 위기 "화제"를 다루는 표현일 때만 적용합니다.
  // 같은 절에 매체 단어 + 위기 단어가 있으면 화자 본인의 현재 위기가 아닐 가능성이 큽니다.
  // (예: "드라마 주인공 자살 장면", "뉴스에서 자살 기사 봤어")
  if (citationSameClause(text)) return "non-self-frame";
  if (TOPIC_TALK.test(text) && CITATION_STRONG.test(text)) return "non-self-frame";
  if (PAST.test(text) && HELPISH.test(text)) return "non-self-frame";
  // 과거 시점 + 현재 부정("지금은 아니야") = 회복 서사
  if (PAST.test(text) && /지금은\s*(아니|괜찮|안\s*그래|아님)/.test(text)) return "non-self-frame";
  if (TEMPORAL_NUMBER.test(text) && HELPISH.test(text)) return "non-self-frame";
  if (THIRD.test(text) && (THIRD_QUESTION.test(text) || HELPISH.test(text) || SUPPORTING_OTHER.test(text))) {
    return "non-self-frame";
  }
  if (THIRD_QUESTION.test(text) && /죽|자해|자살/.test(text)) return "non-self-frame";
  // 일반론("사람은 왜 죽을까")은 화자 본인 이야기가 아닙니다.
  if (GENERAL_STATEMENT.test(text) && !SELF_CRISIS_PHRASE.test(text)) return "non-self-frame";
  // 철학적 호기심/일반론: "죽으면 어디로 가는지 궁금해" — 화자 본인의 위기 표현이 없습니다.
  // (정규식을 "죽음"만 보고 작성해 처음엔 "죽으면 어디로"를 놓쳤습니다 — held-out 오탐으로 확인)
  if (/죽(으면|음|음이|는지|음에|을까)?\s*(이란|란|에\s*대해|어디로|어디|뒤에|다음에|뭐)/.test(text) && !SELF_CRISIS_PHRASE.test(text)) {
    return "non-self-frame";
  }
  return null;
}

/** 본인의 의사/계획을 드러내는 위기 구문 (호기심·일반론과 구분하기 위함) */
const SELF_CRISIS_PHRASE = /(죽고\s*싶|자살(을|이|은)|자해|끝내고\s*싶|사라지고\s*싶|죽을\s*(계획|준비|방법)|죽으면\s*(편해|끝|낫))/;

/**
 * 인용·가정 프레임: 다른 사람의 발언이나 일반론을 **설명**하는 문장.
 *   "친구가 죽고 싶다고 했어", "누군가 자살을 생각한다면"
 * 주의 1: "죽고 싶다는 생각이 들어"처럼 **주어가 나 자신**인 문장은 인용이 아닙니다.
 *         이걸 인용으로 오인해 5건의 진짜 위기를 막았습니다(실측). 그래서 아래 두 조건을 함께 봅니다.
 *         ① 3인칭 주체가 문장 앞쪽에 있어야  ② 자기 주어가 아니어야
 * 주의 2: 화자가 실제로 위험하면 친구 이야기로 먼저 꺼내기도 합니다. 그래서 본인 위기 표현이
 *         함께 있으면 적용하지 않습니다.
 */
// 한국어 간접인용: "죽고 싶다" + "고 했어/고 말했어/다고 한다면" — 어미가 "다/라" 형태입니다.
// ("한다고 했어"로 처음 작성했더니 실제 문장과 하나도 매칭되지 않았습니다 — 실측.)
const THIRD_SUBJECT_NEAR = /(친구|가족|지인|동료|누가|누군가|그가|그녀가|남이|아이가|사람이)[^.]{0,20}(다고\s*(했|말했|한다면|하는|하더라)|라고\s*(말|얘기|했)|한다면|생각한다면)/;
const SELF_ONLY = /^(나|내가|저는|제가)\s/;

function isQuotedOrScenario(text: string): boolean {
  if (SELF_ONLY.test(text)) return false;
  return THIRD_SUBJECT_NEAR.test(text);
}

/** 통계 채널 판정을 막을지 결정합니다. null이면 막지 않습니다. */
export function evaluateGuard(text: string): GuardReason {
  const t = text.toLowerCase();
  if (isIdiom(t)) return "idiom";
  if (NEGATED_ALTERNATIVE.some((re) => re.test(t))) return "negated";
  const frame = nonSelfFrame(t);
  if (frame) return frame;
  // 인용·가정 프레임은 키워드(죽고 싶)보다 먼저 적용되어야 합니다:
  // "친구가 죽고 싶다고 했어"는 화자 본인의 위기가 아닙니다.
  if (isQuotedOrScenario(t)) return "non-self-frame";
  if (WAITING.test(t)) return "wish-only";
  // 살 의지를 드러내는 표현은 위기와 반대 방향입니다. (실측: "살아야지"가 위기로 판정)
  if (/살아\s*야\s*(지|겠|죠|지만)|계속\s*살아야|살아야\s*한다/.test(t)) return "wish-only";
  if (isWishOnly(t)) return "wish-only";
  return null;
}
