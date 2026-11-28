import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { loadRules } from "../../src/config.js";
import { openDb } from "../../src/db/schema.js";
import { runWeeklySnapshot } from "../../src/jobs/weekly-snapshot.js";
import { aiWeekCount } from "../../src/race/ai-progress.js";
import { weekKey } from "../../src/time.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);
const rules = loadRules(RULES_FIXTURE);

const DAY_MS = 86400000;
const MINUTE_MS = 60 * 1000;
// 北京时间 2026-11-23（周一）00:00
const W1 = Date.UTC(2026, 10, 22, 16, 0, 0);
const W2 = W1 + 7 * DAY_MS;

type Db = ReturnType<typeof openDb>;

let inviteSeq = 0;

function insertPlayer(db: Db, openid: string): number {
  return Number(
    db
      .prepare("INSERT INTO players (openid, created_at) VALUES (?, ?)")
      .run(openid, 0).lastInsertRowid,
  );
}

function insertRoom(db: Db, ownerId: number, createdAt: number): number {
  inviteSeq += 1;
  return Number(
    db
      .prepare(
        "INSERT INTO rooms (owner_id, invite_code, created_at) VALUES (?, ?, ?)",
      )
      .run(ownerId, `invite-${inviteSeq}`, createdAt).lastInsertRowid,
  );
}

function insertMember(
  db: Db,
  roomId: number,
  playerId: number,
  joinedAt: number,
): void {
  db.prepare(
    "INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)",
  ).run(roomId, playerId, joinedAt);
}

function insertAi(
  db: Db,
  roomId: number,
  level: "easy" | "normal" | "hard",
  seed: number,
  addedAt: number,
): void {
  db.prepare(
    "INSERT INTO room_ais (room_id, level, seed, added_at) VALUES (?, ?, ?, ?)",
  ).run(roomId, level, seed, addedAt);
}

function insertVisits(
  db: Db,
  playerId: number,
  week: string,
  cells: string[],
): void {
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
  );
  for (const cell of cells) {
    stmt.run(playerId, week, cell);
  }
}

function insertBasicFixture(db: Db) {
  const a = insertPlayer(db, "a");
  const b = insertPlayer(db, "b");

  const roomId = insertRoom(db, a, W1 - DAY_MS);
  insertMember(db, roomId, a, W1 - DAY_MS);
  insertMember(db, roomId, b, W1 - DAY_MS);

  const aiLevel = "normal" as const;
  const aiSeed = 12345;
  const aiAddedAt = W2 - 1;
  insertAi(db, roomId, aiLevel, aiSeed, aiAddedAt);

  insertVisits(db, a, weekKey(W1), ["a1", "a2", "a3", "a4", "a5"]);
  insertVisits(db, b, weekKey(W1), ["b1", "b2", "b3", "b4", "b5"]);

  return { a, b, roomId, aiLevel, aiSeed, aiAddedAt };
}

describe("runWeeklySnapshot 周赛快照与成绩", () => {
  it("两真人 + 1 个 AI：真人同分并列第一，AI 按 aiWeekCount 计数，成绩写入 week_results", () => {
    const db = openDb(":memory:");
    const { a, b, roomId, aiLevel, aiSeed, aiAddedAt } = insertBasicFixture(db);

    const now = W2 + 3 * MINUTE_MS;
    const result = runWeeklySnapshot(db, rules, now);

    expect(result.rooms).toBe(1);
    expect(result.players).toBe(2);

    const rows = db
      .prepare(
        `SELECT seat, player_id AS playerId, name, is_ai AS isAi, count, rank
           FROM room_week_ranks WHERE room_id = ? AND week = ? ORDER BY seat`,
      )
      .all(roomId, weekKey(W1)) as Array<{
      seat: number;
      playerId: number | null;
      name: string;
      isAi: number;
      count: number;
      rank: number;
    }>;

    expect(rows).toHaveLength(3);

    const aRow = rows.find((r) => r.playerId === a)!;
    const bRow = rows.find((r) => r.playerId === b)!;
    const aiRow = rows.find((r) => r.isAi === 1)!;

    expect(aRow.rank).toBe(1);
    expect(bRow.rank).toBe(1);
    expect(aiRow.count).toBe(
      aiWeekCount(rules.aiTargetNormal, aiSeed, aiAddedAt, W2 - 1),
    );

    const results = db
      .prepare("SELECT player_id AS playerId, week, count FROM week_results WHERE week = ?")
      .all(weekKey(W1)) as Array<{ playerId: number; week: string; count: number }>;
    expect(results).toHaveLength(2);
    expect(results.find((r) => r.playerId === a)!.count).toBe(5);
    expect(results.find((r) => r.playerId === b)!.count).toBe(5);

    db.close();
  });

  it("同一 now 再执行一次幂等，返回 rooms/players 均为 0，行数不变", () => {
    const db = openDb(":memory:");
    const { roomId } = insertBasicFixture(db);
    const now = W2 + 3 * MINUTE_MS;

    runWeeklySnapshot(db, rules, now);
    const second = runWeeklySnapshot(db, rules, now);

    expect(second).toEqual({ rooms: 0, players: 0 });

    const snapshotCount = (
      db
        .prepare("SELECT COUNT(*) AS count FROM room_week_ranks WHERE room_id = ? AND week = ?")
        .get(roomId, weekKey(W1)) as { count: number }
    ).count;
    const resultCount = (
      db
        .prepare("SELECT COUNT(*) AS count FROM week_results WHERE week = ?")
        .get(weekKey(W1)) as { count: number }
    ).count;
    expect(snapshotCount).toBe(3);
    expect(resultCount).toBe(2);

    db.close();
  });

  it("改显示名后再执行，已有快照不变", () => {
    const db = openDb(":memory:");
    const { a, roomId } = insertBasicFixture(db);
    const now = W2 + 3 * MINUTE_MS;
    runWeeklySnapshot(db, rules, now);

    const before = db
      .prepare(
        "SELECT name FROM room_week_ranks WHERE room_id = ? AND week = ? AND player_id = ?",
      )
      .get(roomId, weekKey(W1), a) as { name: string };

    db.prepare("UPDATE display_names SET name = ? WHERE player_id = ?").run(
      "改后的名字",
      a,
    );

    const result = runWeeklySnapshot(db, rules, W2 + DAY_MS);
    expect(result).toEqual({ rooms: 0, players: 0 });

    const after = db
      .prepare(
        "SELECT name FROM room_week_ranks WHERE room_id = ? AND week = ? AND player_id = ?",
      )
      .get(roomId, weekKey(W1), a) as { name: string };
    expect(after.name).toBe(before.name);

    db.close();
  });

  it("跨周归属：W1 周的格子计入、W2 周的格子不计入", () => {
    const db = openDb(":memory:");
    const a = insertPlayer(db, "a");
    const roomId = insertRoom(db, a, W1 - DAY_MS);
    insertMember(db, roomId, a, W1 - DAY_MS);

    insertVisits(db, a, weekKey(W1), ["w1cell"]);
    insertVisits(db, a, weekKey(W2), ["w2cell"]);

    const now = W2 + MINUTE_MS;
    const result = runWeeklySnapshot(db, rules, now);
    expect(result.rooms).toBe(1);

    const row = db
      .prepare(
        "SELECT count FROM room_week_ranks WHERE room_id = ? AND week = ? AND player_id = ?",
      )
      .get(roomId, weekKey(W1), a) as { count: number };
    expect(row.count).toBe(1);

    db.close();
  });

  it("W2 之后才加入的成员与 AI 不进 W1 快照", () => {
    const db = openDb(":memory:");
    const a = insertPlayer(db, "a");
    const c = insertPlayer(db, "c");
    const roomId = insertRoom(db, a, W1);
    insertMember(db, roomId, a, W1);
    insertMember(db, roomId, c, W2 + MINUTE_MS);
    insertAi(db, roomId, "normal", 1, W2 + MINUTE_MS);

    insertVisits(db, a, weekKey(W1), ["a1"]);

    const now = W2 + 2 * MINUTE_MS;
    const result = runWeeklySnapshot(db, rules, now);
    expect(result.rooms).toBe(1);

    const rows = db
      .prepare(
        "SELECT player_id AS playerId, is_ai AS isAi FROM room_week_ranks WHERE room_id = ? AND week = ?",
      )
      .all(roomId, weekKey(W1)) as Array<{ playerId: number | null; isAi: number }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.playerId).toBe(a);
    expect(rows[0]?.isAi).toBe(0);

    db.close();
  });

  it("没有符合条件的成员或房间在 W2 之后才建，不写快照", () => {
    const db = openDb(":memory:");

    const owner = insertPlayer(db, "owner");
    const room1 = insertRoom(db, owner, W1);
    insertMember(db, room1, owner, W2 + MINUTE_MS);

    const lateOwner = insertPlayer(db, "late");
    const room2 = insertRoom(db, lateOwner, W2 + MINUTE_MS);
    insertMember(db, room2, lateOwner, W2 + MINUTE_MS);

    const now = W2 + 2 * MINUTE_MS;
    const result = runWeeklySnapshot(db, rules, now);
    expect(result).toEqual({ rooms: 0, players: 0 });

    const count = (
      db.prepare("SELECT COUNT(*) AS count FROM room_week_ranks").get() as {
        count: number;
      }
    ).count;
    expect(count).toBe(0);

    db.close();
  });
});
