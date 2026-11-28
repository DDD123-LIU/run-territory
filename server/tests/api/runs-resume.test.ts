import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { loadRules } from "../../src/config.js";
import { CONSENT_VERSION } from "../../src/consent-version.js";
import { openDb } from "../../src/db/schema.js";
import { pointCell } from "../../src/rules/cells.js";
import type { LatLng } from "../../src/rules/types.js";
import { offset } from "../helpers/geo.js";
import { settleTimedOutRuns } from "../../src/jobs/run-timeout.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

const BASE_MS = Date.UTC(2026, 10, 28, 4, 0, 0);
const DAY1_MS = Date.UTC(2026, 10, 27, 15, 50, 0); // 北京时间 2026-11-27 23:50
const DAY2_MS = Date.UTC(2026, 10, 27, 16, 0, 0); // 北京时间 2026-11-28 00:00

const ORIGIN = { lat: 39.9, lng: 116.4 };
const P = (east: number, north: number): LatLng =>
  offset(ORIGIN.lat, ORIGIN.lng, east, north);
const SQUARE = [P(0, 0), P(400, 0), P(400, 400), P(0, 400), P(0, 30)];

function createTestApp() {
  const db = openDb(":memory:");
  const rules = loadRules(RULES_FIXTURE);
  let current = BASE_MS;
  const clock = {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
    set: (ms: number) => {
      current = ms;
    },
  };
  const app = buildApp({
    db,
    rules,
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

  return { app, db, rules, clock };
}

type App = ReturnType<typeof createTestApp>["app"];
type Db = ReturnType<typeof createTestApp>["db"];
type Clock = ReturnType<typeof createTestApp>["clock"];

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

function point(p: LatLng) {
  return { lat: p.lat, lng: p.lng, accuracy: 10, speed: 0 };
}

async function login(app: App, code: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { code },
  });
  return (res.json() as { token: string }).token;
}

async function consent(app: App, token: string): Promise<void> {
  await app.inject({
    method: "POST",
    url: "/v1/consent",
    payload: { version: CONSENT_VERSION },
    headers: auth(token),
  });
}

async function loginAndConsent(app: App, code = "a"): Promise<string> {
  const token = await login(app, code);
  await consent(app, token);
  return token;
}

function startRun(app: App, token: string, p: LatLng) {
  return app.inject({
    method: "POST",
    url: "/v1/runs/start",
    payload: point(p),
    headers: auth(token),
  });
}

function postPoint(app: App, token: string, p: LatLng) {
  return app.inject({
    method: "POST",
    url: "/v1/runs/current/points",
    payload: point(p),
    headers: auth(token),
  });
}

async function runSquareLoop(app: App, token: string, clock: Clock) {
  await startRun(app, token, SQUARE[0]);
  let last;
  for (let i = 1; i < SQUARE.length; i++) {
    clock.advance(120000);
    last = await postPoint(app, token, SQUARE[i]);
  }
  return last!;
}

describe("POST /v1/runs/current/finish 与恢复", () => {
  it("打 2 点后 GET current 返回 2 个点的坐标和 remainingSec", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    clock.advance(120000);
    await postPoint(app, token, P(200, 0));

    const res = await app.inject({
      method: "GET",
      url: "/v1/runs/current",
      headers: auth(token),
    });
    const body = res.json() as {
      run: { points: { seq: number; lat: number; lng: number }[]; remainingSec: number };
    };

    expect(body.run.points).toHaveLength(2);
    expect(body.run.points[0]).toEqual({ seq: 1, lat: 39.9, lng: 116.4 });
    expect(body.run.points[1].seq).toBe(2);
    expect(body.run.remainingSec).toBe(60 * 60 - 120);

    await app.close();
    db.close();
  });

  it("玩家 B 调 GET current 返回 run:null，看不到 A 的局", async () => {
    const { app, db, clock } = createTestApp();
    const tokenA = await loginAndConsent(app, "a");

    await startRun(app, tokenA, P(0, 0));
    clock.advance(120000);
    await postPoint(app, tokenA, P(200, 0));

    const tokenB = await loginAndConsent(app, "b");
    const res = await app.inject({
      method: "GET",
      url: "/v1/runs/current",
      headers: auth(tokenB),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ run: null });

    await app.close();
    db.close();
  });

  it("finish → open_ended，有效点所在格被结算；之后 GET 返回 run:null，响应无坐标", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    clock.advance(120000);
    await postPoint(app, token, P(200, 0));

    const finishRes = await app.inject({
      method: "POST",
      url: "/v1/runs/current/finish",
      headers: auth(token),
    });
    const finishBody = finishRes.json() as {
      run: { status: string; points?: unknown };
      result: { captured: number };
    };

    expect(finishBody.run.status).toBe("open_ended");
    expect(finishBody.run.points).toBeUndefined();
    expect(finishBody.result.captured).toBeGreaterThanOrEqual(1);

    const getRes = await app.inject({
      method: "GET",
      url: "/v1/runs/current",
      headers: auth(token),
    });
    expect(getRes.json()).toEqual({ run: null });

    // 结束后任何响应都不再出现坐标字段
    expect(finishRes.body).not.toContain('"lat"');
    expect(finishRes.body).not.toContain('"lng"');
    expect(getRes.body).not.toContain('"lat"');
    expect(getRes.body).not.toContain('"lng"');

    await app.close();
    db.close();
  });

  it("假时钟走过超时时间后打点 → rejectReason=timeout、status=open_ended、有 result", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    clock.advance(60 * 60000 + 1000);

    const res = await postPoint(app, token, P(200, 0));
    const body = res.json() as {
      accepted: boolean;
      rejectReason: string;
      run: { status: string };
      result: { captured: number };
    };

    expect(body.accepted).toBe(false);
    expect(body.rejectReason).toBe("timeout");
    expect(body.run.status).toBe("open_ended");
    expect(body.result.captured).toBeGreaterThanOrEqual(1);

    await app.close();
    db.close();
  });

  it("settleTimedOutRuns：两个超时局 + 一个未超时局 → 返回 2，再跑返回 0", async () => {
    const { db, rules } = createTestApp();

    const insertPlayer = (openid: string) =>
      Number(
        db
          .prepare("INSERT INTO players (openid, created_at) VALUES (?, ?)")
          .run(openid, BASE_MS).lastInsertRowid,
      );
    const insertRun = (playerId: number, startedAt: number) =>
      Number(
        db
          .prepare(
            "INSERT INTO runs (player_id, status, started_at, origin_lat, origin_lng) VALUES (?, 'active', ?, 0, 0)",
          )
          .run(playerId, startedAt).lastInsertRowid,
      );
    const insertPoint = (runId: number, lat: number, lng: number) =>
      db
        .prepare(
          "INSERT INTO points (run_id, seq, lat, lng, accuracy, speed, client_time, server_time, cell) VALUES (?, 1, ?, ?, 10, 0, NULL, ?, ?)",
        )
        .run(runId, lat, lng, BASE_MS, pointCell({ lat, lng }));

    const timeoutMs = rules.runTimeoutMinutes * 60000;
    const startedAts = [BASE_MS - timeoutMs - 1000, BASE_MS - timeoutMs - 1000, BASE_MS - 1000];
    for (let i = 0; i < startedAts.length; i++) {
      const playerId = insertPlayer(`openid-${i}`);
      const runId = insertRun(playerId, startedAts[i]);
      insertPoint(runId, 39.9, 116.4);
    }

    const first = settleTimedOutRuns(db, rules, BASE_MS);
    const second = settleTimedOutRuns(db, rules, BASE_MS);

    expect(first).toBe(2);
    expect(second).toBe(0);

    await db.close();
  });

  it("跨北京时间 0 点：第一天占格后，第二天再圈到它是 reinforced 而非 skipped_today", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    clock.set(DAY1_MS);
    const day1Res = await runSquareLoop(app, token, clock);
    const day1 = day1Res.json() as { result: { captured: number } };
    expect(day1.result.captured).toBeGreaterThan(0);

    clock.set(DAY2_MS);
    const day2Res = await runSquareLoop(app, token, clock);
    const day2 = day2Res.json() as {
      result: { captured: number; reinforced: number; weakened: number; cells: { outcome: string }[] };
    };

    expect(day2.result.reinforced).toBeGreaterThan(0);
    expect(day2.result.captured).toBe(0);
    expect(day2.result.weakened).toBe(0);
    expect(day2.result.cells.every((c) => c.outcome !== "skipped_today")).toBe(true);

    await app.close();
    db.close();
  });
});
