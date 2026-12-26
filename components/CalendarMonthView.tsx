"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type TouchEvent,
} from "react";
import {
  AutofillDecoys,
  NoAutofillInput,
} from "@/components/NoAutofillField";
import {
  formatRecurringDisplayDescription,
  isRecurringExpenseDescription,
  recurringIdFromDescription,
  stripRecurringMarker,
} from "@/lib/date";
import { isKoreanHoliday } from "@/lib/koreanHolidays";
import { isIncomeCategory, formatMonthLabel } from "@/lib/reports";
import type { RecurringEditScope } from "@/lib/recurringStore";

export type CalendarExpenseItem = {
  id: number;
  date: string;
  amount: number;
  description: string;
  category: string | null;
  subcategory: string | null;
};

type CalendarKind =
  | "expense"
  | "fixed-expense"
  | "income"
  | "fixed-income";

const KIND_COLOR: Record<CalendarKind, string> = {
  expense: "#e53935",
  "fixed-expense": "#8d6e63",
  income: "#43a047",
  "fixed-income": "#29b6f6",
};

const KIND_LABEL: Record<CalendarKind, string> = {
  expense: "일반 지출",
  "fixed-expense": "고정 지출",
  income: "일반 수입",
  "fixed-income": "고정 수입",
};

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** 가로 스와이프로 달·일 넘김 (px). 세로 스크롤과 구분 */
const SWIPE_MIN_DX = 56;

export type CalendarEditSaveInput = {
  id: number;
  date: string;
  amount: number;
  description: string;
  originalDate: string;
  scope?: RecurringEditScope;
};

export type CalendarCopySaveInput = {
  date: string;
  amount: number;
  description: string;
  category: string;
  subcategory: string;
};

type CalendarMonthViewProps = {
  monthKey: string;
  items: CalendarExpenseItem[];
  /** 일반 내역 날짜 상한 (보통 오늘) */
  todayMax: string;
  /** 고정 내역 날짜 상한 (오전 10시 반영 기준일) */
  fixedMaxDate: string;
  onMonthChange: (monthKey: string) => void;
  onSaveItem: (input: CalendarEditSaveInput) => Promise<string | null>;
  onCopyItem: (input: CalendarCopySaveInput) => Promise<string | null>;
  /** 성공이면 null, 취소면 cancelled, 실패면 오류 문구 */
  onDeleteItem: (
    item: CalendarExpenseItem,
  ) => Promise<"cancelled" | string | null>;
};

function addMonthKey(monthKey: string, delta: number) {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** YYYY-MM-DD 에 일수 더하기 */
function addDays(date: string, delta: number) {
  const [y, m, d] = date.split("-").map(Number);
  const next = new Date(y, m - 1, d + delta);
  const yy = next.getFullYear();
  const mm = String(next.getMonth() + 1).padStart(2, "0");
  const dd = String(next.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function formatAmountShort(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

function classifyKind(item: CalendarExpenseItem): CalendarKind {
  const income = isIncomeCategory(item.category);
  const fixed = isRecurringExpenseDescription(item.description);
  if (income) return fixed ? "fixed-income" : "income";
  return fixed ? "fixed-expense" : "expense";
}

function displayName(item: CalendarExpenseItem) {
  const raw = formatRecurringDisplayDescription(item.description);
  // 표시용 [고정] 접두 제거 (본문만)
  return raw.replace(/^\[고정\]\s*/u, "").replace(/^\[정기\]\s*/u, "").trim() || raw;
}

function displayLabel(item: CalendarExpenseItem) {
  return `${displayName(item)} ${formatAmountShort(item.amount)}`;
}

function formatDayTitle(date: string) {
  const [, m, d] = date.split("-");
  return `${Number(m)}월 ${Number(d)}일`;
}

/** 한국 달력(일요일 시작) — 지출·수입을 날짜 칸에 표시 */
export function CalendarMonthView({
  monthKey,
  items,
  todayMax,
  fixedMaxDate,
  onMonthChange,
  onSaveItem,
  onCopyItem,
  onDeleteItem,
}: CalendarMonthViewProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  /** 그날 목록에서 수정·복사를 고를 항목 */
  const [actionItemId, setActionItemId] = useState<number | null>(null);
  const [editingItem, setEditingItem] = useState<CalendarExpenseItem | null>(
    null,
  );
  const [copyingItem, setCopyingItem] = useState<CalendarExpenseItem | null>(
    null,
  );
  const [copyDate, setCopyDate] = useState("");
  const [copyAmount, setCopyAmount] = useState("");
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const [editDate, setEditDate] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [deleteBusyId, setDeleteBusyId] = useState<number | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  /** 달력 찾기 화면 */
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  /** 1=다음(왼쪽 밀기), -1=이전(오른쪽 밀기) */
  const [slideDir, setSlideDir] = useState<1 | -1>(1);
  const [slideAnimKey, setSlideAnimKey] = useState(0);
  const [daySlideAnimKey, setDaySlideAnimKey] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  /** 스와이프 직후 날짜 칸 click 오발 방지 */
  const suppressClickRef = useRef(false);
  const animatingRef = useRef(false);
  /** 일 이동으로 달이 바뀔 때 selectedDate 유지 */
  const keepDayOnMonthChangeRef = useRef(false);

  useEffect(() => {
    if (keepDayOnMonthChangeRef.current) {
      keepDayOnMonthChangeRef.current = false;
      return;
    }
    setSelectedDate(null);
    setActionItemId(null);
  }, [monthKey]);

  function goMonth(delta: 1 | -1) {
    if (animatingRef.current) return;
    animatingRef.current = true;
    setSlideDir(delta);
    setSlideAnimKey((k) => k + 1);
    onMonthChange(addMonthKey(monthKey, delta));
    window.setTimeout(() => {
      animatingRef.current = false;
    }, 300);
  }

  function goDay(delta: 1 | -1) {
    if (!selectedDate || animatingRef.current) return;
    animatingRef.current = true;
    setSlideDir(delta);
    setDaySlideAnimKey((k) => k + 1);
    const next = addDays(selectedDate, delta);
    const nextMonth = next.slice(0, 7);
    if (nextMonth !== monthKey) {
      keepDayOnMonthChangeRef.current = true;
      onMonthChange(nextMonth);
    }
    setSelectedDate(next);
    setActionItemId(null);
    window.setTimeout(() => {
      animatingRef.current = false;
    }, 300);
  }

  function onSwipeTouchStart(e: TouchEvent) {
    const t = e.changedTouches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  }

  function onSwipeTouchEnd(e: TouchEvent, mode: "month" | "day") {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < SWIPE_MIN_DX) return;
    if (Math.abs(dy) > Math.abs(dx) * 0.65) return;
    suppressClickRef.current = true;
    const dir: 1 | -1 = dx < 0 ? 1 : -1;
    if (mode === "day") goDay(dir);
    else goMonth(dir);
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 350);
  }

  function onDayClick(date: string) {
    if (suppressClickRef.current) return;
    setActionItemId(null);
    setSelectedDate(date);
  }

  function showCopiedDate(nextDate: string) {
    const nextMonth = nextDate.slice(0, 7);
    if (nextMonth !== monthKey) {
      keepDayOnMonthChangeRef.current = true;
      onMonthChange(nextMonth);
    }
    setSelectedDate(nextDate);
    setActionItemId(null);
  }

  /** 확인 후 그 건만 지웁니다. 취소하면 목록을 그대로 둡니다. */
  async function deleteItem(item: CalendarExpenseItem) {
    if (deleteBusyId != null) return;
    setDeleteBusyId(item.id);
    setDeleteError(null);
    const result = await onDeleteItem(item);
    setDeleteBusyId(null);
    if (result === "cancelled") return;
    if (result) {
      setDeleteError(result);
      return;
    }
    setActionItemId(null);
  }

  function openCopy(item: CalendarExpenseItem) {
    setCopyingItem(item);
    setCopyDate(todayMax || item.date);
    setCopyAmount(String(item.amount));
    setCopyError(null);
  }

  function closeCopy() {
    if (copyBusy) return;
    setCopyingItem(null);
    setCopyError(null);
  }

  async function commitCopy() {
    if (!copyingItem) return;
    const amount = Math.round(Number(copyAmount.replace(/,/g, "")));
    if (!copyDate) {
      setCopyError("날짜를 확인해 주세요.");
      return;
    }
    if (todayMax && copyDate > todayMax) {
      setCopyError("오늘 이후 날짜로는 복사할 수 없습니다.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setCopyError("금액을 확인해 주세요.");
      return;
    }

    const description =
      stripRecurringMarker(copyingItem.description) ||
      copyingItem.description.trim();
    setCopyBusy(true);
    const error = await onCopyItem({
      date: copyDate,
      amount,
      description,
      category: copyingItem.category ?? "기타",
      subcategory: copyingItem.subcategory ?? "기타",
    });
    setCopyBusy(false);
    if (error) {
      setCopyError(error);
      return;
    }
    const nextDate = copyDate;
    setCopyingItem(null);
    setCopyError(null);
    showCopiedDate(nextDate);
  }

  function openEdit(item: CalendarExpenseItem) {
    setEditingItem(item);
    setEditDate(item.date);
    setEditAmount(String(item.amount));
    setEditError(null);
    setScopeOpen(false);
  }

  function closeEdit() {
    if (editBusy) return;
    setEditingItem(null);
    setScopeOpen(false);
    setEditError(null);
  }

  function editMaxDate(item: CalendarExpenseItem) {
    if (isRecurringExpenseDescription(item.description)) {
      return fixedMaxDate || todayMax;
    }
    return todayMax;
  }

  /** 저장 전 입력값 확인. 고정 항목은 범위 선택을 먼저 엽니다. */
  function requestSave() {
    if (!editingItem) return;
    const amount = Number(editAmount.replace(/,/g, ""));
    const maxDate = editMaxDate(editingItem);
    if (!editDate) {
      setEditError("날짜를 확인해 주세요.");
      return;
    }
    if (maxDate && editDate > maxDate) {
      setEditError("오늘 이후 날짜로는 바꿀 수 없습니다.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setEditError("금액을 확인해 주세요.");
      return;
    }
    if (
      isRecurringExpenseDescription(editingItem.description) &&
      editDate.slice(0, 7) !== editingItem.date.slice(0, 7)
    ) {
      setEditError("고정 항목의 날짜는 같은 달 안에서만 바꿀 수 있습니다.");
      return;
    }
    setEditError(null);
    if (recurringIdFromDescription(editingItem.description) != null) {
      setScopeOpen(true);
      return;
    }
    void commitSave();
  }

  async function commitSave(scope?: RecurringEditScope) {
    if (!editingItem) return;
    const amount = Math.round(Number(editAmount.replace(/,/g, "")));
    setEditBusy(true);
    const error = await onSaveItem({
      id: editingItem.id,
      date: editDate,
      amount,
      description: editingItem.description,
      originalDate: editingItem.date,
      scope,
    });
    setEditBusy(false);
    if (error) {
      setEditError(error);
      setScopeOpen(false);
      return;
    }

    const nextDate = editDate;
    setEditingItem(null);
    setScopeOpen(false);
    setEditError(null);
    // 날짜가 바뀌면 새 날짜의 목록을 보여 줍니다.
    if (selectedDate && nextDate !== selectedDate) {
      const nextMonth = nextDate.slice(0, 7);
      if (nextMonth !== monthKey) {
        keepDayOnMonthChangeRef.current = true;
        onMonthChange(nextMonth);
      }
      setSelectedDate(nextDate);
    }
  }

  const byDate = useMemo(() => {
    const map = new Map<string, CalendarExpenseItem[]>();
    for (const item of items) {
      if (!item.date.startsWith(monthKey)) continue;
      const list = map.get(item.date) ?? [];
      list.push(item);
      map.set(item.date, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.id - b.id);
    }
    return map;
  }, [items, monthKey]);

  /** 선택일이 다른 달로 넘어가도 합계용으로 전체 items에서 조회 */
  const detailItems = useMemo(() => {
    if (!selectedDate) return [];
    return items
      .filter((item) => item.date === selectedDate)
      .sort((a, b) => a.id - b.id);
  }, [items, selectedDate]);

  const dayExpenseTotal = useMemo(() => {
    return detailItems
      .filter((item) => !isIncomeCategory(item.category))
      .reduce((sum, item) => sum + item.amount, 0);
  }, [detailItems]);

  const dayIncomeTotal = useMemo(() => {
    return detailItems
      .filter((item) => isIncomeCategory(item.category))
      .reduce((sum, item) => sum + item.amount, 0);
  }, [detailItems]);

  /** 찾기 결과: 전체 내역에서 찾고, 최신 날짜·큰 id 순 */
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/\s+/g, "");
    if (!q) return [];
    return items
      .filter((item) => {
        const hay = [
          item.description,
          formatRecurringDisplayDescription(item.description),
          displayName(item),
          item.date,
          item.category ?? "",
          item.subcategory ?? "",
          String(item.amount),
          formatAmountShort(item.amount),
        ]
          .join(" ")
          .toLowerCase()
          .replace(/\s+/g, "");
        return hay.includes(q);
      })
      .sort((a, b) => {
        const byDate = b.date.localeCompare(a.date);
        if (byDate !== 0) return byDate;
        return b.id - a.id;
      });
  }, [items, searchQuery]);

  function openSearch() {
    setSearchOpen(true);
    setSearchQuery("");
    setSelectedDate(null);
    setActionItemId(null);
  }

  function closeSearch() {
    setSearchOpen(false);
    setSearchQuery("");
  }

  /** 찾기 결과를 누르면 그 날짜 내역으로 이동합니다. */
  function openSearchResult(item: CalendarExpenseItem) {
    closeSearch();
    showCopiedDate(item.date);
    setActionItemId(item.id);
  }

  const cells = useMemo(() => {
    const [y, m] = monthKey.split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const startPad = first.getDay();
    const daysInMonth = new Date(y, m, 0).getDate();
    const total = Math.ceil((startPad + daysInMonth) / 7) * 7;
    const out: ({ day: number; date: string } | null)[] = [];
    for (let i = 0; i < total; i++) {
      const dayNum = i - startPad + 1;
      if (dayNum < 1 || dayNum > daysInMonth) {
        out.push(null);
        continue;
      }
      const date = `${monthKey}-${String(dayNum).padStart(2, "0")}`;
      out.push({ day: dayNum, date });
    }
    return out;
  }, [monthKey]);

  const weekCount = cells.length / 7;

  const gridStyle = {
    gridTemplateRows: `auto repeat(${weekCount}, minmax(0, 1fr))`,
  } satisfies CSSProperties;

  if (searchOpen) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col bg-white px-3 pb-3 pt-2">
        <div className="mb-2 flex shrink-0 items-center justify-between gap-2 border-b border-black/5 pb-2">
          <h2 className="text-[16px] font-semibold text-[#1d1d1f]">찾기</h2>
          <button
            type="button"
            onClick={closeSearch}
            className="rounded-lg px-3 py-1.5 text-[13px] font-medium text-[#86868b] hover:bg-[#f5f5f7]"
          >
            닫기
          </button>
        </div>

        <NoAutofillInput
          type="search"
          name="calendar-search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="내용, 분류, 날짜, 금액"
          autoFocus
          enterKeyHint="search"
          className="mb-3 w-full shrink-0 rounded-xl bg-[#f5f5f7] px-3 py-2.5 text-[14px] text-[#1d1d1f] outline-none placeholder:text-[#86868b] focus:bg-[#ebebed]"
        />

        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
          {!searchQuery.trim() ? (
            <li className="rounded-xl bg-[#f5f5f7] px-3 py-6 text-center text-[13px] text-[#86868b]">
              찾을 단어를 입력해 주세요. 결과는 최신 내역부터 보여 줍니다.
            </li>
          ) : searchResults.length === 0 ? (
            <li className="rounded-xl bg-[#f5f5f7] px-3 py-6 text-center text-[13px] text-[#86868b]">
              검색 결과가 없습니다.
            </li>
          ) : (
            searchResults.map((item) => {
              const kind = classifyKind(item);
              const cat = [item.category, item.subcategory]
                .filter(Boolean)
                .join(" · ");
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => openSearchResult(item)}
                    className="flex w-full items-start justify-between gap-3 rounded-xl bg-[#f5f5f7] px-3 py-2.5 text-left hover:bg-[#ebebed]"
                  >
                    <div className="min-w-0 flex-1 leading-tight">
                      <p className="truncate text-[14px] font-medium text-[#1d1d1f]">
                        {formatRecurringDisplayDescription(item.description)}
                      </p>
                      <p className="text-[11px] text-[#86868b]">
                        {item.date}
                        {cat ? ` · ${cat}` : ""}
                      </p>
                    </div>
                    <p
                      className="shrink-0 text-[14px] font-medium tabular-nums [font-feature-settings:'zero'_0]"
                      style={{ color: KIND_COLOR[kind] }}
                    >
                      {formatAmountShort(item.amount)}
                      <span className="ml-0.5 text-[11px] font-normal text-[#86868b]">
                        원
                      </span>
                    </p>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    );
  }

  if (selectedDate) {
    return (
      <div
        className="flex h-full min-h-0 flex-1 flex-col bg-white px-3 pb-3 pt-2"
        onTouchStart={onSwipeTouchStart}
        onTouchEnd={(e) => onSwipeTouchEnd(e, "day")}
      >
        <div className="mb-2 flex shrink-0 items-center justify-between gap-2 border-b border-black/5 pb-2">
          <button
            type="button"
            aria-label="이전 날"
            onClick={() => goDay(-1)}
            className="px-2 py-1 text-[18px] text-[#1d1d1f] hover:bg-[#f5f5f7]"
          >
            ‹
          </button>
          <div className="min-w-0 flex-1 text-center">
            <h2 className="text-[16px] font-semibold text-[#1d1d1f]">
              {formatDayTitle(selectedDate)} 내역
            </h2>
            <p className="mt-0.5 text-[12px] tabular-nums text-[#86868b]">
              총지출{" "}
              <span className="font-medium text-[#e53935]">
                {formatAmountShort(dayExpenseTotal)}원
              </span>
              {dayIncomeTotal > 0 && (
                <>
                  {" · "}
                  수입{" "}
                  <span className="font-medium text-[#43a047]">
                    {formatAmountShort(dayIncomeTotal)}원
                  </span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            aria-label="다음 날"
            onClick={() => goDay(1)}
            className="px-2 py-1 text-[18px] text-[#1d1d1f] hover:bg-[#f5f5f7]"
          >
            ›
          </button>
        </div>

        <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                "expense",
                "fixed-expense",
                "income",
                "fixed-income",
              ] as const
            ).map((kind) => (
              <span
                key={kind}
                className="px-1.5 py-0.5 text-[10px] font-medium text-white"
                style={{ backgroundColor: KIND_COLOR[kind] }}
              >
                {KIND_LABEL[kind]}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setSelectedDate(null)}
            className="shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-medium text-[#86868b] hover:bg-[#f5f5f7]"
          >
            닫기
          </button>
        </div>

        {deleteError && (
          <p className="mb-2 shrink-0 text-[12px] text-[#b42318]">{deleteError}</p>
        )}

        <ul
          key={`${selectedDate}-${daySlideAnimKey}`}
          className={`min-h-0 flex-1 space-y-1.5 overflow-y-auto ${
            daySlideAnimKey > 0
              ? slideDir === 1
                ? "cal-slide-next"
                : "cal-slide-prev"
              : ""
          }`}
        >
          {detailItems.length === 0 ? (
            <li className="rounded-xl bg-[#f5f5f7] px-3 py-6 text-center text-[13px] text-[#86868b]">
              이 날짜에 저장된 내역이 없습니다.
            </li>
          ) : (
            detailItems.map((item) => {
              const kind = classifyKind(item);
              const cat = [item.category, item.subcategory]
                .filter(Boolean)
                .join(" · ");
              const actionsOpen = actionItemId === item.id;
              return (
                <li key={item.id} className="rounded-xl bg-[#f5f5f7]">
                  <button
                    type="button"
                    onClick={() =>
                      setActionItemId((prev) => (prev === item.id ? null : item.id))
                    }
                    className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left hover:bg-[#ebebed]"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className="text-[14px] font-medium"
                        style={{ color: KIND_COLOR[kind] }}
                      >
                        {formatRecurringDisplayDescription(item.description)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#86868b]">
                        {KIND_LABEL[kind]}
                        {cat ? ` · ${cat}` : ""}
                      </p>
                    </div>
                    <p
                      className="shrink-0 text-[14px] font-medium tabular-nums"
                      style={{ color: KIND_COLOR[kind] }}
                    >
                      {formatAmountShort(item.amount)}
                      <span className="ml-0.5 text-[11px] font-normal text-[#86868b]">
                        원
                      </span>
                    </p>
                  </button>
                  {actionsOpen && (
                    <div className="flex gap-1.5 px-3 pb-2.5">
                      <button
                        type="button"
                        onClick={() => openEdit(item)}
                        disabled={deleteBusyId != null}
                        className="rounded-lg bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#1d1d1f] disabled:opacity-40"
                      >
                        수정
                      </button>
                      <button
                        type="button"
                        onClick={() => openCopy(item)}
                        disabled={deleteBusyId != null}
                        className="rounded-lg bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#5856d6] disabled:opacity-40"
                      >
                        복사
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteItem(item)}
                        disabled={deleteBusyId != null}
                        className="rounded-lg bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#b42318] disabled:opacity-40"
                      >
                        {deleteBusyId === item.id ? "삭제 중..." : "삭제"}
                      </button>
                    </div>
                  )}
                </li>
              );
            })
          )}
        </ul>

        <p className="mt-2 shrink-0 text-center text-[11px] text-[#86868b]">
          항목을 누르면 수정하거나 복사·삭제할 수 있어요.
        </p>

        {copyingItem && (
          <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/35 p-4 sm:items-center">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="calendar-copy-title"
              className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-[0_12px_40px_rgba(0,0,0,0.18)]"
            >
              <h2
                id="calendar-copy-title"
                className="text-[17px] font-semibold text-[#1d1d1f]"
              >
                내역 복사
              </h2>
              <p className="mt-1 text-[13px] text-[#86868b]">
                기존 내역은 그대로 두고, 새 내역으로 저장합니다. ·{" "}
                {stripRecurringMarker(copyingItem.description) ||
                  formatRecurringDisplayDescription(copyingItem.description)}
              </p>
              {isRecurringExpenseDescription(copyingItem.description) && (
                <p className="mt-1 text-[12px] text-[#86868b]">
                  고정 표시는 빼고 일반 내역으로 저장합니다.
                </p>
              )}

              <div className="relative mt-4">
                <AutofillDecoys />
                <label className="block">
                  <span className="mb-1.5 block text-[13px] text-[#86868b]">
                    날짜
                  </span>
                  <NoAutofillInput
                    type="date"
                    name="calendar-copy-date"
                    value={copyDate}
                    max={todayMax || undefined}
                    onChange={(e) => setCopyDate(e.target.value)}
                    className="w-full rounded-xl bg-[#f5f5f7] px-3 py-2.5 text-[15px] text-[#1d1d1f] outline-none focus:bg-[#ebebed]"
                  />
                </label>
                <label className="mt-3 block">
                  <span className="mb-1.5 block text-[13px] text-[#86868b]">
                    금액
                  </span>
                  <NoAutofillInput
                    type="number"
                    inputMode="numeric"
                    name="calendar-copy-amount"
                    min="1"
                    value={copyAmount}
                    onChange={(e) => setCopyAmount(e.target.value)}
                    className="w-full rounded-xl bg-[#f5f5f7] px-3 py-2.5 text-[15px] tabular-nums text-[#1d1d1f] outline-none focus:bg-[#ebebed] [font-feature-settings:'zero'_0]"
                  />
                </label>
              </div>

              {copyError && (
                <p className="mt-3 text-[13px] text-[#b42318]">{copyError}</p>
              )}

              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  disabled={copyBusy}
                  onClick={closeCopy}
                  className="flex-1 rounded-2xl bg-[#f5f5f7] py-2.5 text-[14px] font-medium text-[#1d1d1f] disabled:opacity-40"
                >
                  취소
                </button>
                <button
                  type="button"
                  disabled={copyBusy || !copyDate || !copyAmount}
                  onClick={() => void commitCopy()}
                  className="flex-1 rounded-2xl bg-[#1d1d1f] py-2.5 text-[14px] font-medium text-white disabled:opacity-40"
                >
                  {copyBusy ? "저장 중..." : "복사 저장"}
                </button>
              </div>
            </div>
          </div>
        )}

        {editingItem && (
          <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/35 p-4 sm:items-center">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="calendar-edit-title"
              className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-[0_12px_40px_rgba(0,0,0,0.18)]"
            >
              <h2
                id="calendar-edit-title"
                className="text-[17px] font-semibold text-[#1d1d1f]"
              >
                내역 수정
              </h2>
              <p className="mt-1 text-[13px] text-[#86868b]">
                {formatRecurringDisplayDescription(editingItem.description)}
              </p>

              <div className="relative mt-4">
                <AutofillDecoys />
                <label className="block">
                  <span className="mb-1.5 block text-[13px] text-[#86868b]">
                    날짜
                  </span>
                  <NoAutofillInput
                    type="date"
                    name="calendar-edit-date"
                    value={editDate}
                    max={editMaxDate(editingItem) || undefined}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full rounded-xl bg-[#f5f5f7] px-3 py-2.5 text-[15px] text-[#1d1d1f] outline-none focus:bg-[#ebebed]"
                  />
                </label>
                <label className="mt-3 block">
                  <span className="mb-1.5 block text-[13px] text-[#86868b]">
                    금액
                  </span>
                  <NoAutofillInput
                    type="number"
                    inputMode="numeric"
                    name="calendar-edit-amount"
                    min="1"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full rounded-xl bg-[#f5f5f7] px-3 py-2.5 text-[15px] tabular-nums text-[#1d1d1f] outline-none focus:bg-[#ebebed] [font-feature-settings:'zero'_0]"
                  />
                </label>
              </div>

              {editError && (
                <p className="mt-3 text-[13px] text-[#b42318]">{editError}</p>
              )}

              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  disabled={editBusy}
                  onClick={closeEdit}
                  className="flex-1 rounded-2xl bg-[#f5f5f7] py-2.5 text-[14px] font-medium text-[#1d1d1f] disabled:opacity-40"
                >
                  취소
                </button>
                <button
                  type="button"
                  disabled={editBusy || !editDate || !editAmount}
                  onClick={requestSave}
                  className="flex-1 rounded-2xl bg-[#1d1d1f] py-2.5 text-[14px] font-medium text-white disabled:opacity-40"
                >
                  {editBusy ? "저장 중..." : "저장"}
                </button>
              </div>
            </div>
          </div>
        )}

        {scopeOpen && editingItem && (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="calendar-scope-title"
              className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-[0_16px_48px_rgba(0,0,0,0.28)]"
            >
              <h3
                id="calendar-scope-title"
                className="text-[16px] font-semibold text-[#1d1d1f]"
              >
                어디에 적용할까요?
              </h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[#86868b]">
                지나간 달은 그대로 두고, 선택한 범위만 바꿉니다.
              </p>
              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  disabled={editBusy}
                  onClick={() => void commitSave("this-only")}
                  className="w-full rounded-2xl bg-[#1d1d1f] px-4 py-3 text-left text-[14px] font-medium text-white disabled:opacity-40"
                >
                  이번만
                  <span className="mt-0.5 block text-[12px] font-normal text-white/70">
                    이번 달 내역만 수정합니다.
                  </span>
                </button>
                <button
                  type="button"
                  disabled={editBusy}
                  onClick={() => void commitSave("this-and-future")}
                  className="w-full rounded-2xl bg-[#f5f5f7] px-4 py-3 text-left text-[14px] font-medium text-[#1d1d1f] disabled:opacity-40"
                >
                  이번과 이후 모두
                  <span className="mt-0.5 block text-[12px] font-normal text-[#86868b]">
                    이번 달부터 앞으로의 고정 내역에 적용합니다.
                  </span>
                </button>
                <button
                  type="button"
                  disabled={editBusy}
                  onClick={() => setScopeOpen(false)}
                  className="w-full py-2 text-[13px] text-[#86868b]"
                >
                  취소
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-white px-1.5 pb-2 pt-1.5"
      onTouchStart={onSwipeTouchStart}
      onTouchEnd={(e) => onSwipeTouchEnd(e, "month")}
    >
      <div className="mb-1 flex shrink-0 items-center justify-between gap-2 px-0.5">
        <button
          type="button"
          aria-label="이전 달"
          onClick={() => goMonth(-1)}
          className="px-2 py-1 text-[18px] text-[#1d1d1f] hover:bg-[#f5f5f7]"
        >
          ‹
        </button>
        <h2 className="text-[17px] font-semibold tracking-tight text-[#1565c0]">
          {formatMonthLabel(monthKey)}
        </h2>
        <div className="flex items-center">
          <button
            type="button"
            onClick={openSearch}
            className="rounded-lg px-2 py-1 text-[13px] font-medium text-[#1d1d1f] hover:bg-[#f5f5f7]"
          >
            찾기
          </button>
          <button
            type="button"
            aria-label="다음 달"
            onClick={() => goMonth(1)}
            className="px-2 py-1 text-[18px] text-[#1d1d1f] hover:bg-[#f5f5f7]"
          >
            ›
          </button>
        </div>
      </div>

      <div className="mb-1 flex shrink-0 flex-wrap justify-center gap-1 px-0.5">
        {(
          [
            "expense",
            "fixed-expense",
            "income",
            "fixed-income",
          ] as const
        ).map((kind) => (
          <span
            key={kind}
            className="px-1.5 py-0.5 text-[10px] font-medium text-white"
            style={{ backgroundColor: KIND_COLOR[kind] }}
          >
            {KIND_LABEL[kind]}
          </span>
        ))}
      </div>

      <div
        key={`${monthKey}-${slideAnimKey}`}
        className={`grid min-h-0 w-full flex-[0_0_72%] grid-cols-7 gap-px overflow-hidden border border-black/15 bg-black/15 ${
          slideAnimKey > 0
            ? slideDir === 1
              ? "cal-slide-next"
              : "cal-slide-prev"
            : ""
        }`}
        style={gridStyle}
      >
        {WEEKDAYS.map((wd, i) => (
          <div
            key={wd}
            className="flex items-center justify-center bg-[#f5f5f7] py-0.5 text-[11px] font-semibold leading-none"
            style={{
              color: i === 0 ? "#e53935" : i === 6 ? "#1565c0" : "#1d1d1f",
            }}
          >
            {wd}
          </div>
        ))}

        {cells.map((cell, idx) => {
          if (!cell) {
            return (
              <div key={`empty-${idx}`} className="min-h-0 bg-[#fafafa]" />
            );
          }
          const weekday = idx % 7;
          const holiday = isKoreanHoliday(cell.date);
          const dayColor =
            weekday === 0 || holiday
              ? "#e53935"
              : weekday === 6
                ? "#1565c0"
                : "#1d1d1f";
          const dayItems = byDate.get(cell.date) ?? [];

          return (
            <button
              key={cell.date}
              type="button"
              onClick={() => onDayClick(cell.date)}
              className="flex min-h-0 flex-col overflow-hidden bg-white p-px text-left hover:bg-[#f8f8f8]"
            >
              <p
                className="shrink-0 text-center font-bold leading-none"
                style={{ color: dayColor, fontSize: "11px" }}
              >
                {cell.day}
              </p>
              <div className="min-h-0 flex-1 overflow-hidden">
                {dayItems.map((item) => {
                  const kind = classifyKind(item);
                  return (
                    <p
                      key={item.id}
                      className="w-full truncate tabular-nums leading-none"
                      style={{
                        color: KIND_COLOR[kind],
                        fontSize: "6px",
                        lineHeight: 1.15,
                      }}
                      title={displayLabel(item)}
                    >
                      {displayLabel(item)}
                    </p>
                  );
                })}
              </div>
            </button>
          );
        })}
      </div>

      <p className="mt-auto shrink-0 px-1 pb-1 pt-2 text-center text-[12px] leading-snug text-[#86868b]">
        날짜를 누르면 그날 내역을 보고, 찾기로 과거 내역을 찾을 수 있어요.
      </p>
    </div>
  );
}
