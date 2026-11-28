import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { loadRules } from "../../src/config.js";
import { CONSENT_VERSION } from "../../src/consent-version.js";
import { openDb } from "../../src/db/schema.js";
import { runWeeklySnapshot } from "../../src/jobs/weekly-snapshot.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);
const rules = loadRules(RULES_FIXTURE);

// 北京时间 2026-11-23（周一）00:00
const BASE = Date.UTC(2026, 10, 22, 16, 0, 0);
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

interface RoomDetail {
  id: number;
  title: string;
  isOwner: boolean;
  inviteCode: string;
  week: string;
  maxMembers: number;
  maxAis: number;
  entries: Array<{
    key: string | null;
    name: string;
    isAi: boolean;
    aiLevel: "easy" | "normal" | "hard" | null;
    count: number;
    rank: number;
    isMe: boolean;
    isOwner: boolean;
  }>;
  lastWeek: unknown;
}

function createTestApp() {
  const db = openDb(":memory:");
  let current = BASE;
  const clock = {
    now: () => current,
    set: (ms: number) => {
      current = ms;
    },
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

async function createRoom(app: App, token: string) {
  return app.inject({
    method: "POST",
    url: "/v1/rooms",
    headers: auth(token),
  });
}

async function joinRoom(app: App, token: string, code: string) {
  return app.inject({
    method: "POST",
    url: "/v1/rooms/join",
    payload: { code },
    headers: auth(token),
  });
}

async function addAi(
  app: App,
  token: string,
  roomId: number,
  level: string,
) {
  return app.inject({
    method: "POST",
    url: `/v1/rooms/${roomId}/ais`,
    payload: { level },
    headers: auth(token),
  });
}

async function getRoom(app: App, token: string, roomId: number) {
  return app.inject({
    method: "GET",
    url: `/v1/rooms/${roomId}`,
    headers: auth(token),
  });
}

async function leaveRoom(app: App, token: string, roomId: number) {
  return app.inject({
    method: "POST",
    url: `/v1/rooms/${roomId}/leave`,
    headers: auth(token),
  });
}

async function removeEntry(app: App, token: string, roomId: number, key: string) {
  return app.inject({
    method: "POST",
    url: `/v1/rooms/${roomId}/remove`,
    payload: { key },
    headers: auth(token),
  });
}

async function resetInvite(app: App, token: string, roomId: number) {
  return app.inject({
    method: "POST",
    url: `/v1/rooms/${roomId}/reset-invite`,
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

describe("周赛房间接口", () => {
  it("A 建房 → 只有 A 一个成员，isOwner/isMe 为 true、key 以 m 开头、标题为名字的周赛；再建带序号 2", async () => {
    const { app, db, clock } = createTestApp();
    const tokenA = await login(app, "a");

    const nameRes = await app.inject({
      method: "GET",
      url: "/v1/me/name",
      headers: auth(tokenA),
    });
    const nameA = (nameRes.json() as { name: string }).name;

    const first = await createRoom(app, tokenA);
    expect(first.statusCode).toBe(200);
    const room1 = (first.json() as { room: RoomDetail }).room;
    expect(room1.title).toBe(`${nameA}的周赛`);
    expect(room1.isOwner).toBe(true);
    expect(room1.entries).toHaveLength(1);
    expect(room1.entries[0].isOwner).toBe(true);
    expect(room1.entries[0].isMe).toBe(true);
    expect(room1.entries[0].key).toMatch(/^m\d+$/);

    const second = await createRoom(app, tokenA);
    const room2 = (second.json() as { room: RoomDetail }).room;
    expect(room2.title).toBe(`${nameA}的周赛 2`);

    await app.close();
    db.close();
  });

  it("B 用邀请码加入 → 200；再加入一次返回同一 roomId，成员数不变", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    const inviteCode = (await (await getRoom(app, tokenA, roomId)).json()).inviteCode;

    const join1 = await joinRoom(app, tokenB, inviteCode);
    expect(join1.statusCode).toBe(200);
    const id1 = (join1.json() as { roomId: number }).roomId;

    const join2 = await joinRoom(app, tokenB, inviteCode);
    expect(join2.statusCode).toBe(200);
    expect((join2.json() as { roomId: number }).roomId).toBe(id1);

    const detail = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    expect(detail.entries).toHaveLength(2);

    await app.close();
    db.close();
  });

  it("邀请码格式错 → 400 invalid_input；不存在的码 → 404 invite_invalid", async () => {
    const { app, db } = createTestApp();
    const tokenB = await login(app, "b");

    const bad = await joinRoom(app, tokenB, "abc");
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({
      error: { code: "invalid_input", message: "请求参数有误" },
    });

    const missing = await joinRoom(app, tokenB, "AAAAAAAAAAAAAAAA");
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({
      error: { code: "invite_invalid", message: "链接已失效" },
    });

    await app.close();
    db.close();
  });

  it("未同意定位的玩家也能建房、加入（不返回 consent_required）", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const created = await createRoom(app, tokenA);
    expect(created.statusCode).toBe(200);
    expect(created.body).not.toContain("consent_required");
    const inviteCode = (created.json() as { room: RoomDetail }).room.inviteCode;

    const joined = await joinRoom(app, tokenB, inviteCode);
    expect(joined.statusCode).toBe(200);
    expect(joined.body).not.toContain("consent_required");

    await app.close();
    db.close();
  });

  it("人数上限：真人+AI 达到 maxRoomMembers 后新玩家加入 → 409 room_full", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");
    const tokenC = await login(app, "c");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    const inviteCode = (await (await getRoom(app, tokenA, roomId)).json()).inviteCode;

    await addAi(app, tokenA, roomId, "easy");
    await addAi(app, tokenA, roomId, "normal");

    const joinB = await joinRoom(app, tokenB, inviteCode);
    expect(joinB.statusCode).toBe(200);

    const joinC = await joinRoom(app, tokenC, inviteCode);
    expect(joinC.statusCode).toBe(409);
    expect(joinC.json()).toEqual({
      error: { code: "room_full", message: "房间已满" },
    });

    await app.close();
    db.close();
  });

  it("房间数上限：玩家已在 maxRoomsPerPlayer 个房间后建房、加入都 409 room_limit", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenD = await login(app, "d");

    for (let i = 0; i < 3; i++) {
      const res = await createRoom(app, tokenA);
      expect(res.statusCode).toBe(200);
    }

    const fourth = await createRoom(app, tokenA);
    expect(fourth.statusCode).toBe(409);
    expect(fourth.json()).toEqual({
      error: { code: "room_limit", message: "加入的房间已达上限" },
    });

    const roomD = (await (await createRoom(app, tokenD)).json()) as {
      room: RoomDetail;
    };
    const join = await joinRoom(app, tokenA, roomD.room.inviteCode);
    expect(join.statusCode).toBe(409);
    expect(join.json()).toEqual({
      error: { code: "room_limit", message: "加入的房间已达上限" },
    });

    await app.close();
    db.close();
  });

  it("非成员 GET /v1/rooms/:id → 404 not_member；:id 为 abc → 400", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;

    const outsider = await getRoom(app, tokenB, roomId);
    expect(outsider.statusCode).toBe(404);
    expect(outsider.json()).toEqual({
      error: { code: "not_member", message: "你不在这个房间" },
    });

    const badId = await app.inject({
      method: "GET",
      url: "/v1/rooms/abc",
      headers: auth(tokenA),
    });
    expect(badId.statusCode).toBe(400);
    expect(badId.json()).toEqual({
      error: { code: "invalid_input", message: "请求参数有误" },
    });

    await app.close();
    db.close();
  });

  it("B（非房主）调 remove/reset-invite/ais → 403 not_owner；B 看到的所有 key 为 null", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    const inviteCode = (await (await getRoom(app, tokenA, roomId)).json()).inviteCode;
    await joinRoom(app, tokenB, inviteCode);

    const detail = (await (await getRoom(app, tokenB, roomId)).json()) as RoomDetail;
    expect(detail.entries.length).toBeGreaterThan(0);
    for (const entry of detail.entries) {
      expect(entry.key).toBeNull();
    }

    for (const res of [
      await removeEntry(app, tokenB, roomId, "m1"),
      await resetInvite(app, tokenB, roomId),
      await addAi(app, tokenB, roomId, "normal"),
    ]) {
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({
        error: { code: "not_owner", message: "只有房主能这样做" },
      });
    }

    await app.close();
    db.close();
  });

  it("A 移除 B → B 不在榜上、B GET 该房间 → not_member；B 用原码可再加入；A remove 自己的 key → 400", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    const inviteCode = (await (await getRoom(app, tokenA, roomId)).json()).inviteCode;
    await joinRoom(app, tokenB, inviteCode);

    const detail = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    const bEntry = detail.entries.find((e) => !e.isAi && !e.isMe)!;
    const aEntry = detail.entries.find((e) => e.isMe)!;

    const removed = await removeEntry(app, tokenA, roomId, bEntry.key!);
    expect(removed.statusCode).toBe(200);

    const after = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    expect(after.entries.some((e) => e.isMe && !e.isAi)).toBe(true);
    expect(after.entries.some((e) => e.key === bEntry.key)).toBe(false);

    const bGet = await getRoom(app, tokenB, roomId);
    expect(bGet.statusCode).toBe(404);
    expect(bGet.json()).toEqual({
      error: { code: "not_member", message: "你不在这个房间" },
    });

    const rejoin = await joinRoom(app, tokenB, inviteCode);
    expect(rejoin.statusCode).toBe(200);

    const selfRemove = await removeEntry(app, tokenA, roomId, aEntry.key!);
    expect(selfRemove.statusCode).toBe(400);
    expect(selfRemove.json()).toEqual({
      error: { code: "invalid_input", message: "请求参数有误" },
    });

    await app.close();
    db.close();
  });

  it("A 重置邀请码 → 旧码 invite_invalid，新码可加入", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    const oldCode = (await (await getRoom(app, tokenA, roomId)).json()).inviteCode;

    const reset = await resetInvite(app, tokenA, roomId);
    expect(reset.statusCode).toBe(200);
    const newCode = (reset.json() as { inviteCode: string }).inviteCode;
    expect(newCode).not.toBe(oldCode);

    const oldJoin = await joinRoom(app, tokenB, oldCode);
    expect(oldJoin.statusCode).toBe(404);
    expect(oldJoin.json()).toEqual({
      error: { code: "invite_invalid", message: "链接已失效" },
    });

    const newJoin = await joinRoom(app, tokenB, newCode);
    expect(newJoin.statusCode).toBe(200);

    await app.close();
    db.close();
  });

  it("房主转移：A 建房，B、C 先后加入，A 退出 → B 成为房主，标题变为 B 的周赛", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");
    const tokenC = await login(app, "c");

    const nameB = (
      (await app.inject({
        method: "GET",
        url: "/v1/me/name",
        headers: auth(tokenB),
      })).json() as { name: string }
    ).name;

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    const inviteCode = (await (await getRoom(app, tokenA, roomId)).json()).inviteCode;
    await joinRoom(app, tokenB, inviteCode);
    await joinRoom(app, tokenC, inviteCode);

    const left = await leaveRoom(app, tokenA, roomId);
    expect(left.statusCode).toBe(200);

    const detail = (await (await getRoom(app, tokenB, roomId)).json()) as RoomDetail;
    expect(detail.isOwner).toBe(true);
    expect(detail.title).toBe(`${nameB}的周赛`);
    const bEntry = detail.entries.find((e) => e.isMe)!;
    expect(bEntry.isOwner).toBe(true);

    await app.close();
    db.close();
  });

  it("解散：A 建房、加 1 个 AI，A 退出 → 房间相关四张表该房间行为 0", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    await addAi(app, tokenA, roomId, "normal");

    db.prepare(
      "INSERT INTO room_week_ranks (room_id, week, seat, player_id, name, is_ai, count, rank) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(roomId, "2026-11-23", 0, playerId(db, "a"), "X", 0, 5, 1);

    const left = await leaveRoom(app, tokenA, roomId);
    expect(left.statusCode).toBe(200);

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

  it("AI：加 normal AI 的名字/标记正确，第二个带序号，超出 ai_limit、level 非法 400，可移除", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;

    const add1 = await addAi(app, tokenA, roomId, "normal");
    expect(add1.statusCode).toBe(200);
    let detail = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    let ai = detail.entries.find((e) => e.isAi)!;
    expect(ai.aiLevel).toBe("normal");
    expect(ai.name).toBe("AI 陪跑·普通");

    const add2 = await addAi(app, tokenA, roomId, "normal");
    expect(add2.statusCode).toBe(200);
    detail = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    const normalEntries = detail.entries.filter((e) => e.isAi && e.aiLevel === "normal");
    expect(normalEntries.map((e) => e.name)).toContain("AI 陪跑·普通 2");

    const add3 = await addAi(app, tokenA, roomId, "normal");
    expect(add3.statusCode).toBe(409);
    expect(add3.json()).toEqual({
      error: { code: "ai_limit", message: "AI 陪跑已达上限" },
    });

    const badLevel = await addAi(app, tokenA, roomId, "x");
    expect(badLevel.statusCode).toBe(400);
    expect(badLevel.json()).toEqual({
      error: { code: "invalid_input", message: "请求参数有误" },
    });

    const aiKey = detail.entries.find((e) => e.isAi)!.key!;
    const removed = await removeEntry(app, tokenA, roomId, aiKey);
    expect(removed.statusCode).toBe(200);

    detail = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    expect(detail.entries.some((e) => e.isAi && e.key === aiKey)).toBe(false);

    await app.close();
    db.close();
  });

  it("AI 进度：周一 6:00 加 AI 为 0，12:00 大于 0，23:00 与次日 6:59 相同", async () => {
    const { app, db, clock } = createTestApp();
    const tokenA = await login(app, "a");

    clock.set(BASE + 6 * HOUR);
    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    await addAi(app, tokenA, roomId, "hard");

    const at6 = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    const aiAt6 = at6.entries.find((e) => e.isAi)!;
    expect(aiAt6.count).toBe(0);

    clock.set(BASE + 12 * HOUR);
    const at12 = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    expect(at12.entries.find((e) => e.isAi)!.count).toBeGreaterThan(0);

    clock.set(BASE + 23 * HOUR);
    const at23 = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    const count23 = at23.entries.find((e) => e.isAi)!.count;

    clock.set(BASE + 30 * HOUR + 59 * MINUTE);
    const nextMorning = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    expect(nextMorning.entries.find((e) => e.isAi)!.count).toBe(count23);

    await app.close();
    db.close();
  });

  it("加 AI 前后 cells 表行数不变、POST /v1/map 响应不变", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");

    await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: auth(tokenA),
    });

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;

    const cellsBefore = (db.prepare("SELECT COUNT(*) AS count FROM cells").get() as {
      count: number;
    }).count;
    const mapBefore = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: { lat: 39.9, lng: 116.4 },
      headers: auth(tokenA),
    });
    expect(mapBefore.statusCode).toBe(200);

    await addAi(app, tokenA, roomId, "normal");

    const cellsAfter = (db.prepare("SELECT COUNT(*) AS count FROM cells").get() as {
      count: number;
    }).count;
    const mapAfter = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: { lat: 39.9, lng: 116.4 },
      headers: auth(tokenA),
    });

    expect(cellsAfter).toBe(cellsBefore);
    expect(mapAfter.json()).toEqual(mapBefore.json());

    await app.close();
    db.close();
  });

  it("名次：A 本周 5 格、B 5 格、C 2 格 → 名次 1、1、3", async () => {
    const { app, db } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");
    const tokenC = await login(app, "c");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    const inviteCode = (await (await getRoom(app, tokenA, roomId)).json()).inviteCode;
    await joinRoom(app, tokenB, inviteCode);
    await joinRoom(app, tokenC, inviteCode);

    const aId = playerId(db, "a");
    const bId = playerId(db, "b");
    const cId = playerId(db, "c");
    insertVisits(db, aId, "2026-11-23", ["a1", "a2", "a3", "a4", "a5"]);
    insertVisits(db, bId, "2026-11-23", ["b1", "b2", "b3", "b4", "b5"]);
    insertVisits(db, cId, "2026-11-23", ["c1", "c2"]);

    const detail = (await (await getRoom(app, tokenA, roomId)).json()) as RoomDetail;
    expect(detail.entries.map((e) => e.count)).toEqual([5, 5, 2]);
    expect(detail.entries.map((e) => e.rank)).toEqual([1, 1, 3]);

    await app.close();
    db.close();
  });

  it("执行快照后，A 的 lastWeek 返回上周名次且不含 player_id/seat", async () => {
    const { app, db, clock } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenB = await login(app, "b");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    const inviteCode = (await (await getRoom(app, tokenA, roomId)).json()).inviteCode;
    await joinRoom(app, tokenB, inviteCode);
    await addAi(app, tokenA, roomId, "normal");

    insertVisits(db, playerId(db, "a"), "2026-11-23", ["a1", "a2", "a3", "a4", "a5"]);
    insertVisits(db, playerId(db, "b"), "2026-11-23", ["b1", "b2", "b3", "b4", "b5"]);

    clock.set(BASE + 7 * DAY_MS + 3 * MINUTE);
    const snap = runWeeklySnapshot(db, rules, clock.now());
    expect(snap.rooms).toBe(1);

    const res = await getRoom(app, tokenA, roomId);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("player_id");
    expect(res.body).not.toContain("seat");

    const detail = res.json() as RoomDetail;
    expect(detail.lastWeek).not.toBeNull();
    const lastWeek = detail.lastWeek as {
      week: string;
      entries: Array<{
        name: string;
        isAi: boolean;
        count: number;
        rank: number;
        isMe: boolean;
      }>;
    };
    expect(lastWeek.week).toBe("2026-11-23");
    expect(lastWeek.entries).toHaveLength(3);
    expect(lastWeek.entries.some((e) => e.isMe)).toBe(true);

    await app.close();
    db.close();
  });

  it("W2 之后才加入的 C 看到 lastWeek 为 null", async () => {
    const { app, db, clock } = createTestApp();
    const tokenA = await login(app, "a");
    const tokenC = await login(app, "c");

    const roomId = (await (await createRoom(app, tokenA)).json()).room.id;
    const inviteCode = (await (await getRoom(app, tokenA, roomId)).json()).inviteCode;

    insertVisits(db, playerId(db, "a"), "2026-11-23", ["a1"]);

    clock.set(BASE + 7 * DAY_MS + 3 * MINUTE);
    runWeeklySnapshot(db, rules, clock.now());

    clock.set(BASE + 8 * DAY_MS);
    await joinRoom(app, tokenC, inviteCode);

    const res = await getRoom(app, tokenC, roomId);
    expect(res.statusCode).toBe(200);
    expect((res.json() as RoomDetail).lastWeek).toBeNull();

    await app.close();
    db.close();
  });
});
