import type { DatabaseSync } from "node:sqlite";

import { dayKey } from "../time.js";

const DAY_MS = 86400000;

/** 某个北京时间日期的运营统计，只含计数，不含玩家 ID 与坐标 */
export interface DayStats {
  day: string;
  dau: number;
  runStart: number;
  closed: number;
  openEnded: number;
  void: Record<string, number>;
  rejected: Record<string, number>;
}

interface CountRow {
  count: number;
}

interface ReasonRow {
  reason: string | null;
  count: number;
}

/**
 * 从 events 统计某个北京时间日期的运营数据。
 * 只返回计数，结果里不出现玩家 ID、坐标。
 */
export function computeDayStats(db: DatabaseSync, day: string): DayStats {
  const dau = (
    db
      .prepare(
        "SELECT COUNT(DISTINCT player_id) AS count FROM events WHERE day = ?",
      )
      .get(day) as unknown as CountRow
  ).count;

  const typeRows = db
    .prepare("SELECT type, COUNT(*) AS count FROM events WHERE day = ? GROUP BY type")
    .all(day) as Array<{ type: string; count: number }>;
  const typeCount = new Map(typeRows.map((r) => [r.type, Number(r.count)]));

  const voidRows = db
    .prepare(
      "SELECT reason, COUNT(*) AS count FROM events WHERE day = ? AND type = 'void' GROUP BY reason",
    )
    .all(day) as unknown as ReasonRow[];

  const rejectedRows = db
    .prepare(
      "SELECT reason, COUNT(*) AS count FROM events WHERE day = ? AND type = 'point_rejected' GROUP BY reason",
    )
    .all(day) as unknown as ReasonRow[];

  return {
    day,
    dau: Number(dau),
    runStart: typeCount.get("run_start") ?? 0,
    closed: typeCount.get("closed") ?? 0,
    openEnded: typeCount.get("open_ended") ?? 0,
    void: groupByReason(voidRows),
    rejected: groupByReason(rejectedRows),
  };
}

/**
 * 计算前一天（北京时间）的统计并写入 daily_stats；已存在则覆盖。
 */
export function runDailyStats(db: DatabaseSync, now: number): DayStats {
  const day = dayKey(now - DAY_MS);
  const stats = computeDayStats(db, day);

  db.prepare(
    `INSERT INTO daily_stats (day, json) VALUES (?, ?)
     ON CONFLICT(day) DO UPDATE SET json = excluded.json`,
  ).run(day, JSON.stringify(stats));

  return stats;
}

function groupByReason(rows: ReasonRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    out[row.reason ?? ""] = Number(row.count);
  }
  return out;
}
