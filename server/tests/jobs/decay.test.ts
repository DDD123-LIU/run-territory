import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { loadRules } from "../../src/config.js";
import { openDb } from "../../src/db/schema.js";
import { runDecay } from "../../src/jobs/decay.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);
const rules = loadRules(RULES_FIXTURE);

const DAY_MS = 86400000;

function insertPlayer(db: ReturnType<typeof openDb>): number {
  return Number(
    db
      .prepare("INSERT INTO players (openid, created_at) VALUES (?, ?)")
      .run("openid-decay", 0).lastInsertRowid,
  );
}

function insertCell(
  db: ReturnType<typeof openDb>,
  id: string,
  kind: "player" | "wild",
  ownerId: number | null,
  defense: number,
  lastOutdoorAt: number | null,
): void {
  db.prepare(
    "INSERT INTO cells (id, kind, owner_id, defense, last_outdoor_at) VALUES (?, ?, ?, ?, ?)",
  ).run(id, kind, ownerId, defense, lastOutdoorAt);
}

describe("runDecay 自然降防", () => {
  it("差 1 毫秒满周期不变；正好满周期防御减 1 且 last_outdoor_at 前移一个周期", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    insertCell(db, "cell-a", "player", playerId, 3, 0);

    const before = runDecay(db, rules, rules.decayDays * DAY_MS - 1);
    expect(before).toEqual({ decayed: 0, removed: 0 });

    const after = runDecay(db, rules, rules.decayDays * DAY_MS);
    expect(after).toEqual({ decayed: 1, removed: 0 });

    const cell = db
      .prepare(
        "SELECT defense, last_outdoor_at AS lastOutdoorAt FROM cells WHERE id = 'cell-a'",
      )
      .get() as { defense: number; lastOutdoorAt: number };

    expect(cell.defense).toBe(2);
    expect(cell.lastOutdoorAt).toBe(rules.decayDays * DAY_MS);

    db.close();
  });

  it("防御为 1 且满周期时该行被删除", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    insertCell(db, "cell-a", "player", playerId, 1, 0);

    const result = runDecay(db, rules, rules.decayDays * DAY_MS);
    expect(result).toEqual({ decayed: 0, removed: 1 });

    const count = (
      db.prepare("SELECT COUNT(*) AS count FROM cells WHERE id = 'cell-a'").get() as {
        count: number;
      }
    ).count;
    expect(count).toBe(0);

    db.close();
  });

  it("野生格不被处理", () => {
    const db = openDb(":memory:");
    insertCell(db, "wild-a", "wild", null, 1, null);

    const result = runDecay(db, rules, rules.decayDays * DAY_MS);
    expect(result).toEqual({ decayed: 0, removed: 0 });

    const count = (
      db.prepare("SELECT COUNT(*) AS count FROM cells WHERE id = 'wild-a'").get() as {
        count: number;
      }
    ).count;
    expect(count).toBe(1);

    db.close();
  });

  it("同一 now 连续执行两次，第二次 decayed 与 removed 都为 0", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    insertCell(db, "cell-a", "player", playerId, 2, 0);

    const first = runDecay(db, rules, rules.decayDays * DAY_MS);
    expect(first).toEqual({ decayed: 1, removed: 0 });

    const second = runDecay(db, rules, rules.decayDays * DAY_MS);
    expect(second).toEqual({ decayed: 0, removed: 0 });

    db.close();
  });
});
