import { formatRecurringDisplayDescription } from "@/lib/date";
import {
  isIncomeCategory,
  summarizeByCategory,
  summarizeByMonth,
  summarizeBySubcategory,
  summarizeIncomeByMonth,
} from "@/lib/reports";
import {
  addDays,
  filterByPeriod,
  resolveStatsPeriod,
} from "@/lib/statsPeriod";

type LedgerRow = {
  date: string;
  amount: number;
  description: string;
  category: string | null;
  subcategory: string | null;
};

/** 개별 내역으로 보내는 최근 일수·최대 건수 (사용량을 줄이려고 제한) */
const DETAIL_DAYS = 92;
const DETAIL_ROWS = 300;
const SUMMARY_MONTHS = 12;

function won(amount: number) {
  return `${new Intl.NumberFormat("ko-KR").format(amount)}원`;
}

/**
 * AI가 대화에 참고할 가계부 요약.
 * 합계는 앱이 미리 계산해, AI가 큰 덧셈을 하지 않게 합니다.
 */
export function buildLedgerContext(rows: LedgerRow[], today: string) {
  const spending = rows.filter((row) => !isIncomeCategory(row.category));
  if (rows.length === 0) return "(저장된 기록 없음)";

  const lines: string[] = ["[기간별 지출 합계]"];
  for (const name of ["오늘", "어제", "이번 주", "지난주", "이번 달", "지난달"]) {
    const { period } = resolveStatsPeriod(name, today);
    if (!period) continue;
    const total = filterByPeriod(spending, period).reduce(
      (sum, row) => sum + row.amount,
      0,
    );
    lines.push(`${name} ${period.start}~${period.end}: ${won(total)}`);
  }

  const income = new Map(
    summarizeIncomeByMonth(rows).map((row) => [row.month, row.total]),
  );
  const spent = new Map(
    summarizeByMonth(rows).map((row) => [row.month, row.total]),
  );
  const months = [...new Set([...spent.keys(), ...income.keys()])]
    .sort()
    .reverse()
    .slice(0, SUMMARY_MONTHS);

  lines.push("", "[월별 합계와 대분류별 지출]");
  for (const month of months) {
    const categories = summarizeByCategory(rows, month)
      .map((row) => `${row.category} ${won(row.total)}`)
      .join(", ");
    lines.push(
      `${month}: 지출 ${won(spent.get(month) ?? 0)}, 수입 ${won(income.get(month) ?? 0)}${categories ? ` | ${categories}` : ""}`,
    );
  }

  lines.push("", "[이번 달·지난달 소분류별 지출]");
  for (const name of ["이번 달", "지난달"]) {
    const month = resolveStatsPeriod(name, today).period?.start.slice(0, 7);
    if (!month) continue;
    for (const { category } of summarizeByCategory(rows, month)) {
      const subs = summarizeBySubcategory(rows, month, category)
        .map((row) => `${row.subcategory} ${won(row.total)}`)
        .join(", ");
      lines.push(`${month} ${category}: ${subs}`);
    }
  }

  const recent = rows
    .filter((row) => row.date > addDays(today, -DETAIL_DAYS))
    .sort((a, b) => b.date.localeCompare(a.date));
  const detail = recent.slice(0, DETAIL_ROWS);
  const from =
    recent.length > detail.length
      ? detail[detail.length - 1].date
      : addDays(today, 1 - DETAIL_DAYS);
  lines.push(
    "",
    `[개별 내역: ${from} 이후만 있음] 날짜|금액|내용|분류`,
    ...detail.map((row) => {
      const description = formatRecurringDisplayDescription(row.description)
        .replace(/[|\n]/g, " ")
        .slice(0, 60);
      const category =
        [row.category, row.subcategory].filter(Boolean).join("/") || "미분류";
      return `${row.date}|${row.amount}|${description}|${category}`;
    }),
  );
  return lines.join("\n");
}
