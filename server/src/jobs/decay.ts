import type { DatabaseSync } from "node:sqlite";

import type { RulesConfig } from "../config.js";
import { tx } from "../db/schema.js";
import { decayCell } from "../rules/decay.js";
import type { CellState } from "../rules/settle.js";

/** 自然降防结果：decayed 为防御减 1 的格子数，removed 为变无主后被删除的行数 */
export interface DecayResult {
  decayed: number;
  removed: number;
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

/**
 * 对所有 player 格执行自然降防。幂等：第二次执行不会再次改变数据。
 */
export function runDecay(
  db: DatabaseSync,
  rules: RulesConfig,
  now: number,
): DecayResult {
  return tx(db, () => {
    const rows = db
      .prepare(
        `SELECT id, kind, owner_id AS ownerId, defense,
                last_outdoor_at AS lastOutdoorAt, resource_since AS resourceSince,
                wild_initial_defense AS wildInitialDefense, wild_recovered_at AS wildRecoveredAt
           FROM cells WHERE kind = 'player'`,
      )
      .all() as unknown as CellRow[];

    const update = db.prepare(
      "UPDATE cells SET defense = ?, last_outdoor_at = ? WHERE id = ?",
    );
    const del = db.prepare("DELETE FROM cells WHERE id = ?");

    let decayed = 0;
    let removed = 0;

    for (const row of rows) {
      const cell: CellState = {
        kind: row.kind,
        ownerId: row.ownerId,
        defense: row.defense,
        lastOutdoorAt: row.lastOutdoorAt,
        resourceSince: row.resourceSince,
        wildInitialDefense: row.wildInitialDefense,
        wildRecoveredAt: row.wildRecoveredAt,
      };

      const result = decayCell(cell, now, rules);
      if (result === "unchanged") continue;

      if (result === null) {
        del.run(row.id);
        removed++;
      } else {
        update.run(result.defense, result.lastOutdoorAt, row.id);
        decayed++;
      }
    }

    return { decayed, removed };
  });
}
