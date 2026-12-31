"use client";

import { FormEvent, useState } from "react";
import type { MonthlyBudget } from "@/lib/budgetStore";
import {
  AutofillDecoys,
  NoAutofillInput,
} from "@/components/NoAutofillField";
import { noAutofillFormProps } from "@/lib/noAutofill";
import { formatMonthLabel } from "@/lib/reports";

type BudgetListProps = {
  rows: MonthlyBudget[];
  currentMonth: string;
  alertPercent: number;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
  onSelect: (month: string) => void;
  onAdd: (month: string) => void;
  onAlertPercentChange: (percent: number) => void;
};

function formatAmount(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

/** 이번 달 앞뒤 12개월 (이번 달 먼저, 그다음 앞으로 올 달, 지난달 순) */
function monthChoices(currentMonth: string) {
  const [year, month] = currentMonth.split("-").map(Number);
  if (!year || !month) return [];
  const at = (delta: number) => {
    const d = new Date(Date.UTC(year, month - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  const range = Array.from({ length: 12 }, (_, i) => i + 1);
  return [at(0), ...range.map((n) => at(n)), ...range.map((n) => at(-n))];
}

/** 월 예산 목록 모달. 열 때마다 새로 마운트합니다. */
export function BudgetList({
  rows,
  currentMonth,
  alertPercent,
  loading = false,
  error = null,
  onClose,
  onSelect,
  onAdd,
  onAlertPercentChange,
}: BudgetListProps) {
  const [percentInput, setPercentInput] = useState(String(alertPercent));
  const [percentMessage, setPercentMessage] = useState<string | null>(null);

  const [pickedMonth, setPickedMonth] = useState("");

  // 아직 예산이 없는 달만 고를 수 있게 함 (있는 달은 목록에서 수정)
  const addable = monthChoices(currentMonth).filter(
    (month) => !rows.some((row) => row.month === month),
  );
  const addMonth = addable.includes(pickedMonth)
    ? pickedMonth
    : (addable[0] ?? "");

  function handleSavePercent(event: FormEvent) {
    event.preventDefault();
    const n = Math.round(Number(percentInput.replace(/[%\s]/g, "")));
    if (!Number.isFinite(n) || n < 1 || n > 100) {
      setPercentMessage("1~100 사이 숫자로 입력해 주세요.");
      return;
    }
    onAlertPercentChange(n);
    setPercentInput(String(n));
    setPercentMessage(`알림 기준을 ${n}%로 저장했어요.`);
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/35 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="budget-list-title"
        className="flex max-h-[85dvh] w-full max-w-sm flex-col rounded-3xl bg-white shadow-[0_12px_40px_rgba(0,0,0,0.18)]"
      >
        <div className="shrink-0 border-b border-black/5 px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                id="budget-list-title"
                className="text-[17px] font-semibold text-[#1d1d1f]"
              >
                월 예산
              </h2>
              <p className="mt-1 text-[13px] text-[#86868b]">
                항목을 누르면 수정할 수 있어요.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded-xl bg-[#f5f5f7] px-2.5 py-1.5 text-[12px] font-medium text-[#1d1d1f]"
            >
              닫기
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          <form
            {...noAutofillFormProps}
            onSubmit={handleSavePercent}
            className="mb-4 rounded-2xl bg-[#f5f5f7] px-3.5 py-3"
          >
            <p className="text-[13px] font-medium text-[#1d1d1f]">
              알림 기준
            </p>
            <p className="mt-0.5 text-[12px] text-[#86868b]">
              이번 달 지출이 예산의 이 비율에 이르면 채팅 위쪽에 색으로 알려요. 이
              기기에만 저장됩니다.
            </p>
            <div className="relative mt-2.5 flex items-center gap-2">
              <AutofillDecoys />
              <NoAutofillInput
                type="text"
                inputMode="numeric"
                name="budget-alert-percent"
                value={percentInput}
                onChange={(e) => setPercentInput(e.target.value)}
                className="w-20 rounded-xl bg-white px-3 py-2 text-center font-mono text-[15px] text-[#1d1d1f] outline-none ring-1 ring-black/5"
                aria-label="알림 기준 퍼센트"
              />
              <span className="text-[14px] text-[#86868b]">%</span>
              <button
                type="submit"
                className="ml-auto rounded-xl bg-[#1d1d1f] px-3 py-2 text-[12px] font-medium text-white"
              >
                저장
              </button>
            </div>
            {percentMessage && (
              <p className="mt-2 text-[12px] text-[#86868b]">{percentMessage}</p>
            )}
          </form>

          {error && (
            <p className="mb-3 text-[12px] leading-relaxed text-red-600">
              {error}
            </p>
          )}

          {loading ? (
            <p className="py-8 text-center text-[14px] text-[#86868b]">
              불러오는 중...
            </p>
          ) : error ? null : rows.length === 0 ? (
            <p className="py-8 text-center text-[14px] text-[#86868b]">
              아직 저장된 월 예산이 없습니다.
            </p>
          ) : (
            <ul className="space-y-2">
              {rows.map((row) => {
                const isCurrent = row.month === currentMonth;
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(row.month)}
                      className={`flex w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-3 text-left transition-colors ${
                        isCurrent
                          ? "bg-[#f5f5f7] ring-1 ring-black/10"
                          : "bg-[#fafafa] hover:bg-[#f5f5f7]"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-[14px] font-medium text-[#1d1d1f]">
                          {formatMonthLabel(row.month)}
                          {isCurrent ? (
                            <span className="ml-1.5 text-[11px] font-normal text-[#86868b]">
                              이번 달
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <p className="shrink-0 font-mono text-[14px] tabular-nums text-[#1d1d1f]">
                        {formatAmount(row.amount)}
                        <span className="ml-0.5 text-[12px] text-[#86868b]">
                          원
                        </span>
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {addMonth && !loading && !error && (
          <div className="flex shrink-0 gap-2 border-t border-black/5 px-5 py-3">
            <select
              aria-label="예산을 정할 달"
              value={addMonth}
              onChange={(e) => setPickedMonth(e.target.value)}
              className="min-w-0 flex-1 rounded-2xl bg-[#f5f5f7] px-3 py-2.5 text-[14px] text-[#1d1d1f] outline-none"
            >
              {addable.map((month) => (
                <option key={month} value={month}>
                  {formatMonthLabel(month)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onAdd(addMonth)}
              className="shrink-0 rounded-2xl bg-[#1d1d1f] px-4 py-2.5 text-[14px] font-medium text-white"
            >
              예산 정하기
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
