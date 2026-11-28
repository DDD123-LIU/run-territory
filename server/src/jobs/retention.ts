import type { DatabaseSync } from "node:sqlite";

import type { RulesConfig } from "../config.js";
import { tx } from "../db/schema.js";
import { dayKey, weekKey } from "../time.js";

const DAY_MS = 86400000;

/** 各表本轮删除/改写的行数 */
export interface RetentionResult {
  points: number;
  dailyEffects: number;
  weekVisits: number;
  events: number;
  sessions: number;
  /** 本轮去掉 result_json 中 cells 字段的局数 */
  runResults: number;
  /** 本轮删除的过期房间周榜快照行数 */
  roomWeekRanks: number;
}

/**
 * 按保留期删除过期数据。幂等：同一时刻重复执行第二次不再删除任何行。
 */
export function runRetention(
  db: DatabaseSync,
  rules: RulesConfig,
  now: number,
): RetentionResult {
  return tx(db, () => {
    // 1. 打点坐标：删除过期点，并清空过期局的起点坐标
    const pointCutoff = now - rules.pointRetentionDays * DAY_MS;
    const deletedPoints = db
      .prepare("DELETE FROM points WHERE server_time < ?")
      .run(pointCutoff);
    db.prepare(
      "UPDATE runs SET origin_lat = NULL, origin_lng = NULL WHERE started_at < ?",
    ).run(pointCutoff);

    // 1b. 过期局的格子清单：去掉 result_json 里的 cells 字段（保留计数），幂等
    const oldRuns = db
      .prepare(
        "SELECT id, result_json AS resultJson FROM runs WHERE started_at < ? AND result_json IS NOT NULL",
      )
      .all(pointCutoff) as unknown as { id: number; resultJson: string }[];
    const updateResult = db.prepare(
      "UPDATE runs SET result_json = ? WHERE id = ?",
    );
    let runResults = 0;
    for (const run of oldRuns) {
      const next = stripCells(run.resultJson);
      if (next === null) continue;
      updateResult.run(next, run.id);
      runResults++;
    }

    // 2. 每日生效记录
    const deletedEffects = db
      .prepare("DELETE FROM cell_daily_effects WHERE day < ?")
      .run(dayKey(now - 2 * DAY_MS));

    // 3. 本周去过的格子：只保留本周与上周
    const deletedVisits = db
      .prepare("DELETE FROM week_visits WHERE week < ?")
      .run(weekKey(now - 7 * DAY_MS));

    // 4. 事件
    const deletedEvents = db
      .prepare("DELETE FROM events WHERE day < ?")
      .run(dayKey(now - 90 * DAY_MS));

    // 5. 过期令牌
    const deletedSessions = db
      .prepare("DELETE FROM sessions WHERE expires_at < ?")
      .run(now);

    // 6. 过期房间周榜快照：删 14 天前那周；week_results 长期保留不删
    const deletedRoomWeekRanks = db
      .prepare("DELETE FROM room_week_ranks WHERE week < ?")
      .run(weekKey(now - 14 * DAY_MS));

    return {
      points: Number(deletedPoints.changes),
      dailyEffects: Number(deletedEffects.changes),
      weekVisits: Number(deletedVisits.changes),
      events: Number(deletedEvents.changes),
      sessions: Number(deletedSessions.changes),
      runResults,
      roomWeekRanks: Number(deletedRoomWeekRanks.changes),
    };
  });
}

/** 去掉 result_json 里的 cells 字段；无 cells 或无法解析时返回 null（不改动） */
function stripCells(json: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  if (!("cells" in obj)) return null;

  delete obj.cells;
  return JSON.stringify(obj);
}
