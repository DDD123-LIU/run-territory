import { createHash } from "node:crypto";

import { dayKey, weekKey } from "../time.js";

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** 北京时间 7:00–22:00 的分钟数 */
const WINDOW_MINUTES = 15 * 60;

/** 由 "YYYY-MM-DD" 换算该北京日 0:00 对应的 UTC 毫秒 */
function dayStartUtc(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return Date.UTC(year, month - 1, date) - BEIJING_OFFSET_MS;
}

/** seed:day 的 SHA-256 前 4 字节按无符号大端整数归一化到 [0, 1) */
function hash01(seed: number, day: string): number {
  const digest = createHash("sha256").update(`${seed}:${day}`).digest();
  return digest.readUInt32BE(0) / 0x100000000;
}

/**
 * AI 陪跑本周格子数。时间均为 UTC 毫秒，按北京时间切日/切周。
 * 仅在北京时间每天 7:00–22:00 增长，单调不减；跨入新周后从 0 开始。
 */
export function aiWeekCount(
  target: number,
  seed: number,
  addedAt: number,
  now: number,
): number {
  const weekStart = dayStartUtc(weekKey(now));
  const start = Math.max(addedAt, weekStart);

  if (now <= start) {
    return 0;
  }

  let total = 0;
  let day = dayKey(start);

  for (;;) {
    const dayStart = dayStartUtc(day);
    const nextDayStart = dayStart + DAY_MS;
    const windowStart = dayStart + 7 * HOUR_MS;
    const windowEnd = dayStart + 22 * HOUR_MS;

    const activeStart = Math.max(windowStart, start);
    const activeEnd = Math.min(windowEnd, now);

    if (activeEnd > activeStart) {
      const minutes = (activeEnd - activeStart) / (60 * 1000);
      const h = hash01(seed, day);
      const f = 0.7 + 0.6 * h;
      total += (target / 7) * f * (minutes / WINDOW_MINUTES);
    }

    if (nextDayStart > now) {
      break;
    }
    day = dayKey(nextDayStart);
  }

  return Math.floor(total);
}
