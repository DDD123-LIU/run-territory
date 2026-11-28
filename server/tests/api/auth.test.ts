import { createHash } from "node:crypto";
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

const OPENID = "openid-for-auth-test";

/** 造一个注入了假抖音登录的测试应用 */
function createTestApp(options: { openid?: string; loginFails?: boolean } = {}) {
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
        if (options.loginFails === true) {
          throw new Error("Douyin登录失败（errcode=40018）");
        }
        return { openid: options.openid ?? OPENID };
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
  code = "code-1",
) {
  return app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { code },
  });
}

describe("POST /v1/auth/login", () => {
  it("登录成功返回令牌，consented=false，库里不存令牌原文", async () => {
    const { app, db } = createTestApp();

    const res = await login(app);
    const body = res.json() as {
      token: string;
      consentVersion: string;
      consented: boolean;
    };

    expect(res.statusCode).toBe(200);
    expect(typeof body.token).toBe("string");
    expect(body.token.length).toBeGreaterThan(0);
    expect(body.consentVersion).toBe(CONSENT_VERSION);
    expect(body.consented).toBe(false);

    const row = db
      .prepare("SELECT token_hash AS tokenHash, expires_at AS expiresAt FROM sessions")
      .get() as { tokenHash: string; expiresAt: number };

    expect(row.tokenHash).not.toBe(body.token);
    expect(row.tokenHash).toBe(
      createHash("sha256").update(body.token).digest("hex"),
    );
    expect(row.expiresAt).toBeGreaterThan(Date.now());

    await app.close();
    db.close();
  });

  it("同一 openid 第二次登录不新建玩家", async () => {
    const { app, db } = createTestApp();

    const first = await login(app);
    const second = await login(app);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);

    const players = db
      .prepare("SELECT COUNT(*) AS count FROM players")
      .get() as { count: number };

    expect(players.count).toBe(1);

    await app.close();
    db.close();
  });

  it("抖音登录失败返回 401 unauthorized", async () => {
    const { app, db } = createTestApp({ loginFails: true });

    const res = await login(app);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { code: "unauthorized", message: "请重新登录" },
    });

    await app.close();
    db.close();
  });

  it("code 为空返回 400 invalid_input", async () => {
    const { app, db } = createTestApp();

    const empty = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: { code: "" },
    });
    const missing = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: {},
    });

    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toEqual({
      error: { code: "invalid_input", message: "请求参数有误" },
    });
    expect(missing.statusCode).toBe(400);

    await app.close();
    db.close();
  });

  it("请求体超过 16 KB 返回 400 invalid_input", async () => {
    const { app, db } = createTestApp();

    const res = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: { code: "x".repeat(20 * 1024) },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: { code: "invalid_input", message: "请求参数有误" },
    });

    await app.close();
    db.close();
  });
});

describe("requireAuth", () => {
  const consentBody = { version: CONSENT_VERSION };

  it("无令牌、错误令牌、过期令牌都返回 401", async () => {
    const { app, db } = createTestApp();

    const noToken = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: consentBody,
    });

    const badToken = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: consentBody,
      headers: { authorization: "Bearer not-a-real-token" },
    });

    const loginRes = await login(app);
    const token = (loginRes.json() as { token: string }).token;
    db.prepare("UPDATE sessions SET expires_at = ?").run(Date.now() - 1000);

    const expired = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: consentBody,
      headers: { authorization: `Bearer ${token}` },
    });

    expect(noToken.statusCode).toBe(401);
    expect(badToken.statusCode).toBe(401);
    expect(expired.statusCode).toBe(401);
    expect(expired.json()).toEqual({
      error: { code: "unauthorized", message: "请重新登录" },
    });

    await app.close();
    db.close();
  });

  it("玩家已注销返回 403 account_deleted", async () => {
    const { app, db } = createTestApp();
    const loginRes = await login(app);
    const token = (loginRes.json() as { token: string }).token;

    db.prepare("UPDATE players SET deleted_at = ?").run(Date.now());

    const res = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: consentBody,
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({
      error: { code: "account_deleted", message: "账号已注销" },
    });

    await app.close();
    db.close();
  });
});

describe("响应体隐私", () => {
  it("所有响应体里都不含 openid", async () => {
    const { app, db } = createTestApp();

    const loginRes = await login(app);
    const token = (loginRes.json() as { token: string }).token;

    const consentRes = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: { authorization: `Bearer ${token}` },
    });

    for (const res of [loginRes, consentRes]) {
      expect(res.statusCode).toBeLessThan(400);
      expect(res.body).not.toContain(OPENID);
    }

    await app.close();
    db.close();
  });
});
