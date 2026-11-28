import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { loadRules } from "../../src/config.js";
import { CONSENT_VERSION } from "../../src/consent-version.js";
import { openDb } from "../../src/db/schema.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

const NOW = Date.UTC(2026, 10, 28, 4, 0, 0);

function createTestApp() {
  const db = openDb(":memory:");
  let nowMs = NOW;
  const app = buildApp({
    db,
    rules: loadRules(RULES_FIXTURE),
    env: {
      port: 3000,
      dbPath: ":memory:",
      douyinAppid: "test-appid",
      douyinSecret: "test-secret",
      adminToken: "test-admin-token",
    },
    douyin: {
      async code2session(code: string) {
        return { openid: `openid-${code}` };
      },
      async checkText() {
        return "pass";
      },
    },
    now: () => nowMs,
  });

  return { app, db, setNow: (ms: number) => { nowMs = ms; } };
}

async function login(
  app: ReturnType<typeof createTestApp>["app"],
  code: string,
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { code },
  });
  return (res.json() as { token: string }).token;
}

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

function playerId(
  db: ReturnType<typeof createTestApp>["db"],
  openid: string,
): number {
  return (
    db.prepare("SELECT id FROM players WHERE openid = ?").get(openid) as {
      id: number;
    }
  ).id;
}

function insertRun(
  db: ReturnType<typeof createTestApp>["db"],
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
  db: ReturnType<typeof createTestApp>["db"],
  runId: number,
  seq: number,
  lat: number,
  lng: number,
): void {
  db.prepare(
    "INSERT INTO points (run_id, seq, lat, lng, accuracy, speed, server_time, cell) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(runId, seq, lat, lng, 5, 1, NOW, "cell-x");
}

function insertCell(
  db: ReturnType<typeof createTestApp>["db"],
  id: string,
  kind: "player" | "wild",
  ownerId: number | null,
  defense: number,
): void {
  db.prepare(
    "INSERT INTO cells (id, kind, owner_id, defense) VALUES (?, ?, ?, ?)",
  ).run(id, kind, ownerId, defense);
}

function countByPlayer(
  db: ReturnType<typeof createTestApp>["db"],
  table: string,
  playerId: number,
): number {
  return (
    db
      .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE player_id = ?`)
      .get(playerId) as { count: number }
  ).count;
}

function countPlayerCells(
  db: ReturnType<typeof createTestApp>["db"],
  playerId: number,
): number {
  return (
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM cells WHERE kind = 'player' AND owner_id = ?",
      )
      .get(playerId) as { count: number }
  ).count;
}

async function seedAccount() {
  const { app, db, setNow } = createTestApp();
  const tokenA = await login(app, "code-a");
  const tokenB = await login(app, "code-b");
  const aId = playerId(db, "openid-code-a");
  const bId = playerId(db, "openid-code-b");

  // A：进行中一局（2 个点）
  const activeRunId = insertRun(db, aId, "active", NOW, 39.0, 116.0);
  insertPoint(db, activeRunId, 1, 39.0, 116.0);
  insertPoint(db, activeRunId, 2, 39.1, 116.1);

  // A：已结束一局（1 个点 + result_json）
  const closedRunId = insertRun(db, aId, "closed", NOW - 1000, 39.2, 116.2);
  insertPoint(db, closedRunId, 1, 39.2, 116.2);
  db.prepare("UPDATE runs SET result_json = ? WHERE id = ?").run(
    '{"captured":1}',
    closedRunId,
  );

  // A：3 个名下格子
  insertCell(db, "cell-a-1", "player", aId, 1);
  insertCell(db, "cell-a-2", "player", aId, 2);
  insertCell(db, "cell-a-3", "player", aId, 3);

  // A：周表、日表、同意记录
  db.prepare(
    "INSERT INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
  ).run(aId, "2026-11-23", "cell-a-1");
  db.prepare(
    "INSERT INTO cell_daily_effects (player_id, cell_id, day) VALUES (?, ?, ?)",
  ).run(aId, "cell-a-1", "2026-11-28");
  db.prepare(
    "INSERT INTO consents (player_id, version, agreed_at) VALUES (?, ?, ?)",
  ).run(aId, CONSENT_VERSION, 12345);

  // B：1 个格子 + 1 个点
  insertCell(db, "cell-b-1", "player", bId, 2);
  const bRunId = insertRun(db, bId, "closed", NOW - 2000, 40.0, 117.0);
  insertPoint(db, bRunId, 1, 40.0, 117.0);

  return { app, db, setNow, tokenA, tokenB, aId, bId, activeRunId, closedRunId };
}

async function deleteAccount(
  app: ReturnType<typeof createTestApp>["app"],
  token: string,
) {
  return app.inject({
    method: "POST",
    url: "/v1/account/delete",
    payload: { confirm: true },
    headers: auth(token),
  });
}

describe("POST /v1/account/delete", () => {
  it("confirm 不是 true 返回 400；无令牌返回 401", async () => {
    const { app, db } = createTestApp();
    const token = await login(app, "code-a");

    const noToken = await app.inject({
      method: "POST",
      url: "/v1/account/delete",
      payload: { confirm: true },
    });
    expect(noToken.statusCode).toBe(401);

    const wrongConfirm = await app.inject({
      method: "POST",
      url: "/v1/account/delete",
      payload: { confirm: false },
      headers: auth(token),
    });
    expect(wrongConfirm.statusCode).toBe(400);

    const missingConfirm = await app.inject({
      method: "POST",
      url: "/v1/account/delete",
      payload: {},
      headers: auth(token),
    });
    expect(missingConfirm.statusCode).toBe(400);

    await app.close();
    db.close();
  });

  it("注销后该玩家点、局、格子、周表、日表、会话被清除，openid 置空并保留同意记录", async () => {
    const { app, db, tokenA, aId, activeRunId } = await seedAccount();

    const res = await deleteAccount(app, tokenA);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });

    // points 为 0
    const aPoints = (
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM points WHERE run_id IN (SELECT id FROM runs WHERE player_id = ?)",
        )
        .get(aId) as { count: number }
    ).count;
    expect(aPoints).toBe(0);

    // runs 的坐标与 result_json 全为 NULL
    const runs = db
      .prepare(
        "SELECT id, status, void_reason AS voidReason, ended_at AS endedAt, origin_lat AS originLat, origin_lng AS originLng, result_json AS resultJson FROM runs WHERE player_id = ?",
      )
      .all(aId) as Array<{
      id: number;
      status: string;
      voidReason: string | null;
      endedAt: number | null;
      originLat: number | null;
      originLng: number | null;
      resultJson: string | null;
    }>;
    for (const run of runs) {
      expect(run.originLat).toBeNull();
      expect(run.originLng).toBeNull();
      expect(run.resultJson).toBeNull();
    }

    const activeRun = runs.find((r) => r.id === activeRunId);
    expect(activeRun?.status).toBe("void");
    expect(activeRun?.voidReason).toBe("account_deleted");
    expect(activeRun?.endedAt).not.toBeNull();

    // 名下格子、周表、日表、会话清零
    expect(countPlayerCells(db, aId)).toBe(0);
    expect(countByPlayer(db, "week_visits", aId)).toBe(0);
    expect(countByPlayer(db, "cell_daily_effects", aId)).toBe(0);
    expect(countByPlayer(db, "sessions", aId)).toBe(0);

    // openid 置空、deleted_at 有值、consents 仍在
    const player = db
      .prepare("SELECT openid, deleted_at AS deletedAt FROM players WHERE id = ?")
      .get(aId) as { openid: string | null; deletedAt: number | null };
    expect(player.openid).toBeNull();
    expect(player.deletedAt).not.toBeNull();
    expect(countByPlayer(db, "consents", aId)).toBe(1);

    await app.close();
    db.close();
  });

  it("另一个玩家的格子和点完全不受影响", async () => {
    const { app, db, tokenA, bId } = await seedAccount();

    await deleteAccount(app, tokenA);

    expect(countPlayerCells(db, bId)).toBe(1);
    const bPoints = (
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM points WHERE run_id IN (SELECT id FROM runs WHERE player_id = ?)",
        )
        .get(bId) as { count: number }
    ).count;
    expect(bPoints).toBe(1);

    await app.close();
    db.close();
  });

  it("注销后用旧令牌调 /v1/map 返回 401", async () => {
    const { app, db, tokenA } = await seedAccount();

    await deleteAccount(app, tokenA);

    const res = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: { lat: 39.9, lng: 116.4 },
      headers: auth(tokenA),
    });
    expect(res.statusCode).toBe(401);

    await app.close();
    db.close();
  });

  it("同一 openid 再次登录建立新玩家，ID 不同", async () => {
    const { app, db, tokenA, aId } = await seedAccount();

    await deleteAccount(app, tokenA);

    const newToken = await login(app, "code-a");
    const newId = (
      db.prepare("SELECT id FROM players WHERE openid = 'openid-code-a'").get() as {
        id: number;
      }
    ).id;
    expect(newId).not.toBe(aId);

    const res = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: auth(newToken),
    });
    expect(res.statusCode).toBe(200);

    await app.close();
    db.close();
  });
});

describe("注销接入周赛房间", () => {
  it("A 是房主、B 在房间 → A 注销 → B 成为房主；A 的显示名/周结果/房间周榜清零，B 快照保留", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "code-a");
    const tokenB = await login(app, "code-b");
    const aId = playerId(db, "openid-code-a");
    const bId = playerId(db, "openid-code-b");

    const createRes = await app.inject({
      method: "POST",
      url: "/v1/rooms",
      headers: auth(tokenA),
    });
    const roomId = (createRes.json() as { room: { id: number } }).room.id;
    const inviteCode = (
      (
        await app.inject({
          method: "GET",
          url: `/v1/rooms/${roomId}`,
          headers: auth(tokenA),
        })
      ).json() as { inviteCode: string }
    ).inviteCode;
    await app.inject({
      method: "POST",
      url: "/v1/rooms/join",
      payload: { code: inviteCode },
      headers: auth(tokenB),
    });

    // A 的 week_results、房间周榜快照；B 的房间周榜快照
    db.prepare(
      "INSERT INTO week_results (player_id, week, count) VALUES (?, ?, ?)",
    ).run(aId, "2026-11-23", 5);
    db.prepare(
      "INSERT INTO room_week_ranks (room_id, week, seat, player_id, name, is_ai, count, rank) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(roomId, "2026-11-23", 0, aId, "A", 0, 5, 1);
    db.prepare(
      "INSERT INTO room_week_ranks (room_id, week, seat, player_id, name, is_ai, count, rank) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(roomId, "2026-11-23", 1, bId, "B", 0, 3, 2);

    const del = await deleteAccount(app, tokenA);
    expect(del.statusCode).toBe(200);

    const room = db
      .prepare("SELECT owner_id AS ownerId FROM rooms WHERE id = ?")
      .get(roomId) as { ownerId: number };
    expect(room.ownerId).toBe(bId);
    expect(countByPlayer(db, "display_names", aId)).toBe(0);
    expect(countByPlayer(db, "week_results", aId)).toBe(0);
    expect(countByPlayer(db, "room_week_ranks", aId)).toBe(0);
    expect(countByPlayer(db, "room_week_ranks", bId)).toBe(1);

    await app.close();
    db.close();
  });

  it("A 是唯一真人（另有 AI）→ A 注销 → 房间解散（四张房间表该房间行为 0）", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "code-a");

    const createRes = await app.inject({
      method: "POST",
      url: "/v1/rooms",
      headers: auth(tokenA),
    });
    const roomId = (createRes.json() as { room: { id: number } }).room.id;
    await app.inject({
      method: "POST",
      url: `/v1/rooms/${roomId}/ais`,
      payload: { level: "normal" },
      headers: auth(tokenA),
    });

    const del = await deleteAccount(app, tokenA);
    expect(del.statusCode).toBe(200);

    for (const table of ["rooms", "room_members", "room_ais", "room_week_ranks"]) {
      const count = (
        db
          .prepare(
            table === "rooms"
              ? `SELECT COUNT(*) AS count FROM ${table} WHERE id = ?`
              : `SELECT COUNT(*) AS count FROM ${table} WHERE room_id = ?`,
          )
          .get(roomId) as { count: number }
      ).count;
      expect(count).toBe(0);
    }

    await app.close();
    db.close();
  });

  it("A 同时在 2 个房间 → 注销后 room_members 中 A 的行为 0", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "code-a");
    const aId = playerId(db, "openid-code-a");

    for (let i = 0; i < 2; i++) {
      await app.inject({
        method: "POST",
        url: "/v1/rooms",
        headers: auth(tokenA),
      });
    }

    const del = await deleteAccount(app, tokenA);
    expect(del.statusCode).toBe(200);

    expect(countByPlayer(db, "room_members", aId)).toBe(0);

    await app.close();
    db.close();
  });
});
