import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { loadRules } from "../../src/config.js";
import { openDb } from "../../src/db/schema.js";
import { runRetention } from "../../src/jobs/retention.js";
import { dayKey, weekKey } from "../../src/time.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);
const rules = loadRules(RULES_FIXTURE);

const DAY_MS = 86400000;
// 北京时间 2026-11-25（周三）12:00
const NOW = Date.UTC(2026, 10, 25, 4, 0, 0);

function insertPlayer(db: ReturnType<typeof openDb>): number {
  return Number(
    db
      .prepare("INSERT INTO players (openid, created_at) VALUES (?, ?)")
      .run("openid-retention", 0).lastInsertRowid,
  );
}

function insertRun(
  db: ReturnType<typeof openDb>,
  playerId: number,
  status: string,
  startedAt: number,
  originLat: number,
  originLng: number,
): number {
  return Number(
    db
      .prepare(
        "INSERT INTO runs (player_id, status, started_at, origin_lat, origin_lng) VALUES (?, ?, ?, ?, ?)",
      )
      .run(playerId, status, startedAt, originLat, originLng).lastInsertRowid,
  );
}

function insertPoint(
  db: ReturnType<typeof openDb>,
  runId: number,
  seq: number,
  serverTime: number,
): void {
  db.prepare(
    "INSERT INTO points (run_id, seq, lat, lng, accuracy, speed, server_time, cell) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(runId, seq, 39.0, 116.0, 5, 1, serverTime, "cell-x");
}

describe("runRetention 数据保留", () => {
  it("刚好早于截止时间的点删除、刚好晚于的保留；旧局坐标清空、新局保留", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    const cutoff = NOW - rules.pointRetentionDays * DAY_MS;

    const oldRunId = insertRun(db, playerId, "closed", cutoff - 1, 39.0, 116.0);
    insertPoint(db, oldRunId, 1, cutoff - 1);

    const newRunId = insertRun(db, playerId, "closed", cutoff + 1, 40.0, 117.0);
    insertPoint(db, newRunId, 1, cutoff + 1);

    const result = runRetention(db, rules, NOW);
    expect(result.points).toBe(1);

    const points = db
      .prepare("SELECT run_id AS runId FROM points")
      .all() as { runId: number }[];
    expect(points).toHaveLength(1);
    expect(points[0]?.runId).toBe(newRunId);

    const oldRun = db
      .prepare("SELECT origin_lat AS originLat, origin_lng AS originLng FROM runs WHERE id = ?")
      .get(oldRunId) as { originLat: number | null; originLng: number | null };
    expect(oldRun.originLat).toBeNull();
    expect(oldRun.originLng).toBeNull();

    const newRun = db
      .prepare("SELECT origin_lat AS originLat, origin_lng AS originLng FROM runs WHERE id = ?")
      .get(newRunId) as { originLat: number | null; originLng: number | null };
    expect(newRun.originLat).toBe(40.0);
    expect(newRun.originLng).toBe(117.0);

    db.close();
  });

  it("cell_daily_effects：3 天前的删、昨天的留", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    const threeDaysAgo = dayKey(NOW - 3 * DAY_MS);
    const yesterday = dayKey(NOW - 1 * DAY_MS);

    db.prepare(
      "INSERT INTO cell_daily_effects (player_id, cell_id, day) VALUES (?, ?, ?)",
    ).run(playerId, "c1", threeDaysAgo);
    db.prepare(
      "INSERT INTO cell_daily_effects (player_id, cell_id, day) VALUES (?, ?, ?)",
    ).run(playerId, "c2", yesterday);

    const result = runRetention(db, rules, NOW);
    expect(result.dailyEffects).toBe(1);

    const rows = db
      .prepare("SELECT day FROM cell_daily_effects")
      .all() as { day: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.day).toBe(yesterday);

    db.close();
  });

  it("week_visits：本周、上周保留，上上周删除", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    const thisWeek = weekKey(NOW);
    const lastWeek = weekKey(NOW - 7 * DAY_MS);
    const twoWeeksAgo = weekKey(NOW - 14 * DAY_MS);

    db.prepare(
      "INSERT INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
    ).run(playerId, thisWeek, "c1");
    db.prepare(
      "INSERT INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
    ).run(playerId, lastWeek, "c2");
    db.prepare(
      "INSERT INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
    ).run(playerId, twoWeeksAgo, "c3");

    const result = runRetention(db, rules, NOW);
    expect(result.weekVisits).toBe(1);

    const rows = db
      .prepare("SELECT week FROM week_visits")
      .all() as { week: string }[];
    expect(rows.map((r) => r.week).sort()).toEqual([lastWeek, thisWeek].sort());

    db.close();
  });

  it("events：91 天前的删、89 天前的留", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    const oldDay = dayKey(NOW - 91 * DAY_MS);
    const newDay = dayKey(NOW - 89 * DAY_MS);

    db.prepare(
      "INSERT INTO events (day, player_id, type, reason) VALUES (?, ?, 'open', NULL)",
    ).run(oldDay, playerId);
    db.prepare(
      "INSERT INTO events (day, player_id, type, reason) VALUES (?, ?, 'open', NULL)",
    ).run(newDay, playerId);

    const result = runRetention(db, rules, NOW);
    expect(result.events).toBe(1);

    const rows = db.prepare("SELECT day FROM events").all() as { day: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.day).toBe(newDay);

    db.close();
  });

  it("过期的 sessions 删除、未过期的保留", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);

    db.prepare(
      "INSERT INTO sessions (token_hash, player_id, expires_at) VALUES (?, ?, ?)",
    ).run("hash-expired", playerId, NOW - 1);
    db.prepare(
      "INSERT INTO sessions (token_hash, player_id, expires_at) VALUES (?, ?, ?)",
    ).run("hash-valid", playerId, NOW + 1);

    const result = runRetention(db, rules, NOW);
    expect(result.sessions).toBe(1);

    const rows = db
      .prepare("SELECT token_hash AS tokenHash FROM sessions")
      .all() as { tokenHash: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe("hash-valid");

    db.close();
  });

  it("连续执行两次，第二次各项删除数都为 0", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);

    const cutoff = NOW - rules.pointRetentionDays * DAY_MS;
    const runId = insertRun(db, playerId, "closed", cutoff - 1, 39.0, 116.0);
    insertPoint(db, runId, 1, cutoff - 1);

    db.prepare(
      "INSERT INTO cell_daily_effects (player_id, cell_id, day) VALUES (?, ?, ?)",
    ).run(playerId, "c1", dayKey(NOW - 3 * DAY_MS));
    db.prepare(
      "INSERT INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
    ).run(playerId, weekKey(NOW - 14 * DAY_MS), "c1");
    db.prepare(
      "INSERT INTO events (day, player_id, type, reason) VALUES (?, ?, 'open', NULL)",
    ).run(dayKey(NOW - 91 * DAY_MS), playerId);
    db.prepare(
      "INSERT INTO sessions (token_hash, player_id, expires_at) VALUES (?, ?, ?)",
    ).run("hash-expired", playerId, NOW - 1);

    const first = runRetention(db, rules, NOW);
    expect(first).toEqual({
      points: 1,
      dailyEffects: 1,
      weekVisits: 1,
      events: 1,
      sessions: 1,
      runResults: 0,
      roomWeekRanks: 0,
    });

    const second = runRetention(db, rules, NOW);
    expect(second).toEqual({
      points: 0,
      dailyEffects: 0,
      weekVisits: 0,
      events: 0,
      sessions: 0,
      runResults: 0,
      roomWeekRanks: 0,
    });

    db.close();
  });

  it("过期局的 result_json 去掉 cells 且保留计数，未过期局不变，再执行 runResults 为 0", () => {
    const db = openDb(":memory:");
    const playerId = insertPlayer(db);
    const cutoff = NOW - rules.pointRetentionDays * DAY_MS;

    // 过期局：started_at 早于截止，result_json 含 cells
    const oldRunId = insertRun(db, playerId, "closed", cutoff - 1, 39.0, 116.0);
    db.prepare("UPDATE runs SET result_json = ? WHERE id = ?").run(
      JSON.stringify({
        captured: 2,
        reinforced: 1,
        weakened: 0,
        tooSmall: false,
        cells: [{ id: "c1", outcome: "captured" }],
      }),
      oldRunId,
    );

    // 未过期局：started_at 晚于截止，result_json 含 cells
    const newRunId = insertRun(db, playerId, "closed", cutoff + 1, 40.0, 117.0);
    db.prepare("UPDATE runs SET result_json = ? WHERE id = ?").run(
      JSON.stringify({
        captured: 1,
        reinforced: 0,
        weakened: 0,
        tooSmall: false,
        cells: [{ id: "c2", outcome: "captured" }],
      }),
      newRunId,
    );

    const first = runRetention(db, rules, NOW);
    expect(first.runResults).toBe(1);

    const oldRun = db
      .prepare("SELECT result_json AS resultJson FROM runs WHERE id = ?")
      .get(oldRunId) as { resultJson: string };
    const oldParsed = JSON.parse(oldRun.resultJson) as Record<string, unknown>;
    expect(oldParsed).not.toHaveProperty("cells");
    expect(oldParsed.captured).toBe(2);
    expect(oldParsed.reinforced).toBe(1);
    expect(oldParsed.weakened).toBe(0);
    expect(oldParsed.tooSmall).toBe(false);

    const newRun = db
      .prepare("SELECT result_json AS resultJson FROM runs WHERE id = ?")
      .get(newRunId) as { resultJson: string };
    const newParsed = JSON.parse(newRun.resultJson) as Record<string, unknown>;
    expect(newParsed).toHaveProperty("cells");

    const second = runRetention(db, rules, NOW);
    expect(second.runResults).toBe(0);

    db.close();
  });

  it("room_week_ranks：15 天前那周删除、上周保留；week_results 不删；再执行 roomWeekRanks 为 0", () => {
    const db = openDb(":memory:");
    const older = weekKey(NOW - 21 * DAY_MS);
    const lastWeek = weekKey(NOW - 7 * DAY_MS);

    db.prepare(
      "INSERT INTO room_week_ranks (room_id, week, seat, player_id, name, is_ai, count, rank) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(1, older, 0, 1, "老", 0, 3, 1);
    db.prepare(
      "INSERT INTO room_week_ranks (room_id, week, seat, player_id, name, is_ai, count, rank) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(1, lastWeek, 0, 1, "近", 0, 4, 1);
    db.prepare(
      "INSERT INTO week_results (player_id, week, count) VALUES (?, ?, ?)",
    ).run(1, older, 3);

    const first = runRetention(db, rules, NOW);
    expect(first.roomWeekRanks).toBe(1);

    const ranks = db
      .prepare("SELECT week FROM room_week_ranks")
      .all() as Array<{ week: string }>;
    expect(ranks.map((r) => r.week)).toEqual([lastWeek]);

    const results = db
      .prepare("SELECT week FROM week_results")
      .all() as Array<{ week: string }>;
    expect(results.map((r) => r.week)).toEqual([older]);

    const second = runRetention(db, rules, NOW);
    expect(second.roomWeekRanks).toBe(0);

    db.close();
  });
});
