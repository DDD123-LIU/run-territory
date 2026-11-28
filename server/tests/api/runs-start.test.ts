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

const OPENID = "openid-for-runs-start-test";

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
      async code2session() {
        return { openid: OPENID };
      },
      async checkText() {
        return "pass";
      },
    },
    now: () => Date.now(),
  });

  return { app, db };
}

async function login(
  app: ReturnType<typeof createTestApp>["app"],
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { code: "code-1" },
  });
  return (res.json() as { token: string }).token;
}

async function consent(
  app: ReturnType<typeof createTestApp>["app"],
  token: string,
): Promise<void> {
  await app.inject({
    method: "POST",
    url: "/v1/consent",
    payload: { version: CONSENT_VERSION },
    headers: { authorization: `Bearer ${token}` },
  });
}

async function loginAndConsent(
  app: ReturnType<typeof createTestApp>["app"],
): Promise<string> {
  const token = await login(app);
  await consent(app, token);
  return token;
}

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

const VALID_POINT = { lat: 39.9, lng: 116.4, accuracy: 10, speed: 0 };

describe("POST /v1/runs/start", () => {
  it("未同意返回 403 consent_required，无令牌返回 401", async () => {
    const { app, db } = createTestApp();

    const noToken = await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: VALID_POINT,
    });

    const token = await login(app);
    const noConsent = await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: VALID_POINT,
      headers: auth(token),
    });

    expect(noToken.statusCode).toBe(401);
    expect(noToken.json()).toEqual({
      error: { code: "unauthorized", message: "请重新登录" },
    });
    expect(noConsent.statusCode).toBe(403);
    expect(noConsent.json()).toEqual({
      error: {
        code: "consent_required",
        message: "需要先同意位置信息使用说明",
      },
    });

    await app.close();
    db.close();
  });

  it("合格的第 1 点建局：pointCount=1，points 含本点", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndConsent(app);

    const res = await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: { ...VALID_POINT, clientTime: 1764200000000 },
      headers: auth(token),
    });

    const body = res.json() as {
      accepted: boolean;
      run: { status: string; pointCount: number; points: { seq: number; lat: number; lng: number }[] };
    };

    expect(res.statusCode).toBe(200);
    expect(body.accepted).toBe(true);
    expect(body.run.status).toBe("active");
    expect(body.run.pointCount).toBe(1);
    expect(body.run.points).toEqual([
      { seq: 1, lat: VALID_POINT.lat, lng: VALID_POINT.lng },
    ]);

    await app.close();
    db.close();
  });

  it("精度超限：accepted=false、rejectReason=accuracy、run=null，库里无新局，事件不含坐标", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndConsent(app);

    const res = await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: { ...VALID_POINT, accuracy: 26 },
      headers: auth(token),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      accepted: false,
      rejectReason: "accuracy",
      run: null,
      result: null,
    });

    const runs = db.prepare("SELECT COUNT(*) AS count FROM runs").get() as {
      count: number;
    };
    expect(runs.count).toBe(0);

    const event = db
      .prepare("SELECT type, reason FROM events")
      .get() as { type: string; reason: string | null };
    expect(event).toEqual({ type: "point_rejected", reason: "accuracy" });

    // 事件行不落坐标：events 表只有 day/player_id/type/reason，且响应体也不含坐标
    expect(res.body).not.toContain('"lat"');
    expect(res.body).not.toContain('"lng"');

    await app.close();
    db.close();
  });

  it("已有进行中的一局再开局返回 409 run_active", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndConsent(app);

    const first = await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: VALID_POINT,
      headers: auth(token),
    });
    const second = await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: VALID_POINT,
      headers: auth(token),
    });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toEqual({
      error: { code: "run_active", message: "已有进行中的一局" },
    });

    await app.close();
    db.close();
  });

  it("lat 为字符串、null、91 时返回 400 invalid_input", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndConsent(app);

    const asString = await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: { ...VALID_POINT, lat: "39.9" },
      headers: auth(token),
    });
    const asNull = await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: { ...VALID_POINT, lat: null },
      headers: auth(token),
    });
    const outOfRange = await app.inject({
      method: "POST",
      url: "/v1/runs/start",
      payload: { ...VALID_POINT, lat: 91 },
      headers: auth(token),
    });

    for (const res of [asString, asNull, outOfRange]) {
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        error: { code: "invalid_input", message: "请求参数有误" },
      });
    }

    await app.close();
    db.close();
  });
});
