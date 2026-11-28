import type { DatabaseSync } from "node:sqlite";

import { dayKey, weekKey } from "../time.js";

const DAY_MS = 86400000;
const HOUR_MS = 60 * 60 * 1000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 周赛相关计数 */
export interface RaceStats {
  rooms: number;
  roomPlayers: number;
  activeRoomPlayers: number;
}

/** 某个北京时间日期的运营统计，只含计数，不含玩家 ID 与坐标 */
export interface DayStats {
  day: string;
  dau: number;
  runStart: number;
  closed: number;
  openEnded: number;
  void: Record<string, number>;
  rejected: Record<string, number>;
  race: RaceStats;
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

  const raceWeek = weekKey(dayNoonUtc(day));
  const rooms = (
    db.prepare("SELECT COUNT(*) AS count FROM rooms").get() as unknown as CountRow
  ).count;
  const roomPlayers = (
    db
      .prepare("SELECT COUNT(DISTINCT player_id) AS count FROM room_members")
      .get() as unknown as CountRow
  ).count;
  const activeRoomPlayers = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT player_id) AS count FROM room_members
          WHERE player_id IN (SELECT DISTINCT player_id FROM week_visits WHERE week = ?)`,
      )
      .get(raceWeek) as unknown as CountRow
  ).count;

  return {
    day,
    dau: Number(dau),
    runStart: typeCount.get("run_start") ?? 0,
    closed: typeCount.get("closed") ?? 0,
    openEnded: typeCount.get("open_ended") ?? 0,
    void: groupByReason(voidRows),
    rejected: groupByReason(rejectedRows),
    race: {
      rooms: Number(rooms),
      roomPlayers: Number(roomPlayers),
      activeRoomPlayers: Number(activeRoomPlayers),
    },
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

/** 由 "YYYY-MM-DD" 换算该北京日中午 12:00 对应的 UTC 毫秒 */
function dayNoonUtc(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return Date.UTC(year, month - 1, date) + 12 * HOUR_MS - BEIJING_OFFSET_MS;
}

function groupByReason(rows: ReasonRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    out[row.reason ?? ""] = Number(row.count);
  }
  return out;
}
