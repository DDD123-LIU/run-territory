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

const ADMIN_TOKEN = "test-admin-token";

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
      adminToken: ADMIN_TOKEN,
    },
    douyin: {
      async code2session(code: string) {
        return { openid: `openid-${code}` };
      },
      async checkText() {
        return "pass";
      },
    },
    now: () => Date.UTC(2026, 10, 28, 4, 0, 0),
  });

  return { app, db };
}

function adminHeader(token: string): { "x-admin-token": string } {
  return { "x-admin-token": token };
}

describe("GET /v1/admin/stats", () => {
  it("无 X-Admin-Token、错误令牌、长度不同的令牌都返回 401", async () => {
    const { app, db } = createTestApp();
    const url = "/v1/admin/stats?from=2026-11-01&to=2026-11-02";

    const noToken = await app.inject({ method: "GET", url });
    expect(noToken.statusCode).toBe(401);
    expect(noToken.json()).toEqual({
      error: { code: "unauthorized", message: "请重新登录" },
    });

    const wrongToken = await app.inject({
      method: "GET",
      url,
      headers: adminHeader("test-admin-t0ken"),
    });
    expect(wrongToken.statusCode).toBe(401);

    const shortToken = await app.inject({
      method: "GET",
      url,
      headers: adminHeader("short"),
    });
    expect(shortToken.statusCode).toBe(401);

    await app.close();
    db.close();
  });

  it("正确令牌返回区间内每一天，有存档用存档、今天当场计算", async () => {
    const { app, db } = createTestApp();

    const archived = {
      day: "2026-11-26",
      dau: 99,
      runStart: 0,
      closed: 0,
      openEnded: 0,
      void: {},
      rejected: {},
      race: { rooms: 0, roomPlayers: 0, activeRoomPlayers: 0 },
    };
    db.prepare("INSERT INTO daily_stats (day, json) VALUES (?, ?)").run(
      "2026-11-26",
      JSON.stringify(archived),
    );

    db.prepare(
      "INSERT INTO events (day, player_id, type, reason) VALUES ('2026-11-28', ?, 'open', NULL)",
    ).run(3001);

    const res = await app.inject({
      method: "GET",
      url: "/v1/admin/stats?from=2026-11-26&to=2026-11-28",
      headers: adminHeader(ADMIN_TOKEN),
    });

    expect(res.statusCode).toBe(200);
    const days = (res.json() as { days: Array<Record<string, unknown>> }).days;
    expect(days).toHaveLength(3);

    const byDay = new Map(days.map((d) => [d.day, d]));
    expect(byDay.get("2026-11-26")).toEqual(archived);
    expect(byDay.get("2026-11-28")?.dau).toBe(1);

    await app.close();
    db.close();
  });

  it("旧存档（无 race）返回时补默认 race 零值", async () => {
    const { app, db } = createTestApp();

    db.prepare("INSERT INTO daily_stats (day, json) VALUES (?, ?)").run(
      "2026-11-26",
      JSON.stringify({
        day: "2026-11-26",
        dau: 7,
        runStart: 0,
        closed: 0,
        openEnded: 0,
        void: {},
        rejected: {},
      }),
    );

    const res = await app.inject({
      method: "GET",
      url: "/v1/admin/stats?from=2026-11-26&to=2026-11-26",
      headers: adminHeader(ADMIN_TOKEN),
    });

    expect(res.statusCode).toBe(200);
    const days = (res.json() as { days: Array<Record<string, unknown>> }).days;
    expect(days[0]?.race).toEqual({
      rooms: 0,
      roomPlayers: 0,
      activeRoomPlayers: 0,
    });

    await app.close();
    db.close();
  });

  it("from 大于 to、跨度 93 天、日期格式错都返回 400", async () => {
    const { app, db } = createTestApp();

    const cases = [
      "from=2026-11-03&to=2026-11-02",
      "from=2026-01-01&to=2026-04-03",
      "from=2026-13-01&to=2026-11-02",
      "from=2026-11-32&to=2026-11-02",
      "from=20261101&to=20261102",
    ];

    for (const query of cases) {
      const res = await app.inject({
        method: "GET",
        url: `/v1/admin/stats?${query}`,
        headers: adminHeader(ADMIN_TOKEN),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        error: { code: "invalid_input", message: "请求参数有误" },
      });
    }

    await app.close();
    db.close();
  });
});
