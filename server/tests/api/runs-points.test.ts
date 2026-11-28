import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { loadRules } from "../../src/config.js";
import { CONSENT_VERSION } from "../../src/consent-version.js";
import { openDb } from "../../src/db/schema.js";
import type { LatLng } from "../../src/rules/types.js";
import { offset } from "../helpers/geo.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

const OPENID = "openid-for-runs-points-test";
const BASE_MS = Date.UTC(2026, 10, 28, 4, 0, 0);

const ORIGIN = { lat: 39.9, lng: 116.4 };
const P = (east: number, north: number): LatLng =>
  offset(ORIGIN.lat, ORIGIN.lng, east, north);

function createTestApp() {
  const db = openDb(":memory:");
  const rules = loadRules(RULES_FIXTURE);
  let current = BASE_MS;
  const clock = {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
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
      async code2session() {
        return { openid: OPENID };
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
type Clock = ReturnType<typeof createTestApp>["clock"];

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

function point(p: LatLng, over: Record<string, unknown> = {}) {
  return { lat: p.lat, lng: p.lng, accuracy: 10, speed: 0, ...over };
}

async function loginAndConsent(app: App): Promise<string> {
  const loginRes = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { code: "code-1" },
  });
  const token = (loginRes.json() as { token: string }).token;
  await app.inject({
    method: "POST",
    url: "/v1/consent",
    payload: { version: CONSENT_VERSION },
    headers: auth(token),
  });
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

function postPoint(app: App, token: string, p: LatLng, over: Record<string, unknown> = {}) {
  return app.inject({
    method: "POST",
    url: "/v1/runs/current/points",
    payload: point(p, over),
    headers: auth(token),
  });
}

describe("POST /v1/runs/current/points 打点校验", () => {
  it("太近返回 too_close，点数不变", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    clock.advance(120000);
    const res = await postPoint(app, token, P(20, 0));
    const body = res.json() as { accepted: boolean; rejectReason: string; run: { pointCount: number } };

    expect(body.accepted).toBe(false);
    expect(body.rejectReason).toBe("too_close");
    expect(body.run.pointCount).toBe(1);

    const count = db.prepare("SELECT COUNT(*) AS count FROM points").get() as { count: number };
    expect(count.count).toBe(1);

    await app.close();
    db.close();
  });

  it("太远返回 too_far，点数不变", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    clock.advance(120000);
    const res = await postPoint(app, token, P(500, 0));
    const body = res.json() as { accepted: boolean; rejectReason: string; run: { pointCount: number } };

    expect(body.accepted).toBe(false);
    expect(body.rejectReason).toBe("too_far");
    expect(body.run.pointCount).toBe(1);

    const count = db.prepare("SELECT COUNT(*) AS count FROM points").get() as { count: number };
    expect(count.count).toBe(1);

    await app.close();
    db.close();
  });

  it("瞬时速度超限返回 instant_speed，点数不变", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    clock.advance(120000);
    const res = await postPoint(app, token, P(100, 0), { speed: 5 });
    const body = res.json() as { accepted: boolean; rejectReason: string; run: { pointCount: number } };

    expect(body.accepted).toBe(false);
    expect(body.rejectReason).toBe("instant_speed");
    expect(body.run.pointCount).toBe(1);

    const count = db.prepare("SELECT COUNT(*) AS count FROM points").get() as { count: number };
    expect(count.count).toBe(1);

    await app.close();
    db.close();
  });

  it("打满 maxPoints 个点后再打返回 max_points，点数不变", async () => {
    const { app, db, rules, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    for (let i = 1; i <= rules.maxPoints - 1; i++) {
      clock.advance(60000);
      await postPoint(app, token, P(i * 100, 0));
    }

    clock.advance(60000);
    const res = await postPoint(app, token, P(rules.maxPoints * 100, 0));
    const body = res.json() as { accepted: boolean; rejectReason: string; run: { pointCount: number } };

    expect(body.accepted).toBe(false);
    expect(body.rejectReason).toBe("max_points");
    expect(body.run.pointCount).toBe(rules.maxPoints);

    const count = db.prepare("SELECT COUNT(*) AS count FROM points").get() as { count: number };
    expect(count.count).toBe(rules.maxPoints);

    await app.close();
    db.close();
  });

  it("段均速超限作废：status=void、voidReason=segment_speed，cells 无变化，points 不含该点", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    clock.advance(10000);
    const res = await postPoint(app, token, P(200, 0));
    const body = res.json() as {
      accepted: boolean;
      rejectReason: string | null;
      run: { status: string; voidReason: string | null; pointCount: number };
    };

    expect(body.accepted).toBe(false);
    expect(body.rejectReason).toBeNull();
    expect(body.run.status).toBe("void");
    expect(body.run.voidReason).toBe("segment_speed");
    expect(body.run.pointCount).toBe(1);

    const points = db.prepare("SELECT seq FROM points ORDER BY seq").all() as { seq: number }[];
    expect(points.map((p) => p.seq)).toEqual([1]);

    const cells = db.prepare("SELECT COUNT(*) AS count FROM cells").get() as { count: number };
    expect(cells.count).toBe(0);

    await app.close();
    db.close();
  });

  it("作废后再打点返回 404 no_active_run", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    clock.advance(10000);
    await postPoint(app, token, P(200, 0));

    clock.advance(120000);
    const res = await postPoint(app, token, P(300, 0));

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: "no_active_run", message: "没有进行中的一局" },
    });

    await app.close();
    db.close();
  });

  it("未成圈时 nearestCloseableMeters：2 个点为 null，3 个点为整数", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await startRun(app, token, P(0, 0));
    clock.advance(120000);
    await postPoint(app, token, P(200, 0));

    const twoPoints = await app.inject({
      method: "GET",
      url: "/v1/runs/current",
      headers: auth(token),
    });
    const twoBody = twoPoints.json() as {
      run: { points: unknown[]; nearestCloseableMeters: number | null };
    };
    expect(twoBody.run.points).toHaveLength(2);
    expect(twoBody.run.nearestCloseableMeters).toBeNull();

    clock.advance(120000);
    await postPoint(app, token, P(400, 0));

    const threePoints = await app.inject({
      method: "GET",
      url: "/v1/runs/current",
      headers: auth(token),
    });
    const threeBody = threePoints.json() as {
      run: { nearestCloseableMeters: number | null };
    };
    expect(threeBody.run.nearestCloseableMeters).toBe(400);

    await app.close();
    db.close();
  });
});
