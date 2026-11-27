import type { DatabaseSync } from "node:sqlite";

import type { RulesConfig } from "../config.js";
import { runCells } from "../rules/cells.js";
import { settleCells, type CellState, type Outcome } from "../rules/settle.js";
import type { LatLng } from "../rules/types.js";
import { dayKey, weekKey } from "../time.js";

/** 已入库的有效打点（按 seq 排序） */
export interface StoredPoint {
  seq: number;
  lat: number;
  lng: number;
  accuracy: number;
  speed: number;
  serverTime: number;
  clientTime: number | null;
}

/** 结算结果，与接口 2.2 的 result 一致 */
export interface RunResult {
  captured: number;
  reinforced: number;
  weakened: number;
  tooSmall: boolean;
  cells: { id: string; outcome: Outcome }[];
}

/** 按 seq 读取一局的全部有效点 */
export function readRunPoints(db: DatabaseSync, runId: number): StoredPoint[] {
  return db
    .prepare(
      `SELECT seq, lat, lng, accuracy, speed,
              server_time AS serverTime, client_time AS clientTime
         FROM points WHERE run_id = ? ORDER BY seq`,
    )
    .all(runId) as unknown as StoredPoint[];
}

/**
 * 结算一局并写库。需在 tx(db, ...) 内调用以保证原子性：
 * 成圈结算要与“插入本点”同事务，由调用方统一包事务。
 */
export function settleRun(
  db: DatabaseSync,
  args: {
    runId: number;
    playerId: number;
    now: number;
    status: "closed" | "open_ended";
    polygon: LatLng[] | null;
    outside: LatLng[];
    rules: RulesConfig;
  },
): RunResult {
  const { runId, playerId, now, status, polygon, outside, rules } = args;

  // 1. 参与结算的格子
  const { cells, tooSmall } = runCells({ polygon, outside, rules });

  // 2. 这些格子的当前状态
  const current = readCellStates(db, cells);

  // 3. 该玩家今天已生效的格子
  const day = dayKey(now);
  const effectedToday = readEffectedToday(db, playerId, cells, day);

  // 4. 逐格结算
  const settled = settleCells({
    playerId,
    now,
    cells,
    current,
    effectedToday,
    rules,
  });

  // 5. 写回格子状态（null 删除，否则 upsert）
  writeCellStates(db, settled.next);

  // 6. 本次处理（非 skipped_today）写入当日生效
  const insertDaily = db.prepare(
    "INSERT OR IGNORE INTO cell_daily_effects (player_id, cell_id, day) VALUES (?, ?, ?)",
  );
  for (const outcome of settled.outcomes) {
    if (outcome.outcome !== "skipped_today") {
      insertDaily.run(playerId, outcome.id, day);
    }
  }

  // 7. 到访记录写入周表
  const insertVisit = db.prepare(
    "INSERT OR IGNORE INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
  );
  for (const id of settled.visited) {
    insertVisit.run(playerId, weekKey(now), id);
  }

  const result: RunResult = {
    captured: settled.counts.captured,
    reinforced: settled.counts.reinforced,
    weakened: settled.counts.weakened,
    tooSmall,
    cells: settled.outcomes,
  };

  // 8. 更新一局状态与结果
  db.prepare(
    "UPDATE runs SET status = ?, ended_at = ?, result_json = ? WHERE id = ?",
  ).run(status, now, JSON.stringify(result), runId);

  // 9. 写事件（不含坐标）
  db.prepare(
    "INSERT INTO events (day, player_id, type, reason) VALUES (?, ?, ?, ?)",
  ).run(day, playerId, status, null);

  return result;
}

interface CellRow {
  id: string;
  kind: "player" | "wild";
  ownerId: number | null;
  defense: number;
  lastOutdoorAt: number | null;
  resourceSince: number | null;
  wildInitialDefense: number | null;
  wildRecoveredAt: number | null;
}

function readCellStates(db: DatabaseSync, cells: string[]): Map<string, CellState> {
  const map = new Map<string, CellState>();
  if (cells.length === 0) return map;

  const placeholders = cells.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT id, kind, owner_id AS ownerId, defense,
              last_outdoor_at AS lastOutdoorAt, resource_since AS resourceSince,
              wild_initial_defense AS wildInitialDefense, wild_recovered_at AS wildRecoveredAt
         FROM cells WHERE id IN (${placeholders})`,
    )
    .all(...cells) as unknown as CellRow[];

  for (const row of rows) {
    map.set(row.id, {
      kind: row.kind,
      ownerId: row.ownerId,
      defense: row.defense,
      lastOutdoorAt: row.lastOutdoorAt,
      resourceSince: row.resourceSince,
      wildInitialDefense: row.wildInitialDefense,
      wildRecoveredAt: row.wildRecoveredAt,
    });
  }

  return map;
}

function readEffectedToday(
  db: DatabaseSync,
  playerId: number,
  cells: string[],
  day: string,
): Set<string> {
  const set = new Set<string>();
  if (cells.length === 0) return set;

  const placeholders = cells.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT cell_id AS cellId FROM cell_daily_effects
        WHERE player_id = ? AND day = ? AND cell_id IN (${placeholders})`,
    )
    .all(playerId, day, ...cells) as { cellId: string }[];

  for (const row of rows) {
    set.add(row.cellId);
  }

  return set;
}

function writeCellStates(db: DatabaseSync, next: Map<string, CellState | null>): void {
  const del = db.prepare("DELETE FROM cells WHERE id = ?");
  const upsert = db.prepare(
    `INSERT INTO cells (id, kind, owner_id, defense, last_outdoor_at, resource_since, wild_initial_defense, wild_recovered_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       kind = excluded.kind,
       owner_id = excluded.owner_id,
       defense = excluded.defense,
       last_outdoor_at = excluded.last_outdoor_at,
       resource_since = excluded.resource_since,
       wild_initial_defense = excluded.wild_initial_defense,
       wild_recovered_at = excluded.wild_recovered_at`,
  );

  for (const [id, cell] of next) {
    if (cell === null) {
      del.run(id);
    } else {
      upsert.run(
        id,
        cell.kind,
        cell.ownerId,
        cell.defense,
        cell.lastOutdoorAt,
        cell.resourceSince,
        cell.wildInitialDefense,
        cell.wildRecoveredAt,
      );
    }
  }
}
