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
  "display_names",
  "rooms",
  "room_members",
  "room_ais",
  "room_week_ranks",
  "week_results",
];

function insertPlayer(db: ReturnType<typeof openDb>, openid = "openid-1"): number {
  const info = db
    .prepare("INSERT INTO players (openid, created_at) VALUES (?, ?)")
    .run(openid, Date.now());
  return Number(info.lastInsertRowid);
}

describe("openDb", () => {
  it("建出全部 16 张表", () => {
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

describe("周赛相关表", () => {
  function insertRoom(
    db: ReturnType<typeof openDb>,
    ownerId: number,
    inviteCode = "ABCDEF123456",
  ): number {
    return Number(
      db
        .prepare(
          "INSERT INTO rooms (owner_id, invite_code, created_at) VALUES (?, ?, ?)",
        )
        .run(ownerId, inviteCode, Date.now()).lastInsertRowid,
    );
  }

  it("room_ais.level 插入 'x' 报错", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    const roomId = insertRoom(db, playerId);

    expect(() =>
      db
        .prepare(
          "INSERT INTO room_ais (room_id, level, seed, added_at) VALUES (?, 'x', 0, ?)",
        )
        .run(roomId, Date.now()),
    ).toThrow();

    db.close();
  });

  it("rooms.invite_code 重复插入报错", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);

    insertRoom(db, playerId, "DUPCODE123456");

    expect(() => insertRoom(db, playerId, "DUPCODE123456")).toThrow();

    db.close();
  });

  it("room_members (room_id, player_id) 重复插入报错", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    const roomId = insertRoom(db, playerId);

    const insert = db.prepare(
      "INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)",
    );
    insert.run(roomId, playerId, Date.now());

    expect(() => insert.run(roomId, playerId, Date.now())).toThrow();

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
