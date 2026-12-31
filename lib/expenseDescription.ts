/**
 * 새로 저장할 지출 내용(description) 다듬기.
 * 예: "담배 구매" → "담배", "커피 구입" → "커피"
 * 가게 이름·지점 등 나머지 내용은 줄이지 않습니다. (예: "커피 스타벅스 강남점" 유지)
 */

// "요금"은 내용의 일부로 두는 경우가 많아 제거하지 않습니다. (예: 핸드폰 요금)
const TRAILING_NOISE = /\s*(구매|구입|결제|비용)$/u;

export function normalizeExpenseDescription(description: string): string {
  const d = description.trim().replace(/\s+/g, " ");
  return d.replace(TRAILING_NOISE, "").trim() || d;
}
