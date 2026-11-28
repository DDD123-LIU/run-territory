import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { loadRules } from "../../src/config.js";
import { CONSENT_VERSION } from "../../src/consent-version.js";
import { openDb } from "../../src/db/schema.js";
import { offset } from "../helpers/geo.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

// 北京时间 2026-11-28 12:00（本周为 2026-11-23 起）
const BASE = Date.UTC(2026, 10, 28, 4, 0, 0);
const WEEK = "2026-11-23";

const ORIGIN = { lat: 39.9, lng: 116.4 };
const P = (east: number, north: number) =>
  offset(ORIGIN.lat, ORIGIN.lng, east, north);
const SQUARE = [P(0, 0), P(400, 0), P(400, 400), P(0, 400), P(0, 30)];

interface RoomDetail {
  id: number;
  inviteCode: string;
  entries: Array<{
    count: number;
    isMe: boolean;
    isAi: boolean;
  }>;
}

function createTestApp() {
  const db = openDb(":memory:");
  let current = BASE;
  const clock = {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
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
    now: clock.now,
  });

  return { app, db, clock };
}

type App = ReturnType<typeof createTestApp>["app"];
type Db = ReturnType<typeof createTestApp>["db"];
type Clock = ReturnType<typeof createTestApp>["clock"];

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

async function login(app: App, code: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { code },
  });
  return (res.json() as { token: string }).token;
}

function playerId(db: Db, code: string): number {
  return (
    db.prepare("SELECT id FROM players WHERE openid = ?").get(`openid-${code}`) as {
      id: number;
    }
  ).id;
}

async function createRoom(app: App, token: string): Promise<number> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/rooms",
    headers: auth(token),
  });
  return (res.json() as { room: RoomDetail }).room.id;
}

async function getRoom(app: App, token: string, roomId: number): Promise<RoomDetail> {
  const res = await app.inject({
    method: "GET",
    url: `/v1/rooms/${roomId}`,
    headers: auth(token),
  });
  return res.json() as RoomDetail;
}

async function joinRoom(app: App, token: string, code: string): Promise<void> {
  await app.inject({
    method: "POST",
    url: "/v1/rooms/join",
    payload: { code },
    headers: auth(token),
  });
}

function insertVisits(db: Db, playerId: number, week: string, cells: string[]): void {
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
  );
  for (const cell of cells) {
    stmt.run(playerId, week, cell);
  }
}

function point(p: { lat: number; lng: number }) {
  return { lat: p.lat, lng: p.lng, accuracy: 10, speed: 0 };
}

async function runSquareLoop(app: App, token: string, clock: Clock) {
  await app.inject({
    method: "POST",
    url: "/v1/runs/start",
    payload: point(SQUARE[0]),
    headers: auth(token),
  });

  let last;
  for (let i = 1; i < SQUARE.length; i++) {
    clock.advance(120000);
    last = await app.inject({
      method: "POST",
      url: "/v1/runs/current/points",
      payload: point(SQUARE[i]),
      headers: auth(token),
    });
  }
  return last!;
}

describe("周赛房间格子数统计", () => {
  it("插入 week_visits：10 行后再插 10 行含 3 行重复 → 榜上为 17", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const roomId = await createRoom(app, tokenA);
    const code = (await getRoom(app, tokenA, roomId)).inviteCode;
    await joinRoom(app, tokenB, code);

    const bId = playerId(db, "b");
    insertVisits(
      db,
      bId,
      WEEK,
      ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"],
    );
    insertVisits(
      db,
      bId,
      WEEK,
      ["c1", "c2", "c3", "c11", "c12", "c13", "c14", "c15", "c16", "c17"],
    );

    const after = await getRoom(app, tokenB, roomId);
    expect(after.entries.find((e) => e.isMe)!.count).toBe(17);

    await app.close();
    db.close();
  });

  it("上周的 week_visits 行不计入本周", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const roomId = await createRoom(app, tokenA);
    const code = (await getRoom(app, tokenA, roomId)).inviteCode;
    await joinRoom(app, tokenB, code);

    const bId = playerId(db, "b");
    insertVisits(db, bId, "2026-11-16", ["last1", "last2", "last3"]);
    insertVisits(db, bId, WEEK, ["this1", "this2"]);

    const after = await getRoom(app, tokenB, roomId);
    expect(after.entries.find((e) => e.isMe)!.count).toBe(2);

    await app.close();
    db.close();
  });

  it("B 在两个房间，两个房间里 B 的 count 相同", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const room1 = await createRoom(app, tokenA);
    const room2 = await createRoom(app, tokenA);
    const code1 = (await getRoom(app, tokenA, room1)).inviteCode;
    const code2 = (await getRoom(app, tokenA, room2)).inviteCode;
    await joinRoom(app, tokenB, code1);
    await joinRoom(app, tokenB, code2);

    const bId = playerId(db, "b");
    insertVisits(db, bId, WEEK, ["x1", "x2", "x3"]);

    const d1 = await getRoom(app, tokenB, room1);
    const d2 = await getRoom(app, tokenB, room2);
    expect(d1.entries.find((e) => e.isMe)!.count).toBe(3);
    expect(d2.entries.find((e) => e.isMe)!.count).toBe(3);

    await app.close();
    db.close();
  });

  it("集成：成圈后 B 的 count 等于本周 week_visits 行数且大于 0；作废一局后不变", async () => {
    const { app, db, clock } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: auth(tokenB),
    });

    const roomId = await createRoom(app, tokenA);
    const code = (await getRoom(app, tokenA, roomId)).inviteCode;
    await joinRoom(app, tokenB, code);

    const loop = await runSquareLoop(app, tokenB, clock);
    expect((loop.json() as { run: { status: string } }).run.status).toBe("closed");

    const bId = playerId(db, "b");
    const rows = (
      db
        .prepare("SELECT COUNT(*) AS count FROM week_visits WHERE player_id = ? AND week = ?")
        .get(bId, WEEK) as { count: number }
    ).count;
    expect(rows).toBeGreaterThan(0);

    const afterLoop = await getRoom(app, tokenB, roomId);
    expect(afterLoop.entries.find((e) => e.isMe)!.count).toBe(rows);

    // 再开一局，段均速超限 → 作废，格子数不变
    await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: point(P(0, 0)),
      headers: auth(tokenB),
    });
    clock.advance(10000);
    const voidRes = await app.inject({
      method: "POST",
      url: "/v1/runs/current/points",
      payload: point(P(200, 0)),
      headers: auth(tokenB),
    });
    expect((voidRes.json() as { run: { status: string } }).run.status).toBe("void");

    const afterVoid = await getRoom(app, tokenB, roomId);
    expect(afterVoid.entries.find((e) => e.isMe)!.count).toBe(rows);

    await app.close();
    db.close();
  });
});
