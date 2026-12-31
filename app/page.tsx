"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { AppLockScreen } from "@/components/AppLockScreen";
import { AppMenu } from "@/components/AppMenu";
import { BankBalanceSheet } from "@/components/BankBalanceSheet";
import { BudgetEditor } from "@/components/BudgetEditor";
import { BudgetList } from "@/components/BudgetList";
import { BudgetStatus } from "@/components/BudgetStatus";
import {
  loadBudgetAlertPercent,
  saveBudgetAlertPercent,
} from "@/lib/budgetAlert";
import {
  clearMonthlyBudget,
  loadMonthlyBudgets,
  saveMonthlyBudget,
  type MonthlyBudget,
} from "@/lib/budgetStore";
import {
  estimateBalance,
  loadLatestBalanceSnapshot,
  type BalanceSnapshot,
} from "@/lib/balanceStore";
import {
  hasAppLockPin,
  isAppLockUnlocked,
  lockAppIfNotRemembered,
  lockAppNow,
} from "@/lib/appLock";
import { MonthIncomeExpenseSheet } from "@/components/MonthIncomeExpenseSheet";
import { useAuth } from "@/components/AuthProvider";
import { getChatRequestHeaders } from "@/lib/chatAuth";
import { CategoryEditor } from "@/components/CategoryEditor";
import { ChatCleanupMenu } from "@/components/ChatCleanupMenu";
import { ChatNoticeBanner } from "@/components/ChatNoticeBanner";
import { InstallHelp } from "@/components/InstallHelp";
import { ManualExpenseForm } from "@/components/ManualExpenseForm";
import { PurchaseHistorySheet } from "@/components/PurchaseHistorySheet";
import {
  FIXED_INCOME_CATEGORY,
  RecurringExpenseSheet,
} from "@/components/RecurringExpenseSheet";
import { SaveExpenseToDateDialog } from "@/components/SaveExpenseToDateDialog";
import { CalendarMonthView } from "@/components/CalendarMonthView";
import { CategoryPieChart } from "@/components/CategoryPieChart";
import { LoginForm } from "@/components/LoginForm";
import { MonthlyBarChart } from "@/components/MonthlyBarChart";
import { VoiceMicButton } from "@/components/VoiceMicButton";
import {
  DEFAULT_CATEGORY_TREE,
  type Category,
  type CategoryTree,
} from "@/lib/categories";
import {
  ensureFixedIncomeCategoryExists,
  loadCategoryTree,
  type CategoryItemRow,
} from "@/lib/categoryStore";
import {
  clearChatDraft,
  filterMessagesWithinRetention,
  loadChatDraft,
  saveChatDraft,
} from "@/lib/chatDraftStore";
import {
  detectChatIntent,
  hasExpenseAmount,
  isChatCleanupAllChoice,
  isChatCleanupSelectChoice,
  looksLikeLedgerTopic,
  readSaveReply,
} from "@/lib/chatIntent";
import { normalizeExpenseDescription } from "@/lib/expenseDescription";
import { buildLedgerContext } from "@/lib/ledgerContext";
import {
  formatRecurringDisplayDescription,
  isRecurringExpenseDescription,
  koreaRecurringReflectDate,
  koreaToday,
  stripRecurringMarker,
} from "@/lib/date";
import {
  AutofillDecoys,
  NoAutofillInput,
  NoAutofillTextarea,
} from "@/components/NoAutofillField";
import {
  collectRecurringReminders,
  ensureNotificationPermission,
  markRecurringReminderShown,
  showRecurringNotification,
  wasRecurringReminderShown,
} from "@/lib/recurringReminders";
import {
  applyDueRecurringExpenses,
  deleteRecurringExpense,
  findSimilarRecurringExpense,
  loadRecurringExpenses,
  saveCalendarLinkedExpense,
  saveRecurringExpense,
  saveRecurringThisAndFuture,
  saveRecurringThisMonthOnly,
  parseRecurringUntilDay,
  sumRecurringExpenseTemplates,
  sumRecurringScheduledInDateRange,
  summarizeTaggedRecurringExpenses,
  type RecurringExpense,
  type SimilarRecurringExpense,
} from "@/lib/recurringStore";
import {
  averageMonthlyByCategory,
  averageMonthlyExpense,
  formatMonthLabel,
  formatStatsBreakdownReply,
  isIncomeCategory,
  listMonths,
  monthKeyFromDate,
  sumIncomeAll,
  sumIncomeForMonth,
  summarizeByCategory,
  summarizeByMonth,
  summarizeBySubcategory,
  summarizeIncomeByMonth,
} from "@/lib/reports";
import {
  formatStatsConfirmQuestion,
  pickStatsCandidate,
  planStatsAnswer,
  resolveStatsCategory,
  type StatsCandidate,
} from "@/lib/statsMatch";
import type { StatsPeriod } from "@/lib/statsPeriod";
import {
  markWelcomeShownThisSession,
  wasWelcomeShownThisSession,
} from "@/lib/uiPrefs";
import { supabase } from "@/lib/supabase";

type AppTab =
  | "chat"
  | "input"
  | "monthly"
  | "category"
  | "average"
  | "calendar";

/** expenses 테이블 한 행 */
type Expense = {
  id: number;
  created_at: string;
  date: string;
  amount: number;
  description: string;
  category: string | null;
  subcategory: string | null;
};

type ChatRole = "user" | "assistant";

type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  /** 저장된 지출과 연결되면 대화 수정 시 함께 갱신 */
  expenseId?: number | null;
};

type EditForm = {
  date: string;
  amount: string;
  description: string;
  category: Category;
  subcategory: string;
};

type PendingExpense = {
  date: string;
  amount: number;
  description: string;
  category: string;
  subcategory: string;
  /** 지출을 말한 사용자 메시지 id */
  sourceMessageId?: string | null;
  /** 비슷한 고정 지출이 있다고 이미 안내함. "네"라고 하면 그대로 저장 */
  allowSimilar?: boolean;
};

type PendingPhase =
  | "confirm"
  | "await_category"
  /** "아니"라고만 답해 취소인지 분류 변경인지 묻는 중 */
  | "await_reject_reason"
  | "await_chat_cleanup"
  | "await_stats_confirm";

/** 금액 천단위 콤마 */
function formatAmount(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

function formatSavedReply(expense: PendingExpense) {
  const [, m, d] = expense.date.split("-");
  const monthDay =
    m && d ? `${Number(m)}월 ${Number(d)}일` : expense.date;
  // 예: 11월 29일 담배 10,000원을 "담배_담배"로 저장했어요.
  const desc = formatRecurringDisplayDescription(expense.description);
  return `${monthDay} ${desc} ${formatAmount(expense.amount)}원을 "${expense.category}_${expense.subcategory}"로 저장했어요.`;
}

function formatAskConfirmReply(expense: PendingExpense) {
  const [, m, d] = expense.date.split("-");
  const monthDay =
    m && d ? `${Number(m)}월 ${Number(d)}일` : expense.date;
  // 예: 11월 20일 담배 10,000원을 "담배_담배"로 저장할까요?
  const desc = formatRecurringDisplayDescription(expense.description);
  return `${monthDay} ${desc} ${formatAmount(expense.amount)}원을 "${expense.category}_${expense.subcategory}"로 저장할까요?`;
}

/** 비슷한 고정 지출이 이미 있을 때 저장 전에 묻는 말 */
function formatAskSimilarReply(similar: SimilarRecurringExpense) {
  const [, m, d] = similar.date.split("-");
  const desc = formatRecurringDisplayDescription(similar.description);
  return `비슷한 지출이 이미 있어요: ${Number(m)}월 ${Number(d)}일 ${desc} ${formatAmount(similar.amount)}원\n그래도 저장할까요?`;
}

/** 승인 의도 (네/응/저장, "응 저장" 등) */
function isAffirmative(text: string) {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  if (!t || t.length > 20) return false;
  if (
    /^(네|녜|예|응|어|ㅇㅇ|ㅇㅋ|ok|okay|yes|y|좋아|좋아요|그래|그래요|맞아|맞아요|저장|저장해|저장해주세요|저장해줘|저장할게|저장할게요|그렇게|그렇게해|그렇게해주세요|그렇게해줘|진행|진행해|진행해줘)$/i.test(
      t,
    )
  ) {
    return true;
  }
  // 예: 응저장, 네저장해줘, 어그래저장
  return /^(네|녜|예|응|어|ㅇㅇ|그래|맞아|좋아|ok|yes)?(그럼|그래도)?(저장|저장해|저장해줘|저장해주세요|저장할게|저장할게요|그래|그렇게해|진행|진행해줘?)$/i.test(
    t,
  );
}

/** 음성으로 「전송」이라고 말한 경우 */
function isSendCommand(text: string) {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  return /^(전송|전송해|전송해줘|전송해주세요|보내|보내줘|보내주세요)$/i.test(t);
}

/** 거절 의도 */
function isNegative(text: string) {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  return /^(아니|아니요|아뇨|ㄴㄴ|no|n|싫어|싫어요|다른거|다르게|틀려|틀렸어|아니야|취소)$/i.test(
    t,
  );
}

/** "가족-가족식대" / "가족 가족식대" 형태를 트리에서 찾기 */
function parseCategoryFromText(
  text: string,
  tree: CategoryTree,
): { category: string; subcategory: string } | null {
  const raw = text.trim().replace(/\s+/g, " ");
  if (!raw) return null;

  const byDash = raw.split(/[-–—~/]/).map((s) => s.trim()).filter(Boolean);
  if (byDash.length >= 2) {
    const pair = normalizeLoosePair(byDash[0], byDash.slice(1).join(" "), tree);
    if (pair) return pair;
  }

  const parts = raw.split(" ").filter(Boolean);
  if (parts.length >= 2) {
    const pair = normalizeLoosePair(parts[0], parts.slice(1).join(" "), tree);
    if (pair) return pair;
  }

  // 대분류만 말한 경우 → 첫 소분류
  for (const category of Object.keys(tree)) {
    if (category === raw || category.replace(/\s+/g, "") === raw.replace(/\s+/g, "")) {
      const subs = tree[category] ?? [];
      if (subs[0]) return { category, subcategory: subs[0] };
    }
  }

  return null;
}

function normalizeLoosePair(
  categoryRaw: string,
  subcategoryRaw: string,
  tree: CategoryTree,
): { category: string; subcategory: string } | null {
  const catKey = Object.keys(tree).find(
    (c) => c === categoryRaw || c.replace(/\s+/g, "") === categoryRaw.replace(/\s+/g, ""),
  );
  if (!catKey) return null;
  const subs = tree[catKey] ?? [];
  const sub =
    subs.find(
      (s) =>
        s === subcategoryRaw ||
        s.replace(/\s+/g, "") === subcategoryRaw.replace(/\s+/g, ""),
    ) ?? null;
  if (!sub) return null;
  return { category: catKey, subcategory: sub };
}

function createMessageId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function formatCategoryLabel(item: {
  category: string | null;
  subcategory: string | null;
}) {
  if (item.category && item.subcategory) {
    return `${item.category} · ${item.subcategory}`;
  }
  if (item.category) return item.category;
  return null;
}

function defaultEditForm(item: Expense, tree: CategoryTree): EditForm {
  const keys = Object.keys(tree);
  const fallback = keys.includes("기타") ? "기타" : keys[0] ?? "기타";
  const category =
    item.category && item.category in tree ? item.category : fallback;
  const subs = tree[category] ?? ["기타"];
  const subcategory =
    item.subcategory && subs.includes(item.subcategory)
      ? item.subcategory
      : subs[0];

  return {
    date: item.date,
    amount: String(item.amount),
    description: item.description,
    category,
    subcategory,
  };
}

const fieldClassName =
  "w-full rounded-xl bg-[#f5f5f7] px-3 py-2.5 text-[14px] text-[#1d1d1f] outline-none focus:bg-[#ebebed]";

const WELCOME_MESSAGE: ChatMessage = {
  id: "welcome",
  role: "assistant",
  content:
    "안녕하세요. 지출 기록도, 편한 대화도 좋아요!\n예: “오늘 점심 12,000원”, “이번 달 어디서 줄일까?”\n지출은 저장하기 전에 꼭 확인할게요.",
};

function isTransientNetworkError(error: unknown) {
  if (!(error instanceof Error)) return false;
  const msg = error.message.toLowerCase();
  return (
    error.name === "AbortError" ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed") ||
    msg.includes("aborted")
  );
}

function formatChatSendError(error: unknown) {
  if (isTransientNetworkError(error)) {
    return "네트워크가 잠시 끊겼어요. 같은 내용을 다시 보내 주세요.";
  }
  if (error instanceof Error && error.message.trim()) {
    // 영어 Failed to fetch 등은 위에서 걸러짐. 서버 한글 메시지는 그대로.
    if (/^[A-Za-z0-9 _\-.:'"[\]]+$/.test(error.message)) {
      return "전송에 실패했습니다. 잠시 후 다시 시도해 주세요.";
    }
    return error.message;
  }
  return "전송에 실패했습니다. 잠시 후 다시 시도해 주세요.";
}

function normalizeChatText(text: string) {
  return text.trim().replace(/\s+/g, "");
}

function scrubDraftMessages(messages: ChatMessage[]) {
  const cleaned = messages.filter((m) => {
    if (m.content === "Failed to fetch") return false;
    if (m.content.includes("다시 보내는 중이에요")) return false;
    if (m.content.includes("네트워크가 잠시 끊겼어요")) return false;
    return true;
  });

  // 연속된 같은 사용자 말은 하나만 남김
  const deduped: ChatMessage[] = [];
  for (const m of cleaned) {
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      prev.role === "user" &&
      m.role === "user" &&
      normalizeChatText(prev.content) === normalizeChatText(m.content)
    ) {
      continue;
    }
    deduped.push(m);
  }
  return deduped;
}

export default function Home() {
  const { user, loading: authLoading, signOut } = useAuth();
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loadingExpenses, setLoadingExpenses] = useState(true);
  /** 첫 로드 이후에만 true — 재조회 시 로딩 깜빡임 방지 */
  const expensesLoadedRef = useRef(false);
  const [expenseError, setExpenseError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<EditForm | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [sendingTick, setSendingTick] = useState(0);
  const [sendingStartedAt, setSendingStartedAt] = useState<number | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [pendingExpense, setPendingExpense] = useState<PendingExpense | null>(
    null,
  );
  const [pendingPhase, setPendingPhase] = useState<PendingPhase | null>(null);
  const [resumeSendText, setResumeSendText] = useState<string | null>(null);
  const chatDraftReadyRef = useRef(false);
  const skipNextUserAppendRef = useRef(false);
  const pageLeavingRef = useRef(false);
  const sendingRef = useRef(false);
  const lastSendTextRef = useRef<string | null>(null);
  /** 앱을 나가며 요청이 끊긴 경우, 초안의 wasSending을 유지 */
  const preserveSendingDraftRef = useRef(false);
  const [tab, setTab] = useState<AppTab>("chat");
  const [reportMonth, setReportMonth] = useState("");
  const [categoryTree, setCategoryTree] =
    useState<CategoryTree>(DEFAULT_CATEGORY_TREE);
  const [categoryRows, setCategoryRows] = useState<CategoryItemRow[]>([]);
  const [categoryEditorOpen, setCategoryEditorOpen] = useState(false);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [chatCleanupOpen, setChatCleanupOpen] = useState(false);
  const [appMenuOpen, setAppMenuOpen] = useState(false);
  const [chatNoticeShowRequestId, setChatNoticeShowRequestId] = useState(0);
  /** 콜드 스타트 시에만 환영 안내 (세션 내 앱 전환 시 재표시 안 함) */
  const [showWelcomeTip, setShowWelcomeTip] = useState(false);
  const [purchaseSheetOpen, setPurchaseSheetOpen] = useState(false);
  const [bankBalanceOpen, setBankBalanceOpen] = useState(false);
  const [balanceSnapshot, setBalanceSnapshot] =
    useState<BalanceSnapshot | null>(null);
  const [budgets, setBudgets] = useState<MonthlyBudget[]>([]);
  const [budgetLoading, setBudgetLoading] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [budgetAlertPercent, setBudgetAlertPercent] = useState(80);
  const [budgetListOpen, setBudgetListOpen] = useState(false);
  /** 예산을 정하거나 고치는 중인 달 (YYYY-MM) */
  const [budgetEditMonth, setBudgetEditMonth] = useState<string | null>(null);
  const [chatSelectMode, setChatSelectMode] = useState(false);
  const [selectedChatIds, setSelectedChatIds] = useState<string[]>([]);
  /** 길게 눌러 단일 삭제·수정 대상 */
  const [contextMessageId, setContextMessageId] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [saveToDateItem, setSaveToDateItem] = useState<Expense | null>(null);
  const [saveToDateValue, setSaveToDateValue] = useState("");
  const [saveToDateAmount, setSaveToDateAmount] = useState("");
  const [saveToDateBusy, setSaveToDateBusy] = useState(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  /** 월별 탭: 지출/수입/결과 (탭 진입 시 항상 지출) */
  const [monthlyKind, setMonthlyKind] = useState<
    "expense" | "income" | "result"
  >("expense");
  /** 월별 목록에서 연 그달 세부 내역 */
  const [monthlyDetail, setMonthlyDetail] = useState<{
    month: string;
    kind: "expense" | "income";
  } | null>(null);
  /** 정기 항목 반영 기준일 (오전 10시) — 1분마다 갱신 */
  const [recurringReflectDate, setRecurringReflectDate] = useState("");
  const [recurringOpen, setRecurringOpen] = useState(false);
  const [recurringIncomeOpen, setRecurringIncomeOpen] = useState(false);
  const [recurringRows, setRecurringRows] = useState<RecurringExpense[]>([]);
  const [recurringLoading, setRecurringLoading] = useState(false);
  const [recurringBusy, setRecurringBusy] = useState(false);
  const [recurringError, setRecurringError] = useState<string | null>(null);
  const [pendingStatsPeriod, setPendingStatsPeriod] =
    useState<StatsPeriod | null>(null);
  const [pendingStatsCandidates, setPendingStatsCandidates] = useState<
    StatsCandidate[]
  >([]);
  const [manualSaveBusy, setManualSaveBusy] = useState(false);
  /** null: 확인 전, setup/unlock: 잠금 화면, null unlocked after check via unlocked flag */
  const [appLockMode, setAppLockMode] = useState<"setup" | "unlock" | null>(
    null,
  );
  const [appLockChecked, setAppLockChecked] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const [categoryLoadError, setCategoryLoadError] = useState<string | null>(
    null,
  );

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** 전송 시 포커스를 옮겨 모바일 키보드를 내리기 위한 숨김 대상 */
  const keyboardDismissRef = useRef<HTMLButtonElement>(null);

  const categoryOptions = useMemo(
    () => Object.keys(categoryTree),
    [categoryTree],
  );

  const editSubOptions = useMemo(() => {
    if (!editForm) return [] as readonly string[];
    return categoryTree[editForm.category] ?? [];
  }, [editForm, categoryTree]);

  // 빌드 사전 렌더에서 new Date()를 쓰지 않도록, 마운트 후에만 오늘/이번 달 설정
  const [currentMonth, setCurrentMonth] = useState("");
  const [todayMax, setTodayMax] = useState("");
  /** 달력 탭에서 보는 월 */
  const [calendarMonth, setCalendarMonth] = useState("");
  /** 달이 바뀌는 순간 무엇을 보고 있었는지 타이머에서 읽기 위한 값 */
  const monthViewRef = useRef({ currentMonth, tab, purchaseSheetOpen });
  useEffect(() => {
    monthViewRef.current = { currentMonth, tab, purchaseSheetOpen };
  }, [currentMonth, tab, purchaseSheetOpen]);

  // 미래 날짜·(정기만) 오전 10시 미도래 건은 합계·차트·지출 내역에서 제외
  const occurredExpenses = useMemo(() => {
    return expenses.filter((item) => {
      if (todayMax && item.date > todayMax) return false;
      // recurringReflectDate는 useEffect에서만 채워 프리렌더의 Date()를 피함
      if (
        recurringReflectDate &&
        isRecurringExpenseDescription(item.description) &&
        item.date > recurringReflectDate
      ) {
        return false;
      }
      return true;
    });
  }, [expenses, todayMax, recurringReflectDate]);

  const monthlyTotals = useMemo(
    () => summarizeByMonth(occurredExpenses),
    [occurredExpenses],
  );

  const monthlyIncomeTotals = useMemo(
    () => summarizeIncomeByMonth(occurredExpenses),
    [occurredExpenses],
  );

  const monthlyTabRows = useMemo(() => {
    if (monthlyKind === "income") return monthlyIncomeTotals;
    if (monthlyKind === "expense") return monthlyTotals;
    return [];
  }, [monthlyKind, monthlyIncomeTotals, monthlyTotals]);

  const availableMonths = useMemo(
    () => listMonths(occurredExpenses),
    [occurredExpenses],
  );

  const categoryTotals = useMemo(() => {
    if (!reportMonth) return [];
    return summarizeByCategory(occurredExpenses, reportMonth);
  }, [occurredExpenses, reportMonth]);

  const categoryMonthTotal = useMemo(
    () => categoryTotals.reduce((sum, row) => sum + row.total, 0),
    [categoryTotals],
  );

  const thisMonthExpenses = useMemo(
    () =>
      currentMonth
        ? occurredExpenses.filter(
            (item) =>
              monthKeyFromDate(item.date) === currentMonth &&
              !isIncomeCategory(item.category),
          )
        : [],
    [occurredExpenses, currentMonth],
  );

  /** 월별 목록에서 고른 달의 지출 또는 수입 세부 내역 */
  const monthlyDetailItems = useMemo(() => {
    if (!monthlyDetail) return [];
    return occurredExpenses.filter((item) => {
      if (monthKeyFromDate(item.date) !== monthlyDetail.month) return false;
      const income = isIncomeCategory(item.category);
      return monthlyDetail.kind === "income" ? income : !income;
    });
  }, [occurredExpenses, monthlyDetail]);

  const thisMonthSpent = useMemo(
    () => thisMonthExpenses.reduce((sum, item) => sum + item.amount, 0),
    [thisMonthExpenses],
  );

  const thisMonthBudget =
    budgets.find((row) => row.month === currentMonth)?.amount ?? null;

  const totalExpenseAll = useMemo(
    () =>
      occurredExpenses
        .filter((item) => !isIncomeCategory(item.category))
        .reduce((sum, item) => sum + item.amount, 0),
    [occurredExpenses],
  );

  const thisMonthIncome = useMemo(
    () =>
      currentMonth ? sumIncomeForMonth(occurredExpenses, currentMonth) : 0,
    [occurredExpenses, currentMonth],
  );

  const totalIncomeAll = useMemo(
    () => sumIncomeAll(occurredExpenses),
    [occurredExpenses],
  );

  const monthlyAverage = useMemo(
    () => averageMonthlyExpense(occurredExpenses),
    [occurredExpenses],
  );

  const categoryMonthlyAverage = useMemo(
    () => averageMonthlyByCategory(occurredExpenses),
    [occurredExpenses],
  );

  const categorySubTotals = useMemo(() => {
    if (!reportMonth || !expandedCategory) return [];
    return summarizeBySubcategory(
      occurredExpenses,
      reportMonth,
      expandedCategory,
    );
  }, [occurredExpenses, reportMonth, expandedCategory]);

  useEffect(() => {
    const today = koreaToday();
    const month = today.slice(0, 7);
    setTodayMax(today);
    setCurrentMonth(month);
    setCalendarMonth(month);
    setRecurringReflectDate(koreaRecurringReflectDate());
  }, []);

  // 달력 탭 진입 시 조회 월이 비어 있으면 이번 달로
  useEffect(() => {
    if (tab === "calendar" && !calendarMonth && currentMonth) {
      setCalendarMonth(currentMonth);
    }
  }, [tab, calendarMonth, currentMonth]);

  // 오늘 날짜·이번 달·정기 반영 기준일(오전 10시)을 1분마다, 앱에 돌아올 때 다시 맞춤
  useEffect(() => {
    const tick = (returned: boolean) => {
      const next = koreaRecurringReflectDate();
      setRecurringReflectDate((prev) => (prev === next ? prev : next));
      const today = koreaToday();
      setTodayMax(today);

      const month = today.slice(0, 7);
      const view = monthViewRef.current;
      const previous = view.currentMonth;
      if (!previous || previous === month) return;
      setCurrentMonth(month);
      // 달력을 보던 중이면 그대로 두고, 아니면 이번 달을 가리키던 달력만 새 달로.
      // 앱에 돌아온 경우는 채팅 탭으로 옮겨지므로 보던 중으로 치지 않음
      if (returned || view.tab !== "calendar") {
        setCalendarMonth((prev) => (prev === previous ? month : prev));
      }
      // 열어 둔 지출 내역은 보던 달로 고정 (닫으면 새 달)
      if (view.purchaseSheetOpen) {
        setMonthlyDetail(
          (prev) => prev ?? { month: previous, kind: "expense" },
        );
      }
    };
    const id = window.setInterval(() => tick(false), 60_000);
    function onVisible() {
      if (document.visibilityState === "visible") tick(true);
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // 반영 기준일이 바뀌면(예: 10시 도래) 정기 정리·누락 복구 후 목록 갱신
  useEffect(() => {
    if (!user?.id || !recurringReflectDate) return;
    let cancelled = false;
    void (async () => {
      const applied = await applyDueRecurringExpenses();
      if (cancelled) return;
      if (applied.error) setRecurringError(applied.error);
      // 미도래 삭제·누락 삽입 모두 반영되도록 항상 다시 로드
      await loadExpenses();
    })();
    return () => {
      cancelled = true;
    };
    // loadExpenses는 안정적이지 않을 수 있어 reflect·user만 의존
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, recurringReflectDate]);

  useEffect(() => {
    setExpandedCategory(null);
  }, [reportMonth]);

  // 월별 탭에 들어올 때마다 항상 지출부터
  useEffect(() => {
    if (tab === "monthly") setMonthlyKind("expense");
    else setMonthlyDetail(null);
  }, [tab]);

  // 환영 안내: 이 세션에서 아직 안 보여줬을 때만 (다른 앱 갔다 와도 재표시 안 함)
  useEffect(() => {
    if (!user?.id) return;
    if (wasWelcomeShownThisSession()) {
      setShowWelcomeTip(false);
      return;
    }
    setShowWelcomeTip(true);
    markWelcomeShownThisSession();
    const timer = window.setTimeout(() => {
      setShowWelcomeTip(false);
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [user?.id]);

  // 환영 안내: 화면 터치하면 바로 닫기
  useEffect(() => {
    if (!showWelcomeTip) return;
    function dismiss() {
      setShowWelcomeTip(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [showWelcomeTip]);

  // 앱을 백그라운드로 내릴 때: 진행 중 요청을 실패 문구로 남기지 않고 초안에 보존
  useEffect(() => {
    function flushLeavingDraft() {
      pageLeavingRef.current = true;
      if (!user?.id || !sendingRef.current) return;
      const lastUser = [...messages]
        .reverse()
        .find((m) => m.role === "user");
      preserveSendingDraftRef.current = true;
      saveChatDraft(user.id, {
        messages: scrubDraftMessages(messages),
        pendingExpense,
        pendingPhase,
        input,
        wasSending: true,
        lastUserText: lastSendTextRef.current ?? lastUser?.content ?? null,
      });
    }

    function onVisible() {
      if (document.visibilityState === "visible") {
        pageLeavingRef.current = false;
        // 앱을 나갔다 들어오면 항상 채팅 탭
        setTab("chat");
      } else {
        flushLeavingDraft();
      }
    }

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", flushLeavingDraft);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", flushLeavingDraft);
    };
  }, [user?.id, messages, pendingExpense, pendingPhase, input]);

  useEffect(() => {
    if (!user) {
      setExpenses([]);
      expensesLoadedRef.current = false;
      setCategoryRows([]);
      setCategoryTree(DEFAULT_CATEGORY_TREE);
      setLoadingExpenses(false);
      setCategoryLoadError(null);
      setBalanceSnapshot(null);
      setBudgets([]);
      setBudgetError(null);
      setBudgetListOpen(false);
      setBudgetEditMonth(null);
      chatDraftReadyRef.current = false;
      setMessages([WELCOME_MESSAGE]);
      setPendingExpense(null);
      setPendingPhase(null);
      setInput("");
      setSending(false);
      setResumeSendText(null);
      return;
    }

    const previousUserId = user.id;
    void refreshCategories();
    // 정기 반영은 recurringReflectDate effect에서만 수행 (중복 실행·중복 insert 방지)
    void loadExpenses();
    setBudgetAlertPercent(loadBudgetAlertPercent());
    void refreshBudgets();
    void (async () => {
      const { snapshot } = await loadLatestBalanceSnapshot();
      setBalanceSnapshot(snapshot);
    })();

    // 로그인 사용자별 채팅 초안 복구
    chatDraftReadyRef.current = false;
    const draft = loadChatDraft(previousUserId);
    if (draft && draft.messages.length > 0) {
      // 환영 문구는 최신 문구로 맞춤, 끊김 오류 문구는 제거
      const restored = filterMessagesWithinRetention(
        scrubDraftMessages(
          (draft.messages as ChatMessage[]).map((m) =>
            m.id === "welcome" ? { ...m, content: WELCOME_MESSAGE.content } : m,
          ),
        ),
      );
      setMessages(restored.length > 0 ? restored : [WELCOME_MESSAGE]);
      setPendingExpense(draft.pendingExpense);
      // 통계 확인 후보는 메모리에만 있어 복원 시 초기화
      setPendingPhase(
        draft.pendingPhase === "await_stats_confirm"
          ? null
          : draft.pendingPhase,
      );
      setPendingStatsCandidates([]);
      setInput(draft.input || "");
      const last = restored[restored.length - 1];
      const resumeText =
        draft.lastUserText?.trim() ||
        (last?.role === "user" ? last.content.trim() : "");
      // 생각 중 끊김: wasSending 이거나, 마지막이 사용자 말만 남은 경우 재시도
      if (
        resumeText &&
        (draft.wasSending || last?.role === "user")
      ) {
        skipNextUserAppendRef.current = true;
        setResumeSendText(resumeText);
      }
    } else {
      setMessages([WELCOME_MESSAGE]);
      setPendingExpense(null);
      setPendingPhase(null);
      setInput("");
    }
    chatDraftReadyRef.current = true;
  }, [user?.id]);

  // 채팅·대기 상태를 로컬에 저장 (앱을 나가도 유지)
  useEffect(() => {
    if (!user?.id || !chatDraftReadyRef.current) return;
    // 복구 직후 재전송 예약 중이면 wasSending을 덮어쓰지 않음
    if (resumeSendText) return;
    if (preserveSendingDraftRef.current) return;
    const lastUser = [...messages]
      .reverse()
      .find((m) => m.role === "user");
    saveChatDraft(user.id, {
      messages: scrubDraftMessages(messages),
      pendingExpense,
      pendingPhase,
      input,
      wasSending: sending,
      lastUserText: sending
        ? (lastSendTextRef.current ?? lastUser?.content ?? null)
        : null,
    });
  }, [
    user?.id,
    messages,
    pendingExpense,
    pendingPhase,
    input,
    sending,
    resumeSendText,
  ]);

  // 정기 지출: 전날·당일 오전 10시 이후 대화창 + 시스템 알림
  useEffect(() => {
    if (!user?.id) return;

    let cancelled = false;
    const userId = user.id;

    async function runRecurringReminders() {
      if (cancelled || !chatDraftReadyRef.current) return;
      const { rows, error } = await loadRecurringExpenses();
      if (cancelled || error) return;

      // 알림의 완료/잔액이 맞게 나오도록, 먼저 정기 반영 후 지출을 읽음
      const applied = await applyDueRecurringExpenses(
        koreaToday().slice(0, 7),
      );
      if (cancelled) return;
      if (applied.error) setRecurringError(applied.error);
      await loadExpenses();
      if (cancelled) return;

      const { data: expenseData } = await supabase
        .from("expenses")
        .select("date, amount, category, subcategory, description");
      if (cancelled) return;

      const due = collectRecurringReminders(rows, {
        expenses:
          (expenseData as {
            date: string;
            amount: number;
            category: string | null;
            subcategory: string | null;
            description: string;
          }[]) ?? [],
        reflectDate: koreaRecurringReflectDate(),
      });
      if (due.length === 0) return;

      // 이미 허용된 경우만 시스템 알림 (권한 창은 정기 지출 메뉴에서 한 번만)
      await ensureNotificationPermission();
      if (cancelled) return;

      for (const item of due) {
        if (
          wasRecurringReminderShown(
            userId,
            item.kind,
            item.dueDate,
            item.row.id,
          )
        ) {
          continue;
        }
        markRecurringReminderShown(
          userId,
          item.kind,
          item.dueDate,
          item.row.id,
        );
        setMessages((prev) => [
          ...prev,
          {
            id: createMessageId(),
            role: "assistant",
            content: item.message,
          },
        ]);
        void showRecurringNotification(item.message, {
          isIncome: item.row.category === FIXED_INCOME_CATEGORY,
        });
      }
    }

    const startId = window.setTimeout(() => {
      void runRecurringReminders();
    }, 800);
    const intervalId = window.setInterval(() => {
      void runRecurringReminders();
    }, 60_000);

    function onVisible() {
      if (document.visibilityState === "visible") {
        void runRecurringReminders();
      }
    }
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      window.clearTimeout(startId);
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user?.id]);

  function scrollChatToBottom(behavior: ScrollBehavior = "smooth") {
    const el = chatScrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
      if (behavior === "smooth") {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      }
      messagesEndRef.current?.scrollIntoView({
        behavior,
        block: "end",
      });
    });
  }

  /** 모바일에서 키보드를 강제로 내리고, 닫힌 뒤 최신 대화가 보이게 스크롤 */
  function forceDismissKeyboard() {
    const input = inputRef.current;
    if (input) {
      input.blur();
      input.readOnly = true;
      // disabled 전환이 iOS에서 키보드를 더 잘 닫음
      input.disabled = true;
    }
    keyboardDismissRef.current?.focus();
    if (
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement === input
    ) {
      document.activeElement.blur();
    }
    window.setTimeout(() => {
      if (!input) return;
      input.disabled = false;
      input.readOnly = false;
    }, 50);
  }

  function releaseChatKeyboard() {
    forceDismissKeyboard();

    const reveal = () => scrollChatToBottom("auto");
    reveal();
    window.setTimeout(reveal, 120);
    window.setTimeout(reveal, 350);
    window.setTimeout(reveal, 650);

    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => reveal();
    vv.addEventListener("resize", onResize);
    window.setTimeout(() => vv.removeEventListener("resize", onResize), 900);
  }

  useEffect(() => {
    const onlyWelcome =
      messages.length === 1 && messages[0]?.id === "welcome" && !sending;
    if (onlyWelcome) {
      chatScrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    if (contextMessageId) return;
    // 키보드 애니메이션 동안 여러 번 맞춰 스크롤
    const t1 = window.setTimeout(() => scrollChatToBottom("auto"), 50);
    const t2 = window.setTimeout(() => scrollChatToBottom("smooth"), 320);
    const t3 = window.setTimeout(() => scrollChatToBottom("auto"), 600);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [messages, sending, contextMessageId]);

  function refreshAppLockGate() {
    if (!hasAppLockPin()) {
      setAppLockMode("setup");
    } else if (!isAppLockUnlocked()) {
      setAppLockMode("unlock");
    } else {
      setAppLockMode(null);
    }
    setAppLockChecked(true);
  }

  // 로그인 후 앱 잠금 여부 확인
  useEffect(() => {
    if (!user) {
      setAppLockChecked(false);
      setAppLockMode(null);
      return;
    }
    refreshAppLockGate();
  }, [user?.id]);

  // 기억하기 OFF면 앱을 나갔다 다시 열 때 비밀번호를 다시 물음
  useEffect(() => {
    if (!user) return;
    function onHide() {
      if (document.visibilityState === "hidden") {
        lockAppIfNotRemembered();
      } else if (document.visibilityState === "visible") {
        refreshAppLockGate();
      }
    }
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [user?.id]);

  // 길게 누르기 메뉴가 잘리지 않도록 해당 말풍선까지 스크롤
  useEffect(() => {
    if (!contextMessageId) return;
    const el = document.querySelector(
      `[data-chat-message-id="${contextMessageId}"]`,
    );
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [contextMessageId]);

  // 데이터가 바뀌면 리포트용 월 기본값을 최신 월로 맞춤
  useEffect(() => {
    if (availableMonths.length === 0) {
      setReportMonth("");
      return;
    }
    if (!reportMonth || !availableMonths.includes(reportMonth)) {
      setReportMonth(availableMonths[0]);
    }
  }, [availableMonths, reportMonth]);

  async function refreshCategories() {
    const result = await loadCategoryTree();
    setCategoryTree(result.tree);
    setCategoryRows(result.rows);
    setCategoryLoadError(result.error);
  }

  async function refreshBudgets() {
    setBudgetLoading(true);
    const result = await loadMonthlyBudgets();
    setBudgetLoading(false);
    if (result.error) {
      // 이미 불러온 예산은 화면에 그대로 둠
      setBudgetError(`월 예산을 불러오지 못했어요. (${result.error})`);
      return;
    }
    setBudgetError(null);
    setBudgets(result.budgets);
  }

  async function refreshRecurring() {
    setRecurringLoading(true);
    const result = await loadRecurringExpenses();
    setRecurringLoading(false);
    if (result.error) {
      setRecurringError(result.error);
      setRecurringRows([]);
      return;
    }
    setRecurringError(null);
    setRecurringRows(result.rows);
  }

  async function openRecurringSheet() {
    setRecurringOpen(true);
    // 메뉴 클릭(사용자 제스처) 시점에 알림 권한 요청 — 브라우저 제한에 더 잘 맞음
    void ensureNotificationPermission();
    const applied = await applyDueRecurringExpenses(
      currentMonth || koreaToday().slice(0, 7),
    );
    if (applied.error) setRecurringError(applied.error);
    await loadExpenses();
    await refreshRecurring();
  }

  async function openRecurringIncomeSheet() {
    setRecurringIncomeOpen(true);
    const ensured = await ensureFixedIncomeCategoryExists(categoryRows);
    if (ensured.added) await refreshCategories();
    const applied = await applyDueRecurringExpenses(
      currentMonth || koreaToday().slice(0, 7),
    );
    if (applied.error) setRecurringError(applied.error);
    await loadExpenses();
    await refreshRecurring();
  }

  async function loadExpenses() {
    // 이미 한 번 불러온 뒤에는 화면을 유지한 채 백그라운드만 갱신
    if (!expensesLoadedRef.current) {
      setLoadingExpenses(true);
    }
    setExpenseError(null);

    try {
    const { data, error } = await supabase
      .from("expenses")
        .select(
          "id, created_at, date, amount, description, category, subcategory",
        )
        .order("date", { ascending: false })
        .order("id", { ascending: false });

    if (error) {
        setExpenseError(error.message);
      setExpenses([]);
    } else {
        setExpenses((data as Expense[]) ?? []);
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "지출 내역을 불러오지 못했어요.";
      setExpenseError(message);
      setExpenses([]);
    } finally {
      expensesLoadedRef.current = true;
      setLoadingExpenses(false);
    }
  }

  /**
   * 새 지출을 저장합니다. 비슷한 고정 지출이 이미 있으면 confirmSimilar로 먼저 묻습니다.
   * 사용자가 저장하지 않기로 하면 "declined", 저장에 실패하면 null.
   */
  async function saveExpense(
    expense: {
      date: string;
      amount: number;
      description: string;
      category: string;
      subcategory: string;
    },
    confirmSimilar: (question: string) => boolean = (question) =>
      window.confirm(question),
  ): Promise<Expense | "declined" | null> {
    const description = normalizeExpenseDescription(expense.description);

    const similar = await findSimilarRecurringExpense({
      date: expense.date,
      amount: expense.amount,
      description,
    });
    if (similar && !confirmSimilar(formatAskSimilarReply(similar))) {
      return "declined";
    }

    const { data, error } = await supabase
      .from("expenses")
      .insert({
        date: expense.date,
        amount: expense.amount,
        description,
        category: expense.category,
        subcategory: expense.subcategory,
      })
      .select(
        "id, created_at, date, amount, description, category, subcategory",
      )
      .single();

    if (error) {
      setExpenseError(error.message);
      return null;
    }

    const row = data as Expense;
    setExpenses((prev) => [row, ...prev]);
    setExpenseError(null);
    return row;
  }

  async function updateExpenseRecord(
    id: number,
    expense: {
      date: string;
      amount: number;
      description: string;
      category: string;
      subcategory: string;
    },
  ): Promise<Expense | null> {
    const description = normalizeExpenseDescription(expense.description);
    const { data, error } = await supabase
      .from("expenses")
      .update({
        date: expense.date,
        amount: expense.amount,
        description,
        category: expense.category,
        subcategory: expense.subcategory,
      })
      .eq("id", id)
      .select(
        "id, created_at, date, amount, description, category, subcategory",
      )
      .single();

    if (error) {
      setExpenseError(error.message);
      return null;
    }

    const row = data as Expense;
    setExpenses((prev) =>
      prev.map((item) => (item.id === id ? row : item)),
    );
    setExpenseError(null);
    return row;
  }

  function findExpenseIdNearMessage(messageId: string): number | null {
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return null;
    const self = messages[idx];
    if (self.expenseId) return self.expenseId;
    for (let i = idx - 1; i >= 0 && i >= idx - 6; i--) {
      if (messages[i].expenseId) return messages[i].expenseId ?? null;
    }
    for (let i = idx + 1; i < messages.length && i <= idx + 6; i++) {
      if (messages[i].expenseId) return messages[i].expenseId ?? null;
    }
    return null;
  }

  function matchExpenseFromParsed(parsed: PendingExpense): Expense | null {
    const candidates = expenses.filter(
      (e) =>
        e.date === parsed.date &&
        e.amount === parsed.amount &&
        e.description === parsed.description,
    );
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) {
      return [...candidates].sort((a, b) =>
        b.created_at.localeCompare(a.created_at),
      )[0];
    }
    const loose = expenses.filter(
      (e) => e.amount === parsed.amount && e.description === parsed.description,
    );
    if (loose.length === 1) return loose[0];
    return null;
  }

  function toggleSelect(id: number) {
    // 수정 중이면 행 전환으로 폼을 닫지 않음
    if (editingId !== null) return;
    setSelectedId((prev) => (prev === id ? null : id));
  }

  function startEdit(item: Expense) {
    setSelectedId(item.id);
    setEditingId(item.id);
    setEditForm(defaultEditForm(item, categoryTree));
    setExpenseError(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditForm(null);
  }

  function updateEditCategory(category: Category) {
    const subs = categoryTree[category] ?? ["기타"];
    setEditForm((prev) =>
      prev
        ? {
            ...prev,
            category,
            subcategory: subs[0],
          }
        : prev,
    );
  }

  async function handleUpdate(id: number) {
    if (!editForm) return;

    const amount = Number(editForm.amount.replace(/,/g, ""));
    const description = editForm.description.trim();
    if (
      !editForm.date ||
      !description ||
      Number.isNaN(amount) ||
      amount <= 0
    ) {
      setExpenseError("날짜, 금액, 내용을 확인해 주세요.");
      return;
    }

    setBusyId(id);
    setExpenseError(null);

    const { data, error } = await supabase
      .from("expenses")
      .update({
        date: editForm.date,
        amount: Math.round(amount),
        description,
        category: editForm.category,
        subcategory: editForm.subcategory,
      })
      .eq("id", id)
      .select(
        "id, created_at, date, amount, description, category, subcategory",
      )
      .single();

    setBusyId(null);

    if (error) {
      setExpenseError(error.message);
      return;
    }

    setExpenses((prev) =>
      prev.map((item) => (item.id === id ? (data as Expense) : item)),
    );
    cancelEdit();
  }

  async function handleDelete(
    item: Expense,
  ): Promise<"cancelled" | string | null> {
    const label = `${formatRecurringDisplayDescription(item.description)} ${formatAmount(item.amount)}원`;
    if (!window.confirm(`"${label}" 내역을 삭제할까요?`)) {
      return "cancelled";
    }

    setBusyId(item.id);
    setExpenseError(null);

    const { error } = await supabase.from("expenses").delete().eq("id", item.id);

    setBusyId(null);

    if (error) {
      setExpenseError(error.message);
      return error.message;
    }

    // 달력·합계·지출 내역이 같은 목록을 쓰므로 여기서 빼면 함께 사라집니다.
    setExpenses((prev) => prev.filter((row) => row.id !== item.id));
    if (editingId === item.id) {
      cancelEdit();
    }
    if (selectedId === item.id) {
      setSelectedId(null);
    }
    return null;
  }

  function pushAssistant(content: string) {
    setMessages((prev) => [
      ...prev,
      {
        id: createMessageId(),
        role: "assistant",
        content,
      },
    ]);
  }

  function clearAllChat(options?: {
    skipConfirm?: boolean;
    notice?: string;
  }) {
    if (!options?.skipConfirm) {
      if (
        !window.confirm(
          "채팅 대화를 모두 삭제할까요?\n저장된 지출 내역은 그대로 둡니다.",
        )
      ) {
        return;
      }
    }
    const nextMessages: ChatMessage[] = options?.notice
      ? [
          WELCOME_MESSAGE,
          {
            id: createMessageId(),
            role: "assistant",
            content: options.notice,
          },
        ]
      : [WELCOME_MESSAGE];
    setMessages(nextMessages);
    setPendingExpense(null);
    setPendingPhase(null);
    setChatError(null);
    setResumeSendText(null);
    setChatSelectMode(false);
    setSelectedChatIds([]);
    setContextMessageId(null);
    setEditingMessageId(null);
    setEditDraft("");
    skipNextUserAppendRef.current = false;
    preserveSendingDraftRef.current = false;
    if (user?.id) {
      clearChatDraft(user.id);
      saveChatDraft(user.id, {
        messages: nextMessages,
        pendingExpense: null,
        pendingPhase: null,
        input: "",
        wasSending: false,
        lastUserText: null,
      });
    }
  }

  function startChatSelectCleanup(fromChat = false) {
    setPendingExpense(null);
    setPendingPhase(null);
    setTab("chat");
    setChatSelectMode(true);
    setSelectedChatIds([]);
    setContextMessageId(null);
    setEditingMessageId(null);
    setEditDraft("");
    if (fromChat) {
      pushAssistant(
        "지울 대화를 탭으로 고른 뒤 아래 「선택 삭제」를 눌러 주세요. 지출 내역은 그대로 둡니다.",
      );
    }
  }

  function deleteSelectedChat() {
    if (selectedChatIds.length === 0) return;
    if (
      !window.confirm(
        `선택한 대화 ${selectedChatIds.length}개를 삭제할까요?\n저장된 지출 내역은 그대로 둡니다.`,
      )
    ) {
      return;
    }
    const remove = new Set(selectedChatIds);
    setMessages((prev) => {
      const next = prev.filter(
        (m) => m.id === "welcome" || !remove.has(m.id),
      );
      return next.length > 0 ? next : [WELCOME_MESSAGE];
    });
    setSelectedChatIds([]);
    setChatSelectMode(false);
  }

  function toggleChatSelect(id: string) {
    if (id === "welcome") return;
    setSelectedChatIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function clearLongPressTimer() {
    if (longPressTimerRef.current != null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }

  function startLongPress(id: string, clientX: number, clientY: number) {
    if (chatSelectMode || editingMessageId || id === "welcome" || sending) {
      return;
    }
    clearLongPressTimer();
    longPressStartRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      setContextMessageId(id);
      longPressTimerRef.current = null;
      longPressStartRef.current = null;
    }, 480);
  }

  function onLongPressMove(clientX: number, clientY: number) {
    const start = longPressStartRef.current;
    if (!start || longPressTimerRef.current == null) return;
    const dx = Math.abs(clientX - start.x);
    const dy = Math.abs(clientY - start.y);
    if (dx > 10 || dy > 10) clearLongPressTimer();
  }

  function deleteOneChat(id: string) {
    if (id === "welcome") return;
    if (
      !window.confirm(
        "이 대화를 삭제할까요?\n저장된 지출 내역은 그대로 둡니다.",
      )
    ) {
      return;
    }
    setMessages((prev) => {
      const next = prev.filter((m) => m.id !== id);
      return next.length > 0 ? next : [WELCOME_MESSAGE];
    });
    setContextMessageId(null);
    if (editingMessageId === id) {
      setEditingMessageId(null);
      setEditDraft("");
    }
    setSelectedChatIds((prev) => prev.filter((x) => x !== id));
  }

  function beginEditChat(id: string, content: string) {
    if (id === "welcome") return;
    setContextMessageId(null);
    setEditingMessageId(id);
    setEditDraft(content);
  }

  async function copyTextToClipboard(text: string) {
    const value = text.trim();
    if (!value) return false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement("textarea");
        ta.value = value;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      return true;
    } catch {
      return false;
    }
  }

  async function copyChatMessage(id: string, content: string) {
    const ok = await copyTextToClipboard(content);
    if (!ok) {
      window.alert("복사에 실패했어요. 다시 시도해 주세요.");
      return;
    }
    setCopiedMessageId(id);
    window.setTimeout(() => {
      setCopiedMessageId((prev) => (prev === id ? null : prev));
      setContextMessageId((prev) => (prev === id ? null : prev));
    }, 900);
  }

  function openSaveToDate(item: Expense) {
    setSaveToDateItem(item);
    setSaveToDateValue(koreaToday());
    setSaveToDateAmount(String(item.amount));
    setSaveToDateBusy(false);
  }

  async function confirmSaveToDate() {
    if (!saveToDateItem || !saveToDateValue) return;
    const amount = Number(saveToDateAmount.replace(/,/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) {
      window.alert("금액을 확인해 주세요.");
      return;
    }

    setSaveToDateBusy(true);
    setExpenseError(null);
    const saved = await saveExpense({
      date: saveToDateValue,
      amount: Math.round(amount),
      description: saveToDateItem.description,
      category: saveToDateItem.category ?? "기타",
      subcategory: saveToDateItem.subcategory ?? "기타",
    });
    setSaveToDateBusy(false);

    if (saved === "declined") return;
    if (!saved) {
      window.alert(
        "다른 날짜로 저장하지 못했어요. 잠시 후 다시 시도해 주세요.",
      );
      return;
    }

    setSaveToDateItem(null);
    setSelectedId(null);
    setPurchaseSheetOpen(false);
    pushAssistant(
      formatSavedReply({
        date: saved.date,
        amount: saved.amount,
        description: saved.description,
        category: saved.category ?? "기타",
        subcategory: saved.subcategory ?? "기타",
      }),
    );
  }

  function cancelEditChat() {
    setEditingMessageId(null);
    setEditDraft("");
  }

  async function saveEditChat() {
    if (!editingMessageId) return;
    const next = editDraft.trim();
    if (!next) {
      window.alert("내용을 입력해 주세요.");
      return;
    }

    const target = messages.find((m) => m.id === editingMessageId);
    if (!target) return;

    const previousContent = target.content;
    setSending(true);
    sendingRef.current = true;
    setChatError(null);

    try {
      // 새 문구로 지출 재추출
      const chatHeaders = await getChatRequestHeaders();
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: chatHeaders,
        body: JSON.stringify({
          message: next,
          history: [],
          categoryTree,
          mode: "extract",
        }),
      });
      const data = (await response.json()) as {
        reply?: string;
        expense?: PendingExpense | null;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(
          data.error ?? "수정 내용을 파악하지 못했어요. 잠시 후 다시 시도해 주세요.",
        );
      }

      let expenseId =
        target.expenseId ?? findExpenseIdNearMessage(editingMessageId);

      // 연결 id가 없으면, 수정 전 문구로 기존 지출을 찾아 봄
      if (!expenseId && previousContent.trim()) {
        const oldRes = await fetch("/api/chat", {
          method: "POST",
          headers: chatHeaders,
          body: JSON.stringify({
            message: previousContent,
            history: [],
            categoryTree,
            mode: "extract",
          }),
        });
        const oldData = (await oldRes.json()) as {
          expense?: PendingExpense | null;
        };
        if (oldRes.ok && oldData.expense) {
          const matched = matchExpenseFromParsed(oldData.expense);
          if (matched) expenseId = matched.id;
        }
      }

      if (!data.expense) {
        // 지출로 해석되지 않으면 대화만 수정
        setMessages((prev) =>
          prev.map((m) =>
            m.id === editingMessageId ? { ...m, content: next } : m,
          ),
        );
        window.alert(
          "대화 문구는 저장했어요. 지출로 인식되지 않아 내역은 바꾸지 않았습니다.",
        );
        setEditingMessageId(null);
        setEditDraft("");
        return;
      }

      const parsed: PendingExpense = {
        date: data.expense.date,
        amount: data.expense.amount,
        description: data.expense.description,
        category: data.expense.category,
        subcategory: data.expense.subcategory,
      };

      let saved: Expense | null = null;
      if (expenseId) {
        saved = await updateExpenseRecord(expenseId, parsed);
        if (!saved) {
          throw new Error("지출 내역 수정에 실패했어요.");
        }
      } else {
        // 연결을 못 찾으면 새 지출로 저장할지 확인
        const ok = window.confirm(
          "이 대화에 연결된 지출을 찾지 못했어요.\n새 지출로 저장할까요?",
        );
        const created = ok ? await saveExpense(parsed) : "declined";
        if (created === "declined") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === editingMessageId ? { ...m, content: next } : m,
            ),
          );
          setEditingMessageId(null);
          setEditDraft("");
          return;
        }
        if (!created) {
          throw new Error("지출 저장에 실패했어요.");
        }
        saved = created;
      }

      const linkedId = saved.id;
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id === editingMessageId) {
            return { ...m, content: next, expenseId: linkedId };
          }
          // 같은 지출에 묶인 저장 완료 안내 문구는 새 내용으로 맞춤
          if (
            m.expenseId === linkedId &&
            m.role === "assistant" &&
            m.content.includes("저장했어요")
          ) {
            return {
              ...m,
              content: formatSavedReply(parsed),
              expenseId: linkedId,
            };
          }
          if (m.expenseId === linkedId) {
            return { ...m, expenseId: linkedId };
          }
          return m;
        }),
      );
      setEditingMessageId(null);
      setEditDraft("");
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message
          : "수정에 실패했어요. 잠시 후 다시 시도해 주세요.";
      setChatError(message);
      window.alert(message);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  // 길게 누르기 메뉴: 다른 곳 탭하면 닫기 (수정 중이면 유지)
  useEffect(() => {
    if (!contextMessageId) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("[data-chat-context]")) return;
      setContextMessageId(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [contextMessageId]);

  useEffect(() => {
    return () => clearLongPressTimer();
  }, []);

  async function commitPending(expense: PendingExpense) {
    // 채팅에서는 팝업 대신 대화로 묻고, 다음 "네"에서 저장합니다.
    let similarQuestion = "";
    const saved = await saveExpense(expense, (question) => {
      similarQuestion = question;
      return expense.allowSimilar === true;
    });
    if (saved === "declined") {
      setPendingExpense({ ...expense, allowSimilar: true });
      setPendingPhase("confirm");
      pushAssistant(similarQuestion);
      return;
    }
    if (!saved) {
      pushAssistant(
        "내용은 파악했지만 저장에 실패했어요. Supabase에 category 컬럼이 추가됐는지 확인해 주세요.",
      );
      return;
    }
    const sourceId = expense.sourceMessageId ?? null;
    setPendingExpense(null);
    setPendingPhase(null);
    setMessages((prev) => {
      const linked = sourceId
        ? prev.map((m) =>
            m.id === sourceId ? { ...m, expenseId: saved.id } : m,
          )
        : prev;
      return [
        ...linked,
        {
          id: createMessageId(),
          role: "assistant",
          content: formatSavedReply(expense),
          expenseId: saved.id,
        },
      ];
    });
  }

  async function handleSend(event?: FormEvent, overrideText?: string) {
    event?.preventDefault();

    const text = (overrideText ?? input).trim();
    if (!text || sending) return;

    // 전송 즉시 키보드부터 내림 (답변이 가려지지 않게)
    forceDismissKeyboard();

    const alreadyAppended = skipNextUserAppendRef.current;
    skipNextUserAppendRef.current = false;

    const userMessage: ChatMessage = {
      id: createMessageId(),
      role: "user",
      content: text,
    };

    // 복구·중복 전송이면 같은 사용자 말을 다시 붙이지 않음
    const lastMsg = messages[messages.length - 1];
    const sameAsLastUser =
      lastMsg?.role === "user" &&
      normalizeChatText(lastMsg.content) === normalizeChatText(text);
    const skipAppend = alreadyAppended || sameAsLastUser;

    const messagesWithUser = skipAppend
      ? messages
      : [...messages, userMessage];
    if (!skipAppend) {
      setMessages((prev) => {
        const prevLast = prev[prev.length - 1];
        if (
          prevLast?.role === "user" &&
          normalizeChatText(prevLast.content) === normalizeChatText(text)
        ) {
          return prev;
        }
        return [...prev, userMessage];
      });
    }
    // 지출을 말한 말풍선 — 저장 후 expenseId 연결용
    const sourceMessageId =
      skipAppend && lastMsg?.role === "user" ? lastMsg.id : userMessage.id;
    setInput("");
    setSending(true);
    sendingRef.current = true;
    lastSendTextRef.current = text;
    setChatError(null);

    try {
      // 저장 확인 중의 취소·분류 변경은 다른 의도보다 먼저 처리
      let savePhase =
        pendingExpense &&
        (pendingPhase === "confirm" ||
          pendingPhase === "await_category" ||
          pendingPhase === "await_reject_reason")
          ? pendingPhase
          : null;
      const saveReply = savePhase ? readSaveReply(text) : null;
      // "그래도 저장할까요?"에 "아니"라고 하면 저장하지 않겠다는 뜻
      const declinedSimilar =
        saveReply === "reject" &&
        savePhase === "confirm" &&
        pendingExpense?.allowSimilar === true;
      if ((saveReply === "cancel" || declinedSimilar) && pendingExpense) {
        setPendingExpense(null);
        setPendingPhase(null);
        pushAssistant(
          `알겠어요. ${pendingExpense.description} ${formatAmount(pendingExpense.amount)}원은 저장하지 않았어요.`,
        );
        return;
      }
      if (saveReply === "reject") {
        setPendingPhase("await_reject_reason");
        pushAssistant(
          "저장하지 말까요, 분류를 바꿀까요? “저장하지 마” 또는 “분류 바꿔줘”라고 말씀해 주세요.",
        );
        return;
      }
      if (saveReply === "change_category") {
        setPendingPhase("await_category");
        pushAssistant(
          "카테고리 분류 어떻게 할까요? 예: “가족-가족식대”, “식대-점심”",
        );
        return;
      }
      if (
        saveReply === "change_category_to" ||
        (savePhase && parseCategoryFromText(text, categoryTree))
      ) {
        // 바꿀 분류를 바로 말하면 분류 단계로 넘어가 처리
        savePhase = "await_category";
        setPendingPhase("await_category");
      }
      if (savePhase === "await_reject_reason" && isAffirmative(text)) {
        if (/저장/.test(text) && pendingExpense) {
          await commitPending(pendingExpense);
          return;
        }
        // "네"만으로는 어느 쪽인지 알 수 없음
        pushAssistant(
          "“저장하지 마” 또는 “분류 바꿔줘” 중에서 말씀해 주세요.",
        );
        return;
      }

      // 저장 확인 중에도 통계·채팅삭제면 대기 건을 취소하고 해당 의도로 처리
      const earlyIntent = detectChatIntent(text);
      if (
        (earlyIntent === "stats" ||
          earlyIntent === "talk" ||
          earlyIntent === "chat_cleanup" ||
          earlyIntent === "recurring_stats") &&
        ((savePhase && saveReply !== "change_category_to") ||
          pendingPhase === "await_stats_confirm")
      ) {
        setPendingExpense(null);
        setPendingPhase(null);
        setPendingStatsCandidates([]);
      }

      // 0) 채팅 삭제 방식 고르는 단계
      if (pendingPhase === "await_chat_cleanup") {
        if (isChatCleanupAllChoice(text)) {
          clearAllChat({
            skipConfirm: true,
            notice:
              "대화만 모두 지웠어요. 저장된 지출 금액·내역은 그대로예요.",
          });
          return;
        }
        if (isChatCleanupSelectChoice(text)) {
          startChatSelectCleanup(true);
          return;
        }
        if (isNegative(text)) {
          setPendingPhase(null);
          pushAssistant("알겠어요. 채팅은 그대로 둘게요.");
          return;
        }
        pushAssistant(
          "「전부」라고 하시면 대화를 모두 지우고, 「선택」이라고 하시면 고를 수 있어요. (지출 내역은 유지됩니다)",
        );
        return;
      }

      // 0-b) 통계 분류 확인 단계
      if (
        pendingPhase === "await_stats_confirm" &&
        earlyIntent !== "chat_cleanup" &&
        earlyIntent !== "recurring_stats"
      ) {
        if (isNegative(text)) {
          setPendingPhase(null);
          setPendingStatsCandidates([]);
          pushAssistant("알겠어요. 다른 분류로 다시 물어봐 주세요.");
          return;
        }

        const picked =
          earlyIntent === "talk"
            ? null
            : pickStatsCandidate(text, pendingStatsCandidates);
        setPendingPhase(null);
        setPendingStatsCandidates([]);
        if (picked && pendingStatsPeriod) {
          const today = todayMax || koreaToday();
          pushAssistant(
            formatStatsBreakdownReply(
              expenses.filter((item) => item.date <= today),
              pendingStatsPeriod,
              picked.category,
              picked.subcategory,
            ),
          );
          return;
        }
        // 후보를 고른 답이 아니면 새 말로 보고 아래에서 이어서 처리
      }

      // 1) 저장 확인 단계
      if (
        (savePhase === "confirm" || savePhase === "await_reject_reason") &&
        pendingExpense &&
        earlyIntent !== "stats" &&
        earlyIntent !== "talk" &&
        earlyIntent !== "chat_cleanup" &&
        earlyIntent !== "recurring_stats"
      ) {
        if (isAffirmative(text)) {
          await commitPending(pendingExpense);
          return;
        }
        // 네/아니오가 아니면 대기 건을 취소하고 새 지출로 처리
        setPendingExpense(null);
        setPendingPhase(null);
      }

      // 2) 분류 다시 묻는 단계
      if (
        savePhase === "await_category" &&
        pendingExpense &&
        (saveReply === "change_category_to" ||
          (earlyIntent !== "stats" &&
            earlyIntent !== "talk" &&
            earlyIntent !== "chat_cleanup" &&
            earlyIntent !== "recurring_stats"))
      ) {
        const localPair = parseCategoryFromText(text, categoryTree);
        if (localPair) {
          const next: PendingExpense = {
            ...pendingExpense,
            category: localPair.category,
            subcategory: localPair.subcategory,
            sourceMessageId:
              pendingExpense.sourceMessageId ?? sourceMessageId,
          };
          setPendingExpense(next);
          setPendingPhase("confirm");
          pushAssistant(formatAskConfirmReply(next));
          return;
        }

        const response = await fetch("/api/chat", {
          method: "POST",
          headers: await getChatRequestHeaders(),
          body: JSON.stringify({
            message: text,
            history: [],
            categoryTree,
            mode: "classify",
            pendingExpense: {
              date: pendingExpense.date,
              amount: pendingExpense.amount,
              description: pendingExpense.description,
            },
          }),
        });

        const data = (await response.json()) as {
          reply?: string;
          expense?: PendingExpense | null;
          error?: string;
        };

        if (!response.ok) {
          throw new Error(
            data.error ?? "AI 응답에 실패했습니다. 잠시 후 다시 시도해 주세요.",
          );
        }

        if (data.expense) {
          const next: PendingExpense = {
            date: data.expense.date,
            amount: data.expense.amount,
            description: data.expense.description,
            category: data.expense.category,
            subcategory: data.expense.subcategory,
            sourceMessageId:
              pendingExpense.sourceMessageId ?? sourceMessageId,
            allowSimilar: pendingExpense.allowSimilar,
          };
          setPendingExpense(next);
          setPendingPhase("confirm");
          pushAssistant(formatAskConfirmReply(next));
          return;
        }

        pushAssistant(
          data.reply?.trim() ||
            "카테고리 분류 어떻게 할까요? 예: “가족-가족식대”",
        );
        return;
      }

      // 3) 채팅 삭제 / 통계 / 지출 입력
      const intent = detectChatIntent(text);
      const historyForApi = messagesWithUser
        .filter((m) => m.id !== "welcome")
        .map(({ role, content }) => ({ role, content }));

      if (intent === "chat_cleanup") {
        setPendingExpense(null);
        setPendingPhase("await_chat_cleanup");
        setChatSelectMode(false);
        setSelectedChatIds([]);
        pushAssistant(
          "대화를 지울까요? 「전부」 또는 「선택」이라고 말씀해 주세요. 저장된 지출은 그대로 둡니다.",
        );
        return;
      }

      if (intent === "recurring_stats") {
        const monthKey = currentMonth || koreaToday().slice(0, 7);
        // 미태깅 정기 건에 [정기#id]를 붙인 뒤, 태깅된 지출만 합산
        const applied = await applyDueRecurringExpenses(monthKey);
        if (applied.error) setRecurringError(applied.error);
        await loadExpenses();

        const { data: freshRows, error: freshError } = await supabase
          .from("expenses")
          .select("date, amount, category, subcategory, description")
          .gte("date", `${monthKey}-01`)
          .lte("date", `${monthKey}-31`);
        if (freshError) {
          pushAssistant(
            `고정 지출을 불러오지 못했어요. (${freshError.message})`,
          );
          return;
        }

        const today = todayMax || koreaToday();
        const reflect = recurringReflectDate || today;
        const visible = (
          (freshRows as {
            date: string;
            amount: number;
            category: string | null;
            subcategory: string | null;
            description: string;
          }[]) ?? []
        ).filter((item) => {
          if (item.date > today) return false;
          if (
            isRecurringExpenseDescription(item.description) &&
            item.date > reflect
          ) {
            return false;
          }
          return true;
        });

        const resolved = resolveStatsCategory(text, categoryTree);
        const categoryFilter =
          resolved.kind === "category" ? resolved.category : null;
        const subcategoryFilter =
          resolved.kind === "category" ? resolved.subcategory : null;
        // 모호하면 후보 대분류만 남기고, 없으면 전체
        const allowedCategories =
          resolved.kind === "ambiguous"
            ? new Set(
                resolved.candidates.map((c) => c.category).filter(Boolean),
              )
            : null;

        const summary = summarizeTaggedRecurringExpenses(
          visible,
          monthKey,
          "expense",
          categoryFilter,
          subcategoryFilter,
        );
        const completed = allowedCategories
          ? summary.categories
              .filter((c) => allowedCategories.has(c.category))
              .reduce((sum, c) => sum + c.amount, 0)
          : summary.total;

        // 합계 = 메뉴 정기 지출「총 합계」와 동일(활성 템플릿 합)
        const templateLoad = await loadRecurringExpenses();
        if (templateLoad.error) setRecurringError(templateLoad.error);

        const filterLabel = subcategoryFilter
          ? `${categoryFilter}_${subcategoryFilter}`
          : categoryFilter;
        const filterOpts = {
          category: categoryFilter,
          subcategory: subcategoryFilter,
          allowedCategories,
        };

        // 「25일까지」→ 반영 기준일 다음날~해당일 예정분만
        const untilDay = parseRecurringUntilDay(text);
        if (untilDay != null) {
          const [y, m] = monthKey.split("-").map(Number);
          const lastDay = new Date(y, m, 0).getDate();
          const cappedDay = Math.min(untilDay, lastDay);
          const untilDate = `${monthKey}-${String(cappedDay).padStart(2, "0")}`;
          if (untilDate <= reflect) {
            pushAssistant(
              `${formatMonthLabel(monthKey)} ${cappedDay}일까지는 이미 지난 구간이라, 앞으로 나갈 고정 지출 예정이 없어요.`,
            );
            return;
          }
          const upcoming = sumRecurringScheduledInDateRange(
            templateLoad.rows,
            monthKey,
            reflect,
            untilDate,
            filterOpts,
          );
          const rangeTitle = filterLabel
            ? `${formatMonthLabel(monthKey)} ${filterLabel} 고정 지출`
            : `${formatMonthLabel(monthKey)} 고정 지출`;
          pushAssistant(
            [
              rangeTitle,
              `- ${cappedDay}일까지 지출 예정 : ${formatAmount(upcoming.total)}원`,
              `(오늘 반영분 이후 ~ ${cappedDay}일 예정분)`,
            ].join("\n"),
          );
          return;
        }

        const planned = sumRecurringExpenseTemplates(
          templateLoad.rows,
          filterOpts,
        ).total;
        const remaining = Math.max(0, planned - completed);

        if (planned === 0 && completed === 0) {
          pushAssistant(
            filterLabel
              ? `${formatMonthLabel(monthKey)} 「${filterLabel}」 고정 지출이 없어요.`
              : `${formatMonthLabel(monthKey)}에 해당하는 고정 지출이 없어요.`,
          );
          return;
        }

        const title = filterLabel
          ? `${formatMonthLabel(monthKey)} ${filterLabel} 고정 지출`
          : `${formatMonthLabel(monthKey)} 고정 지출`;
        pushAssistant(
          [
            title,
            `- 합계 금액 : ${formatAmount(planned)}원`,
            `- 지출 완료 : ${formatAmount(completed)}원`,
            `- 지출 잔액 : ${formatAmount(remaining)}원`,
          ].join("\n"),
        );
        return;
      }

      if (intent === "stats") {
        const today = todayMax || koreaToday();
        const plan = planStatsAnswer(text, categoryTree, today);

        // 기간·분류가 분명한 합계 질문은 앱이 바로 계산해 답변
        if (plan.kind === "answer") {
          pushAssistant(
            formatStatsBreakdownReply(
              expenses.filter((item) => item.date <= today),
              plan.period,
              plan.category,
              plan.subcategory,
            ),
          );
          return;
        }

        // 여러 분류로 갈리면 그때만 선택 질문
        if (plan.kind === "ambiguous") {
          setPendingPhase("await_stats_confirm");
          setPendingStatsPeriod(plan.period);
          setPendingStatsCandidates(plan.candidates);
          pushAssistant(formatStatsConfirmQuestion(plan.candidates));
          return;
        }
        // 그 밖의 질문은 아래에서 AI가 기록을 보고 답변
      }

      // 금액을 말한 지출은 추출만, 나머지는 자유 대화 (대화 중 지출도 함께 추출)
      const aiMode =
        intent === "expense" && hasExpenseAmount(text) ? "extract" : "chat";
      const chatHeaders = await getChatRequestHeaders();
      const askAi = (withLedger: boolean) =>
        fetch("/api/chat", {
          method: "POST",
          headers: chatHeaders,
          body: JSON.stringify({
            message: text,
            history: historyForApi.slice(0, -1),
            categoryTree,
            mode: aiMode,
            ledger: withLedger
              ? buildLedgerContext(occurredExpenses, koreaToday())
              : null,
          }),
        });

      // 가계부 기록은 지출 이야기일 때만 AI에 보냄 (빠졌으면 AI가 need_records로 요청)
      const recentUserText = historyForApi
        .filter((m) => m.role === "user")
        .slice(-2)
        .map((m) => m.content);
      const withLedger =
        aiMode === "chat" && recentUserText.some(looksLikeLedgerTopic);
      let response = await askAi(withLedger);
      if (response.ok && !withLedger && aiMode === "chat") {
        const peek = (await response.clone().json()) as { action?: string };
        if (peek.action === "need_records") response = await askAi(true);
      }

      const data = (await response.json()) as {
        reply?: string;
        expense?: PendingExpense | null;
        action?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(
          data.error ?? "AI 응답에 실패했습니다. 잠시 후 다시 시도해 주세요.",
        );
      }

      if (data.expense) {
        const next: PendingExpense = {
          date: data.expense.date,
          amount: data.expense.amount,
          description: data.expense.description,
          category: data.expense.category,
          subcategory: data.expense.subcategory,
          sourceMessageId,
        };
        setPendingExpense(next);
        setPendingPhase("confirm");
        pushAssistant(formatAskConfirmReply(next));
        return;
      }

      const reply = data.reply?.trim() || "네, 말씀해 주세요.";
      // 저장 확인 중에 다른 이야기를 하면, 저장되지 않았음을 알려 줌
      const droppedExpense = savePhase ? pendingExpense : null;
      pushAssistant(
        droppedExpense
          ? `${reply}\n\n(앞서 말씀하신 ${droppedExpense.description} ${formatAmount(droppedExpense.amount)}원은 아직 저장하지 않았어요. 기록하려면 다시 말씀해 주세요.)`
          : reply,
      );
    } catch (error) {
      // 앱을 나가며 요청이 끊긴 경우: Failed to fetch를 채팅에 남기지 않음
      if (pageLeavingRef.current || document.visibilityState === "hidden") {
        preserveSendingDraftRef.current = true;
        if (user?.id) {
          saveChatDraft(user.id, {
            messages: scrubDraftMessages(messagesWithUser),
            pendingExpense,
            pendingPhase,
            input: "",
            wasSending: true,
            lastUserText: text,
          });
        }
        return;
      }

      const message = formatChatSendError(error);
      setChatError(message);
      pushAssistant(message);
    } finally {
      sendingRef.current = false;
      setSending(false);
      if (!pageLeavingRef.current) {
        preserveSendingDraftRef.current = false;
      }
      // 전송 후에는 키보드를 항상 내림 (다시 쓰려면 입력칸을 탭)
      releaseChatKeyboard();
    }
  }

  // 앱을 나갔다 왔을 때, 짧게 기다린 뒤 중단됐던 요청 재전송 (안내 문구 없음)
  useEffect(() => {
    if (!resumeSendText || !user?.id) return;
    if (sending) return;

    const text = resumeSendText;
    let cancelled = false;

    async function resume() {
      for (let i = 0; i < 3; i++) {
        if (cancelled) return;
        if (
          document.visibilityState === "visible" &&
          typeof navigator !== "undefined" &&
          navigator.onLine !== false
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 120));
      }
      await new Promise((r) => setTimeout(r, 150));
      if (cancelled) return;

      setResumeSendText(null);
      preserveSendingDraftRef.current = false;
      skipNextUserAppendRef.current = true;
      void handleSend(undefined, text);
    }

    void resume();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 복구 시 1회 재전송
  }, [resumeSendText, user?.id]);

  // 생각 중 안내: 시간이 길면 문구 변경
  useEffect(() => {
    if (!sending) {
      setSendingStartedAt(null);
      setSendingTick(0);
      return;
    }
    setSendingStartedAt(Date.now());
    setSendingTick(0);
    const id = window.setInterval(() => {
      setSendingTick((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [sending]);

  const sendingElapsedSec = sendingStartedAt
    ? Math.max(
        sendingTick,
        Math.floor((Date.now() - sendingStartedAt) / 1000),
      )
    : 0;
  const sendingStatusText =
    sendingElapsedSec >= 8
      ? "서버가 바빠서 다른 경로로 시도 중이에요. 조금만 더 기다려 주세요..."
      : "생각 중이에요. 보통 몇 초면 답해요...";

  const total = thisMonthSpent;

  const tabTitle =
    tab === "chat"
      ? "나의 AI 챗가계부"
      : tab === "input"
        ? "직접 입력"
        : tab === "monthly"
          ? monthlyKind === "income"
            ? "월별 수입"
            : monthlyKind === "result"
              ? "월별 결과"
              : "월별 지출"
          : tab === "average"
            ? "월 평균 지출"
            : tab === "calendar"
              ? "달력"
              : "카테고리별 지출";

  async function saveManualExpense(payload: {
    date: string;
    amount: number;
    description: string;
    category: string;
    subcategory: string;
  }) {
    setManualSaveBusy(true);
    setExpenseError(null);
    const saved = await saveExpense(payload);
    setManualSaveBusy(false);
    if (saved === "declined") return false;
    if (!saved) {
      window.alert("저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
      return false;
    }
    setTab("chat");
    pushAssistant(
      formatSavedReply({
        date: saved.date,
        amount: saved.amount,
        description: saved.description,
        category: saved.category ?? payload.category,
        subcategory: saved.subcategory ?? payload.subcategory,
      }),
    );
    return true;
  }

  if (authLoading) {
  return (
      <div className="flex min-h-[100dvh] flex-1 items-center justify-center bg-[#f5f5f7] text-[14px] text-[#86868b]">
        불러오는 중...
      </div>
    );
  }

  if (!user) {
    return <LoginForm />;
  }

  if (!appLockChecked) {
    return (
      <div className="flex min-h-[100dvh] flex-1 items-center justify-center bg-[#f5f5f7] text-[14px] text-[#86868b]">
        불러오는 중...
      </div>
    );
  }

  if (appLockMode) {
    return (
      <AppLockScreen
        mode={appLockMode}
        onUnlocked={() => setAppLockMode(null)}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#f5f5f7]">
      {/* PWA/모바일: 화면 높이를 고정해 하단 전송·탭이 잘리지 않게 함 */}
      <div className="mx-auto flex h-dvh max-h-dvh w-full max-w-md flex-col overflow-hidden pt-[env(safe-area-inset-top)]">
        {/* 상단 제목 + 메뉴 */}
        <header className="relative shrink-0 border-b border-black/5 bg-white px-5 py-3 sm:py-4">
          <h1 className="text-center text-[17px] font-semibold tracking-tight text-[#1d1d1f]">
            {tabTitle}
          </h1>
          <div className="absolute right-3 top-1/2 -translate-y-1/2">
            <AppMenu
              expenses={occurredExpenses}
              onOpenCategoryEditor={() => setCategoryEditorOpen(true)}
              onOpenRecurring={() => void openRecurringSheet()}
              onOpenRecurringIncome={() => void openRecurringIncomeSheet()}
              onOpenBudget={() => {
                setBudgetListOpen(true);
                void refreshBudgets();
              }}
              onOpenBankBalance={() => setBankBalanceOpen(true)}
              onOpenInstallHelp={() => setInstallHelpOpen(true)}
              onOpenChatCleanup={() => setChatCleanupOpen(true)}
              onOpenChatNotice={() => {
                setTab("chat");
                setChatSelectMode(false);
                setChatNoticeShowRequestId((n) => n + 1);
              }}
              onOpenAppLock={() => setAppLockMode("setup")}
              onOpenChange={setAppMenuOpen}
              accountEmail={user.email}
              onSignOut={() => {
                lockAppNow();
                void signOut();
              }}
            />
          </div>
        </header>

        {categoryLoadError && (
          <p className="bg-[#fff4e5] px-4 py-2 text-center text-[12px] text-[#8a6116]">
            카테고리 DB 연결 확인: {categoryLoadError}
            {" · "}
            SQL로 category_items 테이블을 만들어 주세요.
          </p>
        )}

        {tab === "chat" && (
          <>
        {/* 지출 합계 + 지출 내역 (목록은 시트에서) */}
        <section className="shrink-0 border-b border-[#9ec0e8] bg-[#d4e8ff] px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex min-w-0 items-baseline gap-2">
              <p className="text-[12px] font-medium text-[#4a6a8a]">
                {currentMonth
                  ? `${formatMonthLabel(currentMonth)} 지출`
                  : "지출 내역"}
              </p>
              <p className="text-[12px] tabular-nums text-[#1d1d1f] [font-feature-settings:'zero'_0]">
                합계 {formatAmount(total)}
                <span className="ml-0.5 text-[#86868b]">원</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPurchaseSheetOpen(true);
                // 열 때 예정일 지난 수동 정기 건에 [정기] 태깅
                void (async () => {
                  const applied = await applyDueRecurringExpenses(
                    currentMonth || koreaToday().slice(0, 7),
                  );
                  if (applied.error) setRecurringError(applied.error);
                  await loadExpenses();
                })();
              }}
              className="shrink-0 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
            >
              지출 내역
            </button>
          </div>
          {thisMonthBudget !== null && !loadingExpenses && !expenseError && (
            <BudgetStatus
              spent={thisMonthSpent}
              budget={thisMonthBudget}
              alertPercent={budgetAlertPercent}
              onEdit={() => setBudgetEditMonth(currentMonth)}
            />
          )}
          {expenseError && (
            <p className="mt-1.5 px-0.5 text-[12px] text-red-600">{expenseError}</p>
          )}
        </section>

        {/* 환영 안내: 대화창 위 (터치 또는 5초 후 사라짐) */}
        {showWelcomeTip && !chatSelectMode && (
          <div
            className="shrink-0 border-b border-[#e8a090] bg-[#ffc9b8] px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <p className="whitespace-pre-wrap text-[15px] leading-[22px] text-[#8a3a28]">
              {WELCOME_MESSAGE.content}
            </p>
          </div>
        )}

        {/* 대화 영역 */}
        <div
          ref={chatScrollRef}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
        >
          <ChatNoticeBanner
            active={!chatSelectMode}
            showRequestId={chatNoticeShowRequestId}
          />
          {chatSelectMode && (
            <p className="mb-3 text-center text-[12px] text-[#86868b]">
              지울 대화를 선택한 뒤 아래 「선택 삭제」를 누르세요. (안내 문구는
              유지됩니다)
            </p>
          )}
          <ul
            className={`flex flex-col gap-3 ${
              contextMessageId ? "pb-20" : ""
            }`}
          >
            {messages.map((message) => {
              // 환영 안내는 대화창 위 배너로만 표시
              if (message.id === "welcome") {
                return null;
              }
              const selectable =
                chatSelectMode && message.id !== "welcome";
              const selected = selectedChatIds.includes(message.id);
              const showActions =
                !chatSelectMode &&
                !editingMessageId &&
                contextMessageId === message.id &&
                message.id !== "welcome";
              // expenseId가 없더라도 「저장했어요」 안내면 저장된 지출로 본다
              const isSavedExpenseChat =
                Boolean(message.expenseId) ||
                (message.role === "assistant" &&
                  message.content.includes("저장했어요"));
              const isEditing =
                !chatSelectMode && editingMessageId === message.id;
              const bubbleClass = `whitespace-pre-wrap break-words rounded-2xl px-3.5 py-1 text-left text-[15px] leading-[20px] transition-shadow select-none ${
                message.id === "welcome"
                  ? "w-full max-w-full border border-black/5 bg-[#fff8e8] text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-opacity duration-500"
                  : "max-w-[85%]"
              } ${
                message.id === "welcome"
                  ? ""
                  : message.role === "user"
                    ? "rounded-br-md bg-[#FEE500] text-[#191919]"
                    : "rounded-bl-md bg-white text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
              } ${selectable ? "cursor-pointer" : ""} ${
                selected || showActions || isEditing
                  ? "ring-2 ring-[#1d1d1f] ring-offset-2 ring-offset-[#f5f5f7]"
                  : ""
              }`;

              return (
                <li
                  key={message.id}
                  data-chat-message-id={message.id}
                  data-chat-context={
                    showActions || isEditing ? "1" : undefined
                  }
                  className={`flex flex-col gap-1.5 ${
                    message.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  {selectable ? (
                    <button
                      type="button"
                      onClick={() => toggleChatSelect(message.id)}
                      className={bubbleClass}
                    >
                      <span className="mb-1 block text-[11px] text-[#86868b]">
                        {selected ? "선택됨" : "탭하여 선택"}
                      </span>
                      {message.content}
                    </button>
                  ) : isEditing ? (
                    <div
                      className={`w-full max-w-[85%] rounded-2xl px-3 py-2.5 ${
                        message.role === "user"
                          ? "rounded-br-md bg-[#FEE500]"
                          : "rounded-bl-md bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                      } ring-2 ring-[#1d1d1f] ring-offset-2 ring-offset-[#f5f5f7]`}
                    >
                      <NoAutofillTextarea
                        name="chat-edit-draft"
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        rows={3}
                        autoFocus
                        className="w-full resize-y rounded-xl bg-white/80 px-2.5 py-2 text-[15px] leading-relaxed text-[#1d1d1f] outline-none"
                      />
                      <div className="mt-2 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={cancelEditChat}
                          className="rounded-full bg-black/5 px-3.5 py-1.5 text-[13px] font-medium text-[#1d1d1f]"
                        >
                          취소
                        </button>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => void saveEditChat()}
                          className="rounded-full bg-[#1d1d1f] px-3.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-40"
                        >
                          {sending ? "저장 중..." : "저장"}
                        </button>
          </div>
                    </div>
                  ) : (
                    <div
                      role="presentation"
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        startLongPress(message.id, e.clientX, e.clientY);
                      }}
                      onPointerMove={(e) =>
                        onLongPressMove(e.clientX, e.clientY)
                      }
                      onPointerUp={clearLongPressTimer}
                      onPointerCancel={clearLongPressTimer}
                      onContextMenu={(e) => {
                        if (
                          message.id === "welcome" ||
                          sending ||
                          editingMessageId
                        ) {
                          return;
                        }
                        e.preventDefault();
                        clearLongPressTimer();
                        setContextMessageId(message.id);
                      }}
                      className={bubbleClass}
                    >
                      <span
                        className={
                          message.id === "welcome"
                            ? "text-[13px] leading-[20px] text-[#6e6e73]"
                            : undefined
                        }
                      >
                        {message.content}
                      </span>
                    </div>
                  )}
                  {showActions && (
                    <div className="flex flex-wrap gap-2">
                      {/* 저장된 지출 안내는 복사·수정 없이 삭제만 */}
                      {!isSavedExpenseChat && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void copyChatMessage(
                                message.id,
                                message.content,
                              )
                            }
                            className="rounded-full bg-[#5856d6] px-3.5 py-1.5 text-[13px] font-medium text-white shadow-[0_2px_8px_rgba(0,0,0,0.12)]"
                          >
                            {copiedMessageId === message.id
                              ? "복사됨"
                              : "복사"}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              beginEditChat(message.id, message.content)
                            }
                            className="rounded-full bg-[#1d1d1f] px-3.5 py-1.5 text-[13px] font-medium text-white shadow-[0_2px_8px_rgba(0,0,0,0.12)]"
                          >
                            수정
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteOneChat(message.id)}
                        className="rounded-full bg-[#ff3b30] px-3.5 py-1.5 text-[13px] font-medium text-white shadow-[0_2px_8px_rgba(0,0,0,0.12)]"
                      >
                        삭제
                      </button>
                    </div>
                  )}
                </li>
              );
            })}

            {sending && !chatSelectMode && (
              <li className="flex justify-start">
                <div className="w-full max-w-full rounded-2xl rounded-bl-md bg-white px-3.5 py-1 text-[14px] text-[#86868b] shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                  {sendingStatusText}
                </div>
              </li>
            )}
          </ul>
          <div ref={messagesEndRef} />
        </div>

        {/* 하단 입력 — 좁은 화면에서도 전송이 한 줄에 보이도록 */}
        <div className="shrink-0 border-t border-black/5 bg-white px-2 pt-1.5 sm:px-3">
          {chatSelectMode ? (
            <div className="flex gap-2 pb-1.5">
              <button
                type="button"
                onClick={() => {
                  setChatSelectMode(false);
                  setSelectedChatIds([]);
                }}
                className="flex-1 rounded-2xl bg-[#f5f5f7] py-2 text-[13px] font-medium text-[#1d1d1f]"
              >
                취소
              </button>
              <button
                type="button"
                disabled={selectedChatIds.length === 0}
                onClick={deleteSelectedChat}
                className="flex-1 rounded-2xl bg-[#1d1d1f] py-2 text-[13px] font-medium text-white disabled:opacity-35"
              >
                선택 삭제
                {selectedChatIds.length > 0
                  ? ` (${selectedChatIds.length})`
                  : ""}
              </button>
            </div>
          ) : (
            <>
              {chatError && (
                <p className="mb-1 px-1 text-[12px] text-red-600">
                  {chatError}
                </p>
              )}
              <form
                autoComplete="off"
                data-form-type="other"
                onSubmit={(e) => {
                  e.preventDefault();
                  forceDismissKeyboard();
                  void handleSend(e);
                }}
                className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-1.5 pb-1.5"
              >
                <AutofillDecoys />
                {/* 포커스 이동용 — 키보드 내리기 */}
                <button
                  ref={keyboardDismissRef}
                  type="button"
                  tabIndex={-1}
                  aria-hidden
                  className="pointer-events-none fixed h-px w-px opacity-0"
                />
                <VoiceMicButton
                  disabled={sending}
                  onError={(message) => setChatError(message)}
                  onTranscript={(text) => {
                    setChatError(null);
                    const trimmed = text.trim();
                    // 음성 「전송」→ 입력칸 내용을 보내기(저장 확인 중이면 긍정 답도 동일)
                    if (isSendCommand(trimmed)) {
                      const payload = input.trim();
                      if (!payload) {
                        setChatError(
                          "보낼 내용이 없어요. 먼저 말하거나 입력한 뒤 「전송」해 주세요.",
                        );
                        return;
                      }
                      forceDismissKeyboard();
                      void handleSend(undefined, payload);
                      return;
                    }
                    // 저장할까요? 단계에서 응/저장 등이면 바로 전송
                    if (
                      (pendingPhase === "confirm" ||
                        pendingPhase === "await_stats_confirm") &&
                      isAffirmative(trimmed)
                    ) {
                      forceDismissKeyboard();
                      void handleSend(undefined, trimmed);
                      return;
                    }
                    setInput(trimmed);
                    inputRef.current?.focus();
                  }}
                />
                <NoAutofillTextarea
                  ref={inputRef}
                  name="account-book-chat-message"
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="예:오늘 커피 5000원"
                  disabled={sending}
                  enterKeyHint="send"
                  inputMode="text"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      forceDismissKeyboard();
                      void handleSend();
                    }
                  }}
                  className="min-h-9 max-h-24 min-w-0 w-full resize-none rounded-2xl bg-[#f5f5f7] px-3 py-1.5 text-[14px] text-[#1d1d1f] outline-none placeholder:text-[#86868b] focus:bg-[#ebebed] disabled:opacity-60 sm:px-4"
                />
          <button
                  type="button"
                  disabled={sending || !input.trim()}
                  onPointerDown={(e) => {
                    // iOS: 손가락이 닿는 순간(click 전)에 키보드를 내려야 함
                    e.preventDefault();
                    forceDismissKeyboard();
                  }}
                  onPointerUp={(e) => {
                    e.preventDefault();
                    if (sending || !input.trim()) return;
                    forceDismissKeyboard();
                    void handleSend();
                  }}
                  className="min-h-9 shrink-0 rounded-2xl bg-[#1d1d1f] px-3 py-1.5 text-[13px] font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-35 sm:px-4"
                >
                  전송
          </button>
        </form>
            </>
          )}
        </div>
          </>
        )}

        {tab === "input" && (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ManualExpenseForm
              categoryTree={categoryTree}
              todayMax={todayMax}
              busy={manualSaveBusy}
              hideNativeDate={appMenuOpen}
              onSave={saveManualExpense}
            />
          </div>
        )}

        {tab === "monthly" && (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            <div className="mb-3 flex rounded-xl bg-[#ebebed] p-1">
              <button
                type="button"
                onClick={() => {
                  setMonthlyKind("expense");
                  setMonthlyDetail(null);
                }}
                className={`flex-1 rounded-lg py-2 text-[13px] font-medium transition ${
                  monthlyKind === "expense"
                    ? "bg-white text-[#1d1d1f] shadow-sm"
                    : "text-[#86868b]"
                }`}
              >
                지출
              </button>
              <button
                type="button"
                onClick={() => {
                  setMonthlyKind("income");
                  setMonthlyDetail(null);
                }}
                className={`flex-1 rounded-lg py-2 text-[13px] font-medium transition ${
                  monthlyKind === "income"
                    ? "bg-white text-[#1d1d1f] shadow-sm"
                    : "text-[#86868b]"
                }`}
              >
                수입
              </button>
              <button
                type="button"
                onClick={() => {
                  setMonthlyKind("result");
                  setMonthlyDetail(null);
                }}
                className={`flex-1 rounded-lg py-2 text-[13px] font-medium transition ${
                  monthlyKind === "result"
                    ? "bg-white text-[#1d1d1f] shadow-sm"
                    : "text-[#86868b]"
                }`}
              >
                결과
              </button>
            </div>
            {monthlyKind === "result" ? (
              loadingExpenses ? (
                <p className="rounded-2xl bg-white px-4 py-8 text-center text-[14px] text-[#86868b]">
                  불러오는 중...
                </p>
              ) : (
                <MonthIncomeExpenseSheet
                  variant="inline"
                  month={currentMonth}
                  income={thisMonthIncome}
                  expense={thisMonthSpent}
                  totalIncome={totalIncomeAll}
                  totalExpense={totalExpenseAll}
                  estimatedBalance={
                    balanceSnapshot
                      ? estimateBalance(balanceSnapshot, occurredExpenses)
                      : null
                  }
                  onOpenBalance={() => setBankBalanceOpen(true)}
                />
              )
            ) : loadingExpenses ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-[14px] text-[#86868b]">
                불러오는 중...
              </p>
            ) : monthlyTabRows.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-[14px] text-[#86868b]">
                {monthlyKind === "income"
                  ? "아직 집계할 수입이 없습니다."
                  : "아직 집계할 내역이 없습니다."}
              </p>
            ) : (
              <div className="space-y-3">
                <p className="px-1 text-[13px] font-medium text-[#86868b]">
                  {monthlyKind === "income" ? "월별 총 수입" : "월별 총 지출"}
                </p>
                {!appMenuOpen && (
                  <MonthlyBarChart
                    data={monthlyTabRows}
                    currentMonth={currentMonth}
                    tone={monthlyKind === "expense" ? "expense" : "income"}
                  />
                )}
                <ul className="space-y-2">
                  {monthlyTabRows.map((row) => (
                    <li key={row.month}>
                      <button
                        type="button"
                        onClick={() =>
                          setMonthlyDetail({
                            month: row.month,
                            kind:
                              monthlyKind === "income" ? "income" : "expense",
                          })
                        }
                        className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                      >
                        <p className="text-[15px] font-medium text-[#1d1d1f]">
                          {formatMonthLabel(row.month)}
                        </p>
                        <p className="text-[16px] font-medium tabular-nums text-[#1d1d1f] [font-feature-settings:'zero'_0]">
                          {formatAmount(row.total)}
                          <span className="ml-0.5 text-[12px] font-normal text-[#86868b]">
                            원
                          </span>
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {tab === "category" && (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {loadingExpenses ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-[14px] text-[#86868b]">
                불러오는 중...
              </p>
            ) : availableMonths.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-[14px] text-[#86868b]">
                아직 집계할 내역이 없습니다.
              </p>
            ) : (
              <div className="space-y-3">
                <label className="block">
                  <span className="mb-1.5 block px-1 text-[13px] text-[#86868b]">
                    조회 월
                  </span>
                  <select
                    value={reportMonth}
                    onChange={(e) => setReportMonth(e.target.value)}
                    className={fieldClassName}
                  >
                    {availableMonths.map((month) => (
                      <option key={month} value={month}>
                        {formatMonthLabel(month)}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-baseline justify-between px-1">
                  <p className="text-[13px] text-[#86868b]">이번 달 합계</p>
                  <p className="text-[15px] tabular-nums text-[#1d1d1f] [font-feature-settings:'zero'_0]">
                    {formatAmount(categoryMonthTotal)}
                    <span className="ml-0.5 text-[12px] text-[#86868b]">원</span>
            </p>
          </div>

                {categoryTotals.length === 0 ? (
                  <p className="rounded-2xl bg-white px-4 py-8 text-center text-[14px] text-[#86868b]">
                    이 달 내역이 없습니다.
            </p>
          ) : (
                  <>
                    <p className="px-1 text-[13px] font-medium text-[#86868b]">
                      카테고리 비율
                    </p>
                    {!appMenuOpen && (
                      <CategoryPieChart data={categoryTotals} />
                    )}
                    <ul className="space-y-1">
                      {categoryTotals.map((row) => {
                        const open = expandedCategory === row.category;
                        const pct =
                          categoryMonthTotal > 0
                            ? ((row.total / categoryMonthTotal) * 100).toFixed(1)
                            : "0.0";
                        return (
                          <li
                            key={row.category}
                            className="rounded-xl bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedCategory(open ? null : row.category)
                              }
                              className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left"
                            >
                              <p className="text-[14px] font-medium text-[#1d1d1f]">
                                {row.category}
                                <span className="ml-1.5 text-[11px] font-normal text-[#86868b]">
                                  {open ? "접기" : "소분류"}
                                </span>
                              </p>
                              <p className="text-[14px] font-medium tabular-nums text-[#1d1d1f] [font-feature-settings:'zero'_0]">
                                {formatAmount(row.total)}
                                <span className="ml-0.5 text-[11px] font-normal text-[#86868b]">
                                  원({pct}%)
                                </span>
                              </p>
                            </button>
                            {open && (
                              <ul className="space-y-0.5 border-t border-black/5 px-3 py-1.5">
                                {(categorySubTotals.length > 0
                                  ? categorySubTotals
                                  : summarizeBySubcategory(
                                      occurredExpenses,
                                      reportMonth,
                                      row.category,
                                    )
                                ).map((sub) => {
                                  const subPct =
                                    categoryMonthTotal > 0
                                      ? (
                                          (sub.total / categoryMonthTotal) *
                                          100
                                        ).toFixed(1)
                                      : "0.0";
                                  return (
                                  <li
                                    key={sub.subcategory}
                                    className="flex items-center justify-between gap-3 py-1"
                                  >
                                    <p className="text-[12px] text-[#6e6e73]">
                                      {sub.subcategory}
                                    </p>
                                    <p className="text-[13px] tabular-nums text-[#1d1d1f] [font-feature-settings:'zero'_0]">
                                      {formatAmount(sub.total)}
                                      <span className="ml-0.5 text-[10px] text-[#86868b]">
                                        원({subPct}%)
                                      </span>
                                    </p>
                                  </li>
                                  );
                                })}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
    </div>
            )}
          </div>
        )}

        {tab === "average" && (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {loadingExpenses ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-[14px] text-[#86868b]">
                불러오는 중...
              </p>
            ) : monthlyAverage.monthCount === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-[14px] text-[#86868b]">
                아직 집계할 내역이 없습니다.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="rounded-2xl bg-white px-4 py-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                  <p className="text-[13px] text-[#86868b]">
                    월 평균 지출 ({monthlyAverage.monthCount}개월)
                  </p>
                  <p className="mt-1 text-[28px] font-semibold tabular-nums tracking-tight text-[#1d1d1f] [font-feature-settings:'zero'_0]">
                    {formatAmount(monthlyAverage.average)}
                    <span className="ml-1 text-[14px] font-normal text-[#86868b]">
                      원
                    </span>
                  </p>
                  <p className="mt-2 text-[12px] leading-relaxed text-[#86868b]">
                    내역이 있는 달의 지출 합계를 달 수로 나눈 값입니다. 수입은
                    제외합니다.
                  </p>
                </div>
                <p className="px-1 text-[13px] font-medium text-[#86868b]">
                  대분류 월 평균
                </p>
                <ul className="space-y-1">
                  {categoryMonthlyAverage.categories.map((row) => {
                    const pct =
                      monthlyAverage.average > 0
                        ? ((row.average / monthlyAverage.average) * 100).toFixed(
                            1,
                          )
                        : "0.0";
                    return (
                      <li
                        key={row.category}
                        className="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                      >
                        <p className="text-[14px] font-medium text-[#1d1d1f]">
                          {row.category}
                        </p>
                        <p className="text-[14px] tabular-nums text-[#1d1d1f] [font-feature-settings:'zero'_0]">
                          {formatAmount(row.average)}
                          <span className="ml-0.5 text-[11px] text-[#86868b]">
                            원({pct}%)
                          </span>
                        </p>
                      </li>
                    );
                  })}
                </ul>
                <p className="px-1 text-[13px] font-medium text-[#86868b]">
                  월별 지출 (참고)
                </p>
                <ul className="space-y-1">
                  {monthlyAverage.months.map((row) => (
                    <li
                      key={row.month}
                      className="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    >
                      <p className="text-[14px] font-medium text-[#1d1d1f]">
                        {formatMonthLabel(row.month)}
                      </p>
                      <p className="text-[14px] tabular-nums text-[#1d1d1f] [font-feature-settings:'zero'_0]">
                        {formatAmount(row.total)}
                        <span className="ml-0.5 text-[11px] text-[#86868b]">
                          원
                        </span>
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {tab === "calendar" && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {!calendarMonth ? (
              <p className="px-4 py-8 text-center text-[14px] text-[#86868b]">
                불러오는 중...
              </p>
            ) : (
              <CalendarMonthView
                monthKey={calendarMonth}
                items={occurredExpenses}
                todayMax={todayMax}
                fixedMaxDate={recurringReflectDate || todayMax}
                onMonthChange={setCalendarMonth}
                onSaveItem={async (input) => {
                  const fixed = isRecurringExpenseDescription(input.description);
                  const maxDate = fixed
                    ? recurringReflectDate || todayMax
                    : todayMax;
                  const result = await saveCalendarLinkedExpense({
                    expenseId: input.id,
                    date: input.date,
                    amount: input.amount,
                    description: input.description,
                    originalDate: input.originalDate,
                    maxDate,
                    scope: input.scope,
                  });
                  if (result.error) return result.error;
                  await loadExpenses();
                  await refreshRecurring();
                  return null;
                }}
                onCopyItem={async (input) => {
                  // 고정 표시를 뺀 일반 내역으로 저장합니다.
                  const baseDescription =
                    stripRecurringMarker(input.description) || input.description;
                  // 화면에는 이름만 보이고, 자동 반영이 복사본을 지우지 않게 표시합니다.
                  const description = `[복사] ${baseDescription}`;
                  const { data, error } = await supabase
                    .from("expenses")
                    .insert({
                      date: input.date,
                      amount: input.amount,
                      description,
                      category: input.category,
                      subcategory: input.subcategory,
                    })
                    .select(
                      "id, created_at, date, amount, description, category, subcategory",
                    )
                    .single();
                  if (error) return error.message;
                  const saved = data as Expense;
                  setExpenses((prev) => [saved, ...prev]);
                  // 다른 날짜 저장과 같이 채팅창에도 남깁니다.
                  setMessages((prev) => [
                    ...prev,
                    {
                      id: createMessageId(),
                      role: "assistant",
                      content: formatSavedReply({
                        date: saved.date,
                        amount: saved.amount,
                        description: saved.description,
                        category: saved.category ?? "기타",
                        subcategory: saved.subcategory ?? "기타",
                      }),
                      expenseId: saved.id,
                    },
                  ]);
                  return null;
                }}
                onDeleteItem={async (item) => {
                  const row = expenses.find((expense) => expense.id === item.id);
                  if (!row) return "내역을 찾지 못했습니다.";
                  return handleDelete(row);
                }}
              />
            )}
          </div>
        )}

        {/* 하단 메뉴 */}
        <nav className="shrink-0 border-t border-black/5 bg-white px-1 pb-[max(0.4025rem,env(safe-area-inset-bottom))] pt-[0.2875rem]">
          <div className="grid grid-cols-6 gap-0.5">
            {(
              [
                { id: "chat", label: "채팅" },
                { id: "input", label: "입력" },
                { id: "monthly", label: "월별" },
                { id: "category", label: "분류" },
                { id: "average", label: "평균" },
                { id: "calendar", label: "달력" },
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`rounded-xl px-1 py-[0.43125rem] text-[13px] font-medium transition-colors sm:text-[14px] ${
                    active
                      ? "bg-[#1d1d1f] text-white"
                      : "bg-transparent text-[#86868b]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      <CategoryEditor
        open={categoryEditorOpen}
        rows={categoryRows}
        tree={categoryTree}
        onClose={() => setCategoryEditorOpen(false)}
        onChanged={refreshCategories}
      />

      <InstallHelp
        open={installHelpOpen}
        onClose={() => setInstallHelpOpen(false)}
      />

      <BankBalanceSheet
        open={bankBalanceOpen}
        onClose={() => setBankBalanceOpen(false)}
        expenses={occurredExpenses}
        onSnapshotChange={setBalanceSnapshot}
      />

      {budgetListOpen && (
        <BudgetList
          rows={budgets}
          currentMonth={currentMonth}
          alertPercent={budgetAlertPercent}
          loading={budgetLoading && budgets.length === 0}
          error={budgetError}
          onClose={() => setBudgetListOpen(false)}
          onSelect={(month) => setBudgetEditMonth(month)}
          onAdd={(month) => setBudgetEditMonth(month)}
          onAlertPercentChange={(percent) =>
            setBudgetAlertPercent(saveBudgetAlertPercent(percent))
          }
        />
      )}

      {budgetEditMonth && (
        <BudgetEditor
          key={budgetEditMonth}
          month={budgetEditMonth}
          currentAmount={
            budgets.find((row) => row.month === budgetEditMonth)?.amount ?? null
          }
          onClose={() => setBudgetEditMonth(null)}
          onSave={async (amount) => {
            const result = await saveMonthlyBudget(budgetEditMonth, amount);
            if (result.error) return `저장하지 못했어요. (${result.error})`;
            await refreshBudgets();
            return null;
          }}
          onClear={async () => {
            const result = await clearMonthlyBudget(budgetEditMonth);
            if (result.error) return `삭제하지 못했어요. (${result.error})`;
            await refreshBudgets();
            return null;
          }}
        />
      )}

      <SaveExpenseToDateDialog
        open={saveToDateItem !== null}
        description={saveToDateItem?.description ?? ""}
        dateValue={saveToDateValue}
        amountValue={saveToDateAmount}
        busy={saveToDateBusy}
        onDateChange={setSaveToDateValue}
        onAmountChange={setSaveToDateAmount}
        onClose={() => {
          if (!saveToDateBusy) setSaveToDateItem(null);
        }}
        onSave={() => void confirmSaveToDate()}
      />

      <PurchaseHistorySheet
        open={purchaseSheetOpen || monthlyDetail !== null}
        items={monthlyDetail ? monthlyDetailItems : thisMonthExpenses}
        title={
          monthlyDetail
            ? `${formatMonthLabel(monthlyDetail.month)} ${
                monthlyDetail.kind === "income" ? "수입" : "지출"
              } 내역`
            : "지출 내역"
        }
        emptyLabel={
          monthlyDetail
            ? monthlyDetail.kind === "income"
              ? "이 달 저장된 수입이 없습니다."
              : "이 달 저장된 지출이 없습니다."
            : "이번 달 저장된 내역이 없습니다."
        }
        formatAmount={formatAmount}
        formatCategoryLabel={formatCategoryLabel}
        selectedId={selectedId}
        editingId={editingId}
        onClose={() => {
          setPurchaseSheetOpen(false);
          setMonthlyDetail(null);
          cancelEdit();
          setSelectedId(null);
        }}
        onSelectItem={(item) => toggleSelect(item.id)}
        renderActions={(item) => {
          const isBusy = busyId === item.id;
          return (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => openSaveToDate(item as Expense)}
                disabled={isBusy || busyId !== null}
                className="rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#5856d6] disabled:opacity-40"
              >
                다른 날짜
              </button>
              <button
                type="button"
                onClick={() => startEdit(item as Expense)}
                disabled={isBusy || busyId !== null}
                className="rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#1d1d1f] disabled:opacity-40"
              >
                수정
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(item as Expense)}
                disabled={isBusy || busyId !== null}
                className="rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#b42318] disabled:opacity-40"
              >
                {isBusy ? "삭제 중..." : "삭제"}
              </button>
            </div>
          );
        }}
        renderEditForm={() => {
          if (!editForm) return null;
          const isBusy = busyId === editingId;
          return (
            <div className="relative space-y-2">
              <AutofillDecoys />
              <NoAutofillInput
                type="date"
                name="expense-edit-date"
                value={editForm.date}
                max={todayMax || undefined}
                onChange={(e) =>
                  setEditForm({ ...editForm, date: e.target.value })
                }
                className={fieldClassName}
                disabled={!!isBusy}
                lang="ko-KR"
              />
              <NoAutofillInput
                type="number"
                inputMode="numeric"
                name="expense-edit-amount"
                min="1"
                value={editForm.amount}
                onChange={(e) =>
                  setEditForm({ ...editForm, amount: e.target.value })
                }
                className={`${fieldClassName} tabular-nums [font-feature-settings:'zero'_0]`}
                disabled={!!isBusy}
                placeholder="금액"
              />
              <NoAutofillInput
                type="text"
                name="expense-edit-description"
                value={editForm.description}
                onChange={(e) =>
                  setEditForm({
                    ...editForm,
                    description: e.target.value,
                  })
                }
                className={fieldClassName}
                disabled={!!isBusy}
                placeholder="내용"
              />
              <select
                autoComplete="off"
                value={editForm.category}
                onChange={(e) =>
                  updateEditCategory(e.target.value as Category)
                }
                className={fieldClassName}
                disabled={!!isBusy}
              >
                {categoryOptions.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
              <select
                autoComplete="off"
                value={editForm.subcategory}
                onChange={(e) =>
                  setEditForm({
                    ...editForm,
                    subcategory: e.target.value,
                  })
                }
                className={fieldClassName}
                disabled={!!isBusy}
              >
                {(categoryTree[editForm.category] ?? ["기타"]).map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    editingId != null ? void handleUpdate(editingId) : undefined
                  }
                  disabled={!!isBusy || editingId == null}
                  className="flex-1 rounded-xl bg-[#1d1d1f] px-3 py-2 text-[13px] font-medium text-white disabled:opacity-40"
                >
                  {isBusy ? "저장 중..." : "저장"}
                </button>
                <button
                  type="button"
                  onClick={cancelEdit}
                  disabled={!!isBusy}
                  className="flex-1 rounded-xl bg-[#f5f5f7] px-3 py-2 text-[13px] font-medium text-[#1d1d1f] disabled:opacity-40"
                >
                  취소
                </button>
              </div>
            </div>
          );
        }}
      />

      <ChatCleanupMenu
        open={chatCleanupOpen}
        onClose={() => setChatCleanupOpen(false)}
        onClearAll={() => clearAllChat()}
        onStartSelect={() => startChatSelectCleanup(false)}
      />

      <RecurringExpenseSheet
        open={recurringOpen}
        mode="expense"
        rows={recurringRows}
        categoryTree={categoryTree}
        loading={recurringLoading}
        error={recurringError}
        busy={recurringBusy}
        onClose={() => setRecurringOpen(false)}
        onSave={async (input) => {
          setRecurringBusy(true);
          const monthKey = currentMonth || koreaToday().slice(0, 7);
          let result: { error: string | null };

          if (input.id != null && input.editScope === "this-only") {
            result = await saveRecurringThisMonthOnly({
              id: input.id,
              description: input.description,
              amount: input.amount,
              category: input.category,
              subcategory: input.subcategory,
              start_date: input.start_date,
              monthKey,
            });
          } else if (input.id != null && input.editScope === "this-and-future") {
            result = await saveRecurringThisAndFuture({
              id: input.id,
              description: input.description,
              amount: input.amount,
              category: input.category,
              subcategory: input.subcategory,
              interval_months: input.interval_months,
              start_date: input.start_date,
              monthKey,
            });
          } else {
            result = await saveRecurringExpense(input);
          }

          if (!result.error) {
            const applied = await applyDueRecurringExpenses(monthKey);
            if (applied.error) setRecurringError(applied.error);
            await refreshRecurring();
            await loadExpenses();
          }
          setRecurringBusy(false);
          return result.error;
        }}
        onDelete={async (id) => {
          setRecurringBusy(true);
          const result = await deleteRecurringExpense(id);
          if (!result.error) await refreshRecurring();
          setRecurringBusy(false);
          return result.error;
        }}
      />

      <RecurringExpenseSheet
        open={recurringIncomeOpen}
        mode="income"
        rows={recurringRows}
        categoryTree={categoryTree}
        categoryRows={categoryRows}
        loading={recurringLoading}
        error={recurringError}
        busy={recurringBusy}
        onClose={() => setRecurringIncomeOpen(false)}
        onCategoriesChanged={refreshCategories}
        onSave={async (input) => {
          setRecurringBusy(true);
          const monthKey = currentMonth || koreaToday().slice(0, 7);
          const withCategory = {
            ...input,
            category: FIXED_INCOME_CATEGORY,
          };
          let result: { error: string | null };

          if (input.id != null && input.editScope === "this-only") {
            result = await saveRecurringThisMonthOnly({
              id: input.id,
              description: withCategory.description,
              amount: withCategory.amount,
              category: withCategory.category,
              subcategory: withCategory.subcategory,
              start_date: withCategory.start_date,
              monthKey,
            });
          } else if (input.id != null && input.editScope === "this-and-future") {
            result = await saveRecurringThisAndFuture({
              id: input.id,
              description: withCategory.description,
              amount: withCategory.amount,
              category: withCategory.category,
              subcategory: withCategory.subcategory,
              interval_months: withCategory.interval_months,
              start_date: withCategory.start_date,
              monthKey,
            });
          } else {
            result = await saveRecurringExpense(withCategory);
          }

          if (!result.error) {
            const applied = await applyDueRecurringExpenses(monthKey);
            if (applied.error) setRecurringError(applied.error);
            await refreshRecurring();
            await loadExpenses();
          }
          setRecurringBusy(false);
          return result.error;
        }}
        onDelete={async (id) => {
          setRecurringBusy(true);
          const result = await deleteRecurringExpense(id);
          if (!result.error) await refreshRecurring();
          setRecurringBusy(false);
          return result.error;
        }}
      />
    </div>
  );
}
