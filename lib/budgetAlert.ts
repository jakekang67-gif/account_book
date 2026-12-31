const STORAGE_KEY = "account_book_budget_alert_percent";
const DEFAULT_PERCENT = 80;

/** 알림 기준 %(1~100). 기기별 저장 */
export function loadBudgetAlertPercent(): number {
  if (typeof window === "undefined") return DEFAULT_PERCENT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PERCENT;
    const n = Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_PERCENT;
    return Math.min(100, Math.max(1, Math.round(n)));
  } catch {
    return DEFAULT_PERCENT;
  }
}

export function saveBudgetAlertPercent(percent: number): number {
  const next = Math.min(100, Math.max(1, Math.round(percent)));
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(next));
    } catch {
      // ignore quota / private mode
    }
  }
  return next;
}
