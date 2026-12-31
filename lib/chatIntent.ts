/**
 * 챗봇 메시지 의도: 지출 입력 vs 통계/조회 vs 채팅 삭제 vs 상담·일반 대화
 */

export type ChatIntent =
  | "expense"
  | "stats"
  | "chat_cleanup"
  | "recurring_stats"
  | "talk";

/** 상담·의견·추천을 구하는 말 (금액 집계만으로는 답할 수 없는 질문) */
export function looksLikeTalk(text: string) {
  return /줄이|줄일|줄여|아끼|아낄|아껴|절약|절감|조언|추천|방법|꿀팁|왜|이유|어때|어떨까|어떤\s*편|괜찮|비싼\s*편|비싸|비교|평가|예측|상담|고민|도와\s*줘|도와줘|늘었|줄었|분석/.test(
    text,
  );
}

/** 금액이 있어도 지출 입력이 아니라 질문일 수 있는 말 */
function looksLikeAmountQuestion(text: string) {
  const t = text.trim();
  return (
    looksLikeTalk(t) ||
    /[?？]$/.test(t) ||
    /(까요?|나요|인가요?|을까|알려\s*줘|보여\s*줘)[.!~]*$/.test(t)
  );
}

/** 답하는 데 저장된 지출 기록이 필요해 보이는 말 */
export function looksLikeLedgerTopic(text: string) {
  return /지출|소비|돈(?!까스|가스)|썼|쓴|쓰는|씀씀이|예산|절약|아끼|아껴|줄이|줄일|줄여|내역|가계부|수입|월급|저축|기록|샀|산\s*거|통계|식비|식대|생활비/.test(
    text,
  );
}

/** 고정(정기) 지출 조회 — 「고정」「정기」 모두 인식 */
export function looksLikeRecurringStats(text: string) {
  const t = text.trim();
  if (!t || hasExpenseAmount(t)) return false;
  return /정기\s*지출|정기지출|고정\s*지출|고정지출/.test(t);
}

/** 금액이 포함되어 있으면 지출 입력으로 봅니다. */
export function hasExpenseAmount(text: string) {
  const t = text.trim();
  if (!t) return false;

  // 12,000원 / 12000원 / 1.5만원 / 2만 원 / 10만
  if (
    /\d{1,3}(?:,\d{3})+\s*원/.test(t) ||
    /\d+\s*원/.test(t) ||
    /\d+(?:\.\d+)?\s*만\s*원?/.test(t) ||
    /\d+\s*천\s*원?/.test(t)
  ) {
    return true;
  }

  return false;
}

/** 통계·조회 질문 신호 */
export function looksLikeStatsQuestion(text: string) {
  const t = text.trim();
  if (!t) return false;

  // 물음표만으로도 질문이지만, 지출 확인("저장할까요?")과 겹치지 않게 키워드 위주
  const questionCue =
    /(얼마|얼마나|뭐|무엇|어떻게|어디|언제|몇|어느|총\s*지출|합계|가장\s*많이|제일\s*많이|많이\s*쓴|지난주|이번\s*달|저번\s*달|지난\s*달|어제|오늘\s*뭐|뭐\s*샀|뭐\s*샀더라|알려\s*줘|알려줘|보여\s*줘|보여줘|분석|통계|비교|평균|순위)/.test(
      t,
    );

  const endsWithQuestion = /[?？]$/.test(t) || /까요\s*[?？]?$/.test(t);

  return questionCue || (endsWithQuestion && !hasExpenseAmount(t));
}

/**
 * 채팅(대화)만 지우겠다는 요청.
 * 지출·내역 삭제는 제외합니다.
 */
export function looksLikeChatCleanupRequest(text: string) {
  const t = text.trim().replace(/\s+/g, " ");
  if (!t || hasExpenseAmount(t)) return false;

  // "지출 내역 삭제" 등은 채팅 삭제가 아님
  if (
    /(지출|내역).*(삭제|지워|제거|없애)/.test(t) &&
    !/(채팅|대화|메시지|말풍선)/.test(t)
  ) {
    return false;
  }

  return (
    /(채팅|대화|메시지|말풍선).{0,12}(내용|기록|히스토리)? .{0,6}(삭제|지워|비워|클리어|없애|정리)/.test(
      t,
    ) ||
    /(채팅|대화|메시지|말풍선).{0,8}(삭제|지워|비워|클리어|없애|정리)/.test(t) ||
    /(삭제|지워|비워|클리어|없애).{0,8}(채팅|대화|메시지|말풍선)/.test(t) ||
    /^(채팅|대화)\s*(전체\s*)?(삭제|지워|클리어)/.test(t)
  );
}

/** 「전부」로 전체 채팅 삭제 */
export function isChatCleanupAllChoice(text: string) {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return false;
  if (
    /^(전부|전체|다|모두|올|all|전체삭제|전부삭제|다지워|다삭제|전부지워|전체지워|다잊어)$/i.test(
      t,
    )
  ) {
    return true;
  }
  return /^(전부|전체|모두|다).{0,6}(삭제|지워|클리어)/.test(t);
}

/** 「선택」으로 부분 삭제 모드 */
export function isChatCleanupSelectChoice(text: string) {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return false;
  if (/^(선택|골라|일부|부분|select)$/i.test(t)) return true;
  return /^(선택|일부|골라|부분).{0,6}(삭제|지워)/.test(t);
}

/**
 * 금액이 있으면 지출(단, 질문·상담이면 대화), 채팅 삭제·통계 단서가 있으면 해당 의도.
 */
export function detectChatIntent(text: string): ChatIntent {
  if (hasExpenseAmount(text)) {
    return looksLikeAmountQuestion(text) ? "talk" : "expense";
  }
  if (looksLikeChatCleanupRequest(text)) return "chat_cleanup";
  if (looksLikeTalk(text)) return "talk";
  if (looksLikeRecurringStats(text)) return "recurring_stats";
  if (looksLikeStatsQuestion(text)) return "stats";
  return "expense";
}

/** 「저장할까요?」에 대한 답 중 승인이 아닌 것 */
export type SaveReply =
  /** 저장하지 않음 */
  | "cancel"
  /** 분류를 바꾸고 싶음 (새 분류는 아직 말하지 않음) */
  | "change_category"
  /** 바꿀 분류까지 함께 말함. 예: "분류를 식대 점심으로 바꿔줘" */
  | "change_category_to"
  /** "아니"뿐이라 취소인지 분류 변경인지 알 수 없음 */
  | "reject";

const REPLY_PREFIX =
  "(?:아니야|아니요|아니오|아니|아뇨|네|예|응|어|음|그냥|그럼|일단|이건|이거|그건|그거|잠깐만?)*";
const REPLY_NO = "(?:하지마|하지말|안해|안할|안하|말아|말자)";
const REPLY_END =
  "(?:세요|주세요|줘요?|주라|해요?|해줘요?|해주세요|할게요?|할래요?|래요?|게요?|거야|거예요|아요?|아줘요?|아주세요|자|라|고싶어요?|요)*";

const CANCEL_PATTERN = new RegExp(
  `^${REPLY_PREFIX}(?:(?:지금|아직)?(?:저장|기록|입력|등록|추가)(?:은|을|는)?${REPLY_NO}|${REPLY_NO}|(?:저장|기록|입력|등록)?취소|됐어|됐다|됐고|됐습니다|필요없어|필요없|관둬|관둘|그만둬|그만둘|그만|없던일로|없던걸로)${REPLY_END}$`,
);
/** 앞에 다른 말이 있어도 끝이 분명한 취소. 예: "커피는 저장하지마" */
const CANCEL_ENDING =
  /(취소해?(줘|주세요|요)?|(저장|기록)(은|을)?(하지마|하지말아)(세요|요|줘|주세요)?|(저장|기록)(은|을)?안(해|할래|할게)요?)$/;
const CATEGORY_WORD = /분류|카테고리/;
const CHANGE_WORD = /바꿔|바꿀|바꾸|변경|수정|고쳐|고칠|틀렸|틀려|틀린|잘못|다르게|다른/;

/** 지출 저장 확인 중의 답을 읽습니다. 해당하지 않으면 null */
export function readSaveReply(text: string): SaveReply | null {
  const t = text.trim().toLowerCase().replace(/[\s.,!~?？…ㅠㅜㅋㅎ]+/g, "");
  if (!t || t.length > 40 || hasExpenseAmount(text)) return null;

  if (CANCEL_PATTERN.test(t) || CANCEL_ENDING.test(t)) return "cancel";

  const namesCategory = CATEGORY_WORD.test(t);
  if (namesCategory ? CHANGE_WORD.test(t) || /^(분류|카테고리)/.test(t) : false) {
    const rest = t
      .replace(/저장(하지)?말고|취소말고/g, "")
      .replace(new RegExp(`^${REPLY_PREFIX}`), "")
      .replace(/분류|카테고리/g, "")
      .replace(
        /(바꿔|바꿀|바꾸|변경|수정|고쳐|고칠|틀렸|틀려|틀린|잘못|다르게|다른|다시)[가-힣]*$/,
        "",
      )
      .replace(/^(를|을|가|이|만|는|은|요|로|좀|다시)+$/, "");
    return rest ? "change_category_to" : "change_category";
  }
  if (
    new RegExp(
      `^${REPLY_PREFIX}(?:바꿔|바꿀|바꾸|변경|틀렸|틀려|다르게|다른거|다른걸로)(?:줘|줘요|주세요|래|래요|게|게요|고싶어|해줘|할래|어|어요|요|로)*$`,
    ).test(t)
  ) {
    return "change_category";
  }

  if (/^(아니|아니야|아니요|아니오|아뇨|ㄴㄴ|ㄴ|no|n|nope|싫어|싫어요|노)+$/.test(t)) {
    return "reject";
  }
  return null;
}
