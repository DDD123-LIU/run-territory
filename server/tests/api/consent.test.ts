import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { requireAuth } from "../../src/api/auth.js";
import { requireConsent } from "../../src/api/consent.js";
import { loadRules } from "../../src/config.js";
import { CONSENT_VERSION } from "../../src/consent-version.js";
import { openDb } from "../../src/db/schema.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

const OPENID = "openid-for-consent-test";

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

  // 测试专用路由：同时挂鉴权与同意检查
  app.post(
    "/test/needs-consent",
    { preHandler: [requireAuth({ db, now: () => Date.now() }), requireConsent({ db })] },
    async () => ({ ok: true }),
  );

  return { app, db };
}

async function loginAndGetToken(
  app: ReturnType<typeof createTestApp>["app"],
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { code: "code-1" },
  });

  return (res.json() as { token: string }).token;
}

describe("POST /v1/consent", () => {
  it("同意后返回 { ok: true }，重复同意不报错", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndGetToken(app);

    const first = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: { authorization: `Bearer ${token}` },
    });
    const second = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: { authorization: `Bearer ${token}` },
    });

    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ ok: true });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ ok: true });

    const rows = db
      .prepare("SELECT COUNT(*) AS count FROM consents WHERE version = ?")
      .get(CONSENT_VERSION) as { count: number };

    expect(rows.count).toBe(1);

    await app.close();
    db.close();
  });

  it("重复同意保留第一次的 agreed_at", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndGetToken(app);

    await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: { authorization: `Bearer ${token}` },
    });

    // 把第一次同意时间固定成一个可区分的历史值，验证第二次同意不会覆盖它
    db.prepare(
      "UPDATE consents SET agreed_at = ? WHERE version = ?",
    ).run(12345, CONSENT_VERSION);

    await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: { authorization: `Bearer ${token}` },
    });

    const row = db
      .prepare("SELECT agreed_at AS agreedAt FROM consents WHERE version = ?")
      .get(CONSENT_VERSION) as { agreedAt: number };

    expect(row.agreedAt).toBe(12345);

    await app.close();
    db.close();
  });

  it("version 不对返回 400 invalid_input", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndGetToken(app);

    const wrong = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: "1999-01-01" },
      headers: { authorization: `Bearer ${token}` },
    });

    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toEqual({
      error: { code: "invalid_input", message: "请求参数有误" },
    });

    await app.close();
    db.close();
  });

  it("同意后再登录 consented=true", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndGetToken(app);

    await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: { authorization: `Bearer ${token}` },
    });

    const relogin = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: { code: "code-2" },
    });

    expect(relogin.statusCode).toBe(200);
    expect((relogin.json() as { consented: boolean }).consented).toBe(true);

    await app.close();
    db.close();
  });

  it("响应体里不含 openid", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndGetToken(app);

    const res = await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.body).not.toContain(OPENID);

    await app.close();
    db.close();
  });
});

describe("requireConsent", () => {
  it("未同意返回 403 consent_required，同意后返回 200", async () => {
    const { app, db } = createTestApp();
    const token = await loginAndGetToken(app);

    const before = await app.inject({
      method: "POST",
      url: "/test/needs-consent",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(before.statusCode).toBe(403);
    expect(before.json()).toEqual({
      error: {
        code: "consent_required",
        message: "需要先同意位置信息使用说明",
      },
    });

    await app.inject({
      method: "POST",
      url: "/v1/consent",
      payload: { version: CONSENT_VERSION },
      headers: { authorization: `Bearer ${token}` },
    });

    const after = await app.inject({
      method: "POST",
      url: "/test/needs-consent",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(after.statusCode).toBe(200);
    expect(after.json()).toEqual({ ok: true });

    await app.close();
    db.close();
  });
});
