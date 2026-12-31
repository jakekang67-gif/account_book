/**
 * 통계 질문에서 조회 기간을 읽습니다.
 * 예: "어제 식대" → 어제 하루, "지난주 술값" → 지난주 월~일
 */

export type StatsPeriod = {
  /** YYYY-MM-DD (포함) */
  start: string;
  /** YYYY-MM-DD (포함) */
  end: string;
  label: string;
};

export type StatsPeriodMatch = {
  /** 기간을 하나로 정할 수 없으면(범위·여러 기간·요일 등) null */
  period: StatsPeriod | null;
  /** 기간 표현을 뺀 나머지 문장 */
  rest: string;
};

function pad(n: number) {
  return String(n).padStart(2, "0");
}

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dayLabel(date: string) {
  const [, m, d] = date.split("-").map(Number);
  return `${m}월 ${d}일`;
}

function dayPeriod(date: string, prefix?: string): StatsPeriod {
  const label = prefix ? `${prefix}(${dayLabel(date)})` : dayLabel(date);
  return { start: date, end: date, label };
}

function monthPeriod(year: number, month: number): StatsPeriod {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const key = `${year}-${pad(month)}`;
  return {
    start: `${key}-01`,
    end: `${key}-${pad(last)}`,
    label: `${year}년 ${month}월`,
  };
}

function yearPeriod(year: number): StatsPeriod {
  return {
    start: `${year}-01-01`,
    end: `${year}-12-31`,
    label: `${year}년`,
  };
}

/** month보다 delta개월 뒤(음수면 앞) */
function shiftedMonthPeriod(today: string, delta: number) {
  const [y, m] = today.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return monthPeriod(d.getUTCFullYear(), d.getUTCMonth() + 1);
}

/** 월요일 시작 기준 한 주 */
function weekPeriod(today: string, deltaWeeks: number, name: string) {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const monday = addDays(today, -((weekday + 6) % 7) + deltaWeeks * 7);
  const sunday = addDays(monday, 6);
  return {
    start: monday,
    end: sunday,
    label: `${name}(${dayLabel(monday)}~${dayLabel(sunday)})`,
  };
}

/** 존재하는 날짜만 반환 (2월 30일 등은 null) */
function validDate(year: number, month: number, day: number) {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** 이번 주차비·이번 주류처럼 「주」가 다른 낱말의 첫 글자인 경우를 뺍니다. */
const WEEK = "주(?!차|류|유|식|거|민|택|방|변)";

type Rule = {
  re: RegExp;
  resolve: (m: RegExpMatchArray, today: string) => StatsPeriod | null;
};

/** 위에서부터 먼저 맞는 표현을 읽고 문장에서 지웁니다. */
const RULES: Rule[] = [
  // 하나의 기간으로 정하기 어려운 표현 → AI가 기록을 보고 답함
  {
    re: /부터|까지|~|지지난|저저번|(\d+|몇|한|두|세)\s*(개월|달|주)(?!러)|주말|[월화수목금토일]요일|평일|매[일주달월]/,
    resolve: () => null,
  },
  {
    re: /(20\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/,
    resolve: (m) => {
      const date = validDate(Number(m[1]), Number(m[2]), Number(m[3]));
      return date ? dayPeriod(date) : null;
    },
  },
  {
    re: /(\d{1,2})\s*월\s*(\d{1,2})\s*일/,
    resolve: (m, today) => {
      const year = Number(today.slice(0, 4));
      const date = validDate(year, Number(m[1]), Number(m[2]));
      if (date && date <= today) return dayPeriod(date);
      // 아직 오지 않은 날짜면 작년으로 봄
      const past = validDate(year - 1, Number(m[1]), Number(m[2]));
      return past ? dayPeriod(past, `${year - 1}년`) : null;
    },
  },
  {
    re: /(20\d{2})\s*년\s*(\d{1,2})\s*월(?!세)/,
    resolve: (m) => {
      const month = Number(m[2]);
      return month >= 1 && month <= 12
        ? monthPeriod(Number(m[1]), month)
        : null;
    },
  },
  {
    re: /(\d{1,2})\s*월(?!세)/,
    resolve: (m, today) => {
      const month = Number(m[1]);
      if (month < 1 || month > 12) return null;
      const [year, current] = today.split("-").map(Number);
      // 1월에 "12월"을 물으면 작년 12월
      return monthPeriod(month > current ? year - 1 : year, month);
    },
  },
  {
    re: /(20\d{2})\s*년/,
    resolve: (m) => yearPeriod(Number(m[1])),
  },
  {
    re: /(최근|지난)\s*(\d{1,3}\s*일|일주일)(\s*(동안|간))?/,
    resolve: (m, today) => {
      const days = /일주일/.test(m[2]) ? 7 : Number.parseInt(m[2], 10);
      if (!days) return null;
      return {
        start: addDays(today, 1 - days),
        end: today,
        label: `최근 ${days}일`,
      };
    },
  },
  {
    re: /(\d{1,2})\s*일(?!\s*(동안|간|치|째))/,
    resolve: (m, today) => {
      const [year, month] = today.split("-").map(Number);
      const day = Number(m[1]);
      const date = validDate(year, month, day);
      if (date && date <= today) return dayPeriod(date);
      const prev = shiftedMonthPeriod(today, -1).start.split("-").map(Number);
      const past = validDate(prev[0], prev[1], day);
      return past ? dayPeriod(past) : null;
    },
  },
  {
    re: /엊그제|그저께|그제/,
    resolve: (_, today) => dayPeriod(addDays(today, -2), "그저께"),
  },
  {
    re: /어제|어저께/,
    resolve: (_, today) => dayPeriod(addDays(today, -1), "어제"),
  },
  { re: /오늘/, resolve: (_, today) => dayPeriod(today, "오늘") },
  {
    re: new RegExp(`(지난|저번)\\s*${WEEK}`),
    resolve: (_, today) => weekPeriod(today, -1, "지난주"),
  },
  {
    re: new RegExp(`(이번|금)\\s*${WEEK}`),
    resolve: (_, today) => weekPeriod(today, 0, "이번 주"),
  },
  {
    re: /(지난|저번)\s*달|전달|전월/,
    resolve: (_, today) => shiftedMonthPeriod(today, -1),
  },
  {
    re: /이번\s*달|이달|당월/,
    resolve: (_, today) => shiftedMonthPeriod(today, 0),
  },
  {
    re: /올해|금년/,
    resolve: (_, today) => yearPeriod(Number(today.slice(0, 4))),
  },
  {
    re: /작년|지난\s*해/,
    resolve: (_, today) => yearPeriod(Number(today.slice(0, 4)) - 1),
  },
];

/** 기간 표현이 없으면 이번 달로 봅니다. */
export function resolveStatsPeriod(
  text: string,
  today: string,
): StatsPeriodMatch {
  let rest = text;
  const found: Array<StatsPeriod | null> = [];
  for (const rule of RULES) {
    for (let m = rest.match(rule.re); m; m = rest.match(rule.re)) {
      found.push(rule.resolve(m, today));
      rest = rest.replace(rule.re, " ");
    }
  }
  if (found.length === 0) {
    return { period: shiftedMonthPeriod(today, 0), rest };
  }
  // 기간이 둘 이상이면(비교 질문 등) 하나로 정하지 않음
  return { period: found.length === 1 ? found[0] : null, rest };
}

export function filterByPeriod<T extends { date: string }>(
  rows: T[],
  period: Pick<StatsPeriod, "start" | "end">,
) {
  return rows.filter(
    (row) => row.date >= period.start && row.date <= period.end,
  );
}
