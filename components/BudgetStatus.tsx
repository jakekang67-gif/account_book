"use client";

type BudgetStatusProps = {
  spent: number;
  budget: number;
  /** 이 비율(%)에 이르면 색으로 알림 */
  alertPercent: number;
  onEdit: () => void;
};

function formatAmount(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

/** 채팅 위쪽: 이번 달 예산 대비 지출 비율. 예산이 있을 때만 렌더링합니다. */
export function BudgetStatus({
  spent,
  budget,
  alertPercent,
  onEdit,
}: BudgetStatusProps) {
  const over = spent > budget;
  const warn = !over && spent * 100 >= budget * alertPercent;
  // 아직 넘지 않았는데 100%로 보이지 않도록 내림
  const percent = Math.floor((spent / budget) * 100);

  const barColor = over ? "#b42318" : warn ? "#b54708" : "#1d1d1f";
  const boxClass = over
    ? "bg-[#fef3f2] ring-1 ring-[#fecdca]"
    : warn
      ? "bg-[#fffaeb] ring-1 ring-[#fedf89]"
      : "bg-white/80";
  const noteClass = over
    ? "font-medium text-[#b42318]"
    : warn
      ? "font-medium text-[#b54708]"
      : "text-[#6e6e73]";

  return (
    <div className={`mt-2 rounded-xl px-3 py-2 ${boxClass}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 text-[12px] tabular-nums text-[#1d1d1f] [font-feature-settings:'zero'_0]">
          예산 {formatAmount(budget)}원 중{" "}
          <span className="font-semibold">{formatAmount(percent)}%</span> 사용
        </p>
        <button
          type="button"
          onClick={onEdit}
          aria-label="이번 달 예산 수정"
          className="shrink-0 rounded-full bg-white px-2.5 py-0.5 text-[12px] font-medium text-[#1d1d1f] ring-1 ring-black/5"
        >
          수정
        </button>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/10">
        <div
          className="h-full rounded-full transition-[width] duration-300"
          style={{
            width: `${Math.min(100, percent)}%`,
            backgroundColor: barColor,
          }}
        />
      </div>
      <p className={`mt-1 text-[12px] tabular-nums ${noteClass}`}>
        {over
          ? `예산을 ${formatAmount(spent - budget)}원 넘었어요.`
          : warn
            ? `알림 기준 ${alertPercent}%에 이르렀어요. ${formatAmount(budget - spent)}원 남았어요.`
            : `${formatAmount(budget - spent)}원 남았어요.`}
      </p>
    </div>
  );
}
