import type { DatabaseSync } from "node:sqlite";

import { generateDefaultName } from "../race/names.js";

/** 有显示名直接返回；没有则生成默认名并插入后返回 */
export function ensureDisplayName(
  db: DatabaseSync,
  playerId: number,
  now: number,
): string {
  const row = db
    .prepare("SELECT name FROM display_names WHERE player_id = ?")
    .get(playerId) as { name: string } | undefined;

  if (row !== undefined) {
    return row.name;
  }

  const name = generateDefaultName();
  db.prepare(
    "INSERT INTO display_names (player_id, name, updated_at) VALUES (?, ?, ?)",
  ).run(playerId, name, now);

  return name;
}

/** 某玩家某周去过的不同格子数 */
export function weekCount(
  db: DatabaseSync,
  playerId: number,
  week: string,
): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count FROM week_visits WHERE player_id = ? AND week = ?",
    )
    .get(playerId, week) as { count: number };

  return row.count;
}
