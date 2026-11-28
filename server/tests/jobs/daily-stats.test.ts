import { describe, expect, it } from "vitest";

import { openDb } from "../../src/db/schema.js";
import { computeDayStats, runDailyStats } from "../../src/jobs/daily-stats.js";

function insertEvent(
  db: ReturnType<typeof openDb>,
  day: string,
  playerId: number,
  type: string,
  reason: string | null,
): void {
  db.prepare(
    "INSERT INTO events (day, player_id, type, reason) VALUES (?, ?, ?, ?)",
  ).run(day, playerId, type, reason);
}

describe("computeDayStats", () => {
  it("统计各计数正确，结果不含任何玩家 ID 与坐标", () => {
    const db = openDb(":memory:");
    const day = "2026-11-28";
    const p1 = 1001;
    const p2 = 1002;

    insertEvent(db, day, p1, "open", null);
    insertEvent(db, day, p2, "open", null);
    insertEvent(db, day, p1, "run_start", null);
    insertEvent(db, day, p2, "run_start", null);
    insertEvent(db, day, p1, "closed", null);
    insertEvent(db, day, p2, "open_ended", null);
    insertEvent(db, day, p1, "void", "segment_speed");
    insertEvent(db, day, p2, "void", "segment_speed");
    insertEvent(db, day, p1, "point_rejected", "accuracy");
    insertEvent(db, day, p2, "point_rejected", "too_close");

    const stats = computeDayStats(db, day);
    expect(stats).toEqual({
      day,
      dau: 2,
      runStart: 2,
      closed: 1,
      openEnded: 1,
      void: { segment_speed: 2 },
      rejected: { accuracy: 1, too_close: 1 },
      race: { rooms: 0, roomPlayers: 0, activeRoomPlayers: 0 },
    });

    const json = JSON.stringify(stats);
    expect(json).not.toContain("1001");
    expect(json).not.toContain("1002");
    expect(json).not.toContain("lat");
    expect(json).not.toContain("lng");
    expect(json).not.toContain("player");

    db.close();
  });
});

describe("runDailyStats", () => {
  it("写入前一天，再执行一次结果相同且不重复", () => {
    const db = openDb(":memory:");
    const now = Date.UTC(2026, 10, 28, 4, 0, 0); // 北京 2026-11-28 12:00
    const playerId = 2001;

    insertEvent(db, "2026-11-27", playerId, "open", null);
    insertEvent(db, "2026-11-27", playerId, "run_start", null);

    const first = runDailyStats(db, now);
    const second = runDailyStats(db, now);

    expect(first.day).toBe("2026-11-27");
    expect(first.dau).toBe(1);
    expect(first.runStart).toBe(1);
    expect(second).toEqual(first);

    const count = (
      db.prepare("SELECT COUNT(*) AS count FROM daily_stats").get() as {
        count: number;
      }
    ).count;
    expect(count).toBe(1);

    const stored = db
      .prepare("SELECT json FROM daily_stats WHERE day = '2026-11-27'")
      .get() as { json: string };
    expect(JSON.parse(stored.json)).toEqual(first);

    db.close();
  });
});

describe("computeDayStats 周赛统计", () => {
  it("2 房间 3 个不同真人（1 人在两房）、2 人当周有 visits → 计数正确且不含显示名", () => {
    const db = openDb(":memory:");
    const day = "2026-11-23";

    const p1 = insertPlayer(db, "p1");
    const p2 = insertPlayer(db, "p2");
    const p3 = insertPlayer(db, "p3");

    db.prepare(
      "INSERT INTO display_names (player_id, name, updated_at) VALUES (?, ?, ?)",
    ).run(p1, "秘密名字甲", 0);
    db.prepare(
      "INSERT INTO display_names (player_id, name, updated_at) VALUES (?, ?, ?)",
    ).run(p2, "秘密名字乙", 0);
    db.prepare(
      "INSERT INTO display_names (player_id, name, updated_at) VALUES (?, ?, ?)",
    ).run(p3, "秘密名字丙", 0);

    const r1 = Number(
      db
        .prepare("INSERT INTO rooms (owner_id, invite_code, created_at) VALUES (?, ?, ?)")
        .run(p1, "code-1", 0).lastInsertRowid,
    );
    const r2 = Number(
      db
        .prepare("INSERT INTO rooms (owner_id, invite_code, created_at) VALUES (?, ?, ?)")
        .run(p2, "code-2", 0).lastInsertRowid,
    );

    db.prepare(
      "INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)",
    ).run(r1, p1, 0);
    db.prepare(
      "INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)",
    ).run(r1, p2, 0);
    db.prepare(
      "INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)",
    ).run(r2, p1, 0);
    db.prepare(
      "INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)",
    ).run(r2, p3, 0);

    db.prepare(
      "INSERT INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
    ).run(p1, "2026-11-23", "c1");
    db.prepare(
      "INSERT INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
    ).run(p2, "2026-11-23", "c2");

    const stats = computeDayStats(db, day);
    expect(stats.race).toEqual({
      rooms: 2,
      roomPlayers: 3,
      activeRoomPlayers: 2,
    });

    const json = JSON.stringify(stats);
    expect(json).not.toContain("秘密名字");
    expect(json).not.toContain("甲");
    expect(json).not.toContain("乙");
    expect(json).not.toContain("丙");

    db.close();
  });
});

function insertPlayer(db: ReturnType<typeof openDb>, openid: string): number {
  return Number(
    db
      .prepare("INSERT INTO players (openid, created_at) VALUES (?, ?)")
      .run(openid, 0).lastInsertRowid,
  );
}
