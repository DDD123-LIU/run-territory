/** 北京时间相对 UTC 的固定偏移（UTC+8，无夏令时） */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function format(year: number, month: number, date: number): string {
  return `${year}-${pad(month)}-${pad(date)}`;
}

/**
 * 返回该时刻的北京时间日期，格式 "YYYY-MM-DD"。
 * 入参与存储时间一致，都是 UTC 毫秒整数。
 */
export function dayKey(ms: number): string {
  const beijing = new Date(ms + BEIJING_OFFSET_MS);
  return format(
    beijing.getUTCFullYear(),
    beijing.getUTCMonth() + 1,
    beijing.getUTCDate(),
  );
}

/**
 * 返回该时刻所在周的周一日期，格式 "YYYY-MM-DD"（北京时间）。
 * 周一 0:00 开始，周日 24:00 结束。
 */
export function weekKey(ms: number): string {
  const beijing = new Date(ms + BEIJING_OFFSET_MS);
  // getUTCDay：0 为周日；换算成"距本周一的天数"
  const daysFromMonday = (beijing.getUTCDay() + 6) % 7;
  const monday = new Date(
    Date.UTC(
      beijing.getUTCFullYear(),
      beijing.getUTCMonth(),
      beijing.getUTCDate(),
    ) -
      daysFromMonday * DAY_MS,
  );
  return format(
    monday.getUTCFullYear(),
    monday.getUTCMonth() + 1,
    monday.getUTCDate(),
  );
}
