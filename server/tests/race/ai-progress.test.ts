import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { aiWeekCount } from "../../src/race/ai-progress.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

/** 从 fixture 读取三个难度目标，不写死真实数 */
function targets(): { easy: number; normal: number; hard: number } {
  const raw = JSON.parse(readFileSync(RULES_FIXTURE, "utf8")) as {
    aiTargetEasy: number;
    aiTargetNormal: number;
    aiTargetHard: number;
  };
  return {
    easy: raw.aiTargetEasy,
    normal: raw.aiTargetNormal,
    hard: raw.aiTargetHard,
  };
}

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

// 北京时间 2026-11-23（周一）0:00 = UTC 2026-11-22 16:00
const MONDAY_UTC = Date.UTC(2026, 10, 22, 16, 0, 0);

describe("aiWeekCount", () => {
  it("周一 6:59 → 0；周一 7:00 → 0；周一 22:00 与周二 6:59 相同", () => {
    const target = targets().normal;

    expect(
      aiWeekCount(target, 1, MONDAY_UTC, MONDAY_UTC + 6 * HOUR + 59 * MINUTE),
    ).toBe(0);
    expect(aiWeekCount(target, 1, MONDAY_UTC, MONDAY_UTC + 7 * HOUR)).toBe(0);

    const at22 = aiWeekCount(target, 1, MONDAY_UTC, MONDAY_UTC + 22 * HOUR);
    const tue659 = aiWeekCount(
      target,
      1,
      MONDAY_UTC,
      MONDAY_UTC + 30 * HOUR + 59 * MINUTE,
    );
    expect(at22).toBe(tue659);
  });

  it("周一 7:00–22:00 每 10 分钟取一次结果单调不减，22:00 后不再增", () => {
    const target = targets().normal;

    let prev = aiWeekCount(target, 1, MONDAY_UTC, MONDAY_UTC + 7 * HOUR);
    for (let m = 0; m <= 900; m += 10) {
      const now = MONDAY_UTC + 7 * HOUR + m * MINUTE;
      const current = aiWeekCount(target, 1, MONDAY_UTC, now);
      expect(current).toBeGreaterThanOrEqual(prev);
      prev = current;
    }

    const at22 = aiWeekCount(target, 1, MONDAY_UTC, MONDAY_UTC + 22 * HOUR);
    expect(
      aiWeekCount(target, 1, MONDAY_UTC, MONDAY_UTC + 23 * HOUR),
    ).toBe(at22);
  });

  it("同参数两次结果相同；5 个 seed 至少两个不同", () => {
    const target = targets().normal;

    const first = aiWeekCount(target, 42, MONDAY_UTC, MONDAY_UTC + 22 * HOUR);
    const second = aiWeekCount(target, 42, MONDAY_UTC, MONDAY_UTC + 22 * HOUR);
    expect(first).toBe(second);

    const results = new Set(
      [0, 1, 2, 3, 4].map((seed) =>
        aiWeekCount(target, seed, MONDAY_UTC, MONDAY_UTC + 22 * HOUR),
      ),
    );
    expect(results.size).toBeGreaterThanOrEqual(2);
  });

  it("周一 0:00 加入，周日 23:59 结果在 [floor(0.7×target), ceil(1.3×target)]", () => {
    const { easy, normal, hard } = targets();
    const sunday = MONDAY_UTC + (6 * 24 + 23) * HOUR + 59 * MINUTE;

    for (const target of [easy, normal, hard]) {
      for (let seed = 0; seed < 20; seed++) {
        const value = aiWeekCount(target, seed, MONDAY_UTC, sunday);
        expect(value).toBeGreaterThanOrEqual(Math.floor(0.7 * target));
        expect(value).toBeLessThanOrEqual(Math.ceil(1.3 * target));
      }
    }
  });

  it("周三 12:00 加入：周三 11:59 为 0，周日 23:59 小于周一加入者", () => {
    const target = targets().normal;
    const seed = 7;
    const wednesdayJoin = MONDAY_UTC + (2 * 24 + 12) * HOUR;
    const sunday = MONDAY_UTC + (6 * 24 + 23) * HOUR + 59 * MINUTE;

    expect(
      aiWeekCount(
        target,
        seed,
        wednesdayJoin,
        MONDAY_UTC + (2 * 24 + 11) * HOUR + 59 * MINUTE,
      ),
    ).toBe(0);

    expect(aiWeekCount(target, seed, wednesdayJoin, sunday)).toBeLessThan(
      aiWeekCount(target, seed, MONDAY_UTC, sunday),
    );
  });

  it("下周一 6:00 → 0（跨周归零）", () => {
    const target = targets().normal;
    const nextMonday6 = MONDAY_UTC + (7 * 24 + 6) * HOUR;

    expect(aiWeekCount(target, 1, MONDAY_UTC, nextMonday6)).toBe(0);
  });
});
