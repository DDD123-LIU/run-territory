import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { openDb, tx } from "../../src/db/schema.js";

const TABLES = [
  "players",
  "sessions",
  "consents",
  "runs",
  "points",
  "cells",
  "cell_daily_effects",
  "week_visits",
  "events",
  "daily_stats",
];

function insertPlayer(db: ReturnType<typeof openDb>, openid = "openid-1"): number {
  const info = db
    .prepare("INSERT INTO players (openid, created_at) VALUES (?, ?)")
    .run(openid, Date.now());
  return Number(info.lastInsertRowid);
}

describe("openDb", () => {
  it("建出全部 10 张表", () => {
    const db = openDb(":memory:");

    const rows = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as { name: string }[];
    const names = rows.map((row) => row.name);

    for (const table of TABLES) {
      expect(names).toContain(table);
    }
    expect(names).toHaveLength(TABLES.length);

    db.close();
  });

  it("重复打开同一路径不报错", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "db-")), "app.db");

    const first = openDb(file);
    first.close();

    expect(() => {
      const second = openDb(file);
      second.close();
    }).not.toThrow();
  });

  it("同一玩家不能同时有两局 active", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    const insertRun = db.prepare(
      "INSERT INTO runs (player_id, status, started_at) VALUES (?, 'active', ?)",
    );

    insertRun.run(playerId, Date.now());

    expect(() => insertRun.run(playerId, Date.now())).toThrow();

    db.close();
  });

  it("cells 约束：player 类必须有 owner，defense 必须在 1..3", () => {
    const db = openDb(":memory:");

    expect(() =>
      db
        .prepare(
          "INSERT INTO cells (id, kind, owner_id, defense) VALUES (?, 'player', NULL, 1)",
        )
        .run("cell-a"),
    ).toThrow();

    const playerId = insertPlayer(db);

    expect(() =>
      db
        .prepare(
          "INSERT INTO cells (id, kind, owner_id, defense) VALUES (?, 'player', ?, 0)",
        )
        .run("cell-b", playerId),
    ).toThrow();

    db.close();
  });
});

describe("tx", () => {
  it("中途抛错时数据回滚", () => {
    const db = openDb(":memory:");

    expect(() =>
      tx(db, () => {
        insertPlayer(db, "openid-rollback");
        throw new Error("故意失败");
      }),
    ).toThrow("故意失败");

    const row = db
      .prepare("SELECT COUNT(*) AS count FROM players")
      .get() as { count: number };

    expect(row.count).toBe(0);

    db.close();
  });
});
