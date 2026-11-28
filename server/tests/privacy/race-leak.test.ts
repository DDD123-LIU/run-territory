import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { loadRules } from "../../src/config.js";
import { openDb } from "../../src/db/schema.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

const BASE = Date.UTC(2026, 10, 28, 4, 0, 0);
const WEEK = "2026-11-23";

const FORBIDDEN_FIELDS = [
  "playerId",
  "ownerId",
  "player_id",
  "owner_id",
  "openid",
  "lat",
  "lng",
  "cellId",
  "cells",
];

const OPENIDS = ["openid-privacy-a", "openid-privacy-b", "openid-privacy-c"];
const CELL_IDS = ["prv-cell-a-1", "prv-cell-a-2", "prv-cell-b-1"];

function createTestApp() {
  const db = openDb(":memory:");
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
    now: () => BASE,
  });

  return { app, db };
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

function insertVisits(db: Db, playerId: number, cells: string[]): void {
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO week_visits (player_id, week, cell_id) VALUES (?, ?, ?)",
  );
  for (const cell of cells) {
    stmt.run(playerId, WEEK, cell);
  }
}

function playerId(db: Db, code: string): number {
  return (
    db.prepare("SELECT id FROM players WHERE openid = ?").get(`openid-${code}`) as {
      id: number;
    }
  ).id;
}

describe("周赛房间接口隐私", () => {
  it("房间相关接口响应不泄露 playerId/ownerId/openid/坐标/格子编号", async () => {
    const { app, db } = createTestApp();

    const tokenA = await login(app, "privacy-a");
    const tokenB = await login(app, "privacy-b");
    const tokenC = await login(app, "privacy-c");

    // 构造：A 建房，B 加入，A 加 1 个 AI，若干 week_visits 行
    const createRes = await app.inject({
      method: "POST",
      url: "/v1/rooms",
      headers: auth(tokenA),
    });
    const room1 = (createRes.json() as {
      room: { id: number; inviteCode: string };
    }).room;
    await app.inject({
      method: "POST",
      url: "/v1/rooms/join",
      payload: { code: room1.inviteCode },
      headers: auth(tokenB),
    });
    await app.inject({
      method: "POST",
      url: `/v1/rooms/${room1.id}/ais`,
      payload: { level: "normal" },
      headers: auth(tokenA),
    });
    insertVisits(db, playerId(db, "privacy-a"), ["prv-cell-a-1", "prv-cell-a-2"]);
    insertVisits(db, playerId(db, "privacy-b"), ["prv-cell-b-1"]);

    const bodies: string[] = [];
    const collect = async (res: ReturnType<typeof app.inject>) => {
      const r = await res;
      bodies.push(r.body);
      return r;
    };

    // 依次调用全部房间相关接口
    await collect(
      app.inject({ method: "GET", url: "/v1/me/name", headers: auth(tokenA) }),
    );
    await collect(
      app.inject({ method: "GET", url: "/v1/rooms", headers: auth(tokenA) }),
    );
    await collect(
      app.inject({ method: "GET", url: `/v1/rooms/${room1.id}`, headers: auth(tokenA) }),
    );
    const bDetail = await collect(
      app.inject({ method: "GET", url: `/v1/rooms/${room1.id}`, headers: auth(tokenB) }),
    );

    // POST /v1/rooms 新建一个房间，C 加入这个新房间
    const room2Res = await collect(
      app.inject({ method: "POST", url: "/v1/rooms", headers: auth(tokenA) }),
    );
    const room2 = (room2Res.json() as { room: { inviteCode: string } }).room;
    await collect(
      app.inject({
        method: "POST",
        url: "/v1/rooms/join",
        payload: { code: room2.inviteCode },
        headers: auth(tokenC),
      }),
    );
    await collect(
      app.inject({
        method: "POST",
        url: `/v1/rooms/${room1.id}/ais`,
        payload: { level: "normal" },
        headers: auth(tokenA),
      }),
    );
    await collect(
      app.inject({
        method: "POST",
        url: `/v1/rooms/${room1.id}/reset-invite`,
        headers: auth(tokenA),
      }),
    );

    const all = bodies.join("\n");

    for (const field of FORBIDDEN_FIELDS) {
      expect(all).not.toContain(field);
    }
    for (const openid of OPENIDS) {
      expect(all).not.toContain(openid);
    }
    for (const cell of CELL_IDS) {
      expect(all).not.toContain(cell);
    }

    // 非房主看到的 entries 成员键全部为 null
    const detail = bDetail.json() as {
      entries: Array<{ key: string | null }>;
    };
    for (const entry of detail.entries) {
      expect(entry.key).toBeNull();
    }

    await app.close();
    db.close();
  });
});
