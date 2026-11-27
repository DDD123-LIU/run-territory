import type { DatabaseSync } from "node:sqlite";

import type { RulesConfig } from "../config.js";
import { readRunPoints, settleRun } from "../db/settle-tx.js";
import { tx } from "../db/schema.js";

/**
 * 结算所有已超时的一局（按未成圈结束）。
 * 幂等：结算过的一局不再是 active，再次执行不会重复结算。
 */
export function settleTimedOutRuns(
  db: DatabaseSync,
  rules: RulesConfig,
  now: number,
): number {
  const runs = db
    .prepare(
      `SELECT id, player_id AS playerId, started_at AS startedAt
         FROM runs WHERE status = 'active' AND ? - started_at > ?`,
    )
    .all(now, rules.runTimeoutMinutes * 60000) as {
    id: number;
    playerId: number;
    startedAt: number;
  }[];

  for (const run of runs) {
    const points = readRunPoints(db, run.id);
    tx(db, () =>
      settleRun(db, {
        runId: run.id,
        playerId: run.playerId,
        now,
        status: "open_ended",
        polygon: null,
        outside: points.map((p) => ({ lat: p.lat, lng: p.lng })),
        rules,
      }),
    );
  }

  return runs.length;
}
