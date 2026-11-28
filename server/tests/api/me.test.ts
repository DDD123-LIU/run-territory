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

const OPENID = "openid-for-me-test";

function createTestApp(
  options: { checkText?: (text: string) => Promise<"pass" | "reject"> } = {},
) {
  const db = openDb(":memory:");
  const checkTextCalls: string[] = [];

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
      async checkText(text: string) {
        checkTextCalls.push(text);
        return options.checkText ? options.checkText(text) : "pass";
      },
    },
    now: () => Date.now(),
  });

  return { app, db, checkTextCalls };
}

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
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

describe("GET/POST /v1/me/name", () => {
  it("无令牌 → 401；首次 GET 返回跑者·开头，再次 GET 相同", async () => {
    const { app, db } = createTestApp();

    const noToken = await app.inject({ method: "GET", url: "/v1/me/name" });
    expect(noToken.statusCode).toBe(401);

    const token = await login(app);
    const first = await app.inject({
      method: "GET",
      url: "/v1/me/name",
      headers: auth(token),
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as { name: string };
    expect(firstBody.name.startsWith("跑者·")).toBe(true);

    const second = await app.inject({
      method: "GET",
      url: "/v1/me/name",
      headers: auth(token),
    });
    expect(second.json()).toEqual(firstBody);

    await app.close();
    db.close();
  });

  it("未同意定位也能调用（不返回 consent_required）", async () => {
    const { app, db } = createTestApp();

    const token = await login(app);
    const res = await app.inject({
      method: "GET",
      url: "/v1/me/name",
      headers: auth(token),
    });

    expect(res.statusCode).toBe(200);
    expect((res.json() as { name: string }).name).toBeTruthy();
    expect(res.body).not.toContain("consent_required");

    await app.close();
    db.close();
  });

  it("POST 合法名字且检测通过 → 返回新名，GET 一致", async () => {
    const { app, db } = createTestApp();

    const token = await login(app);
    const post = await app.inject({
      method: "POST",
      url: "/v1/me/name",
      payload: { name: "小明" },
      headers: auth(token),
    });

    expect(post.statusCode).toBe(200);
    expect(post.json()).toEqual({ name: "小明" });

    const get = await app.inject({
      method: "GET",
      url: "/v1/me/name",
      headers: auth(token),
    });
    expect(get.json()).toEqual({ name: "小明" });

    await app.close();
    db.close();
  });

  it("检测 reject → 400 name_rejected；检测抛错 → 503 name_check_unavailable；原名不变", async () => {
    // reject
    {
      const { app, db } = createTestApp({ checkText: async () => "reject" });
      const token = await login(app);

      const before = await app.inject({
        method: "GET",
        url: "/v1/me/name",
        headers: auth(token),
      });
      const original = (before.json() as { name: string }).name;

      const post = await app.inject({
        method: "POST",
        url: "/v1/me/name",
        payload: { name: "小明" },
        headers: auth(token),
      });
      expect(post.statusCode).toBe(400);
      expect(post.json()).toEqual({
        error: { code: "name_rejected", message: "这个名字不能用，换一个吧" },
      });

      const after = await app.inject({
        method: "GET",
        url: "/v1/me/name",
        headers: auth(token),
      });
      expect(after.json()).toEqual({ name: original });

      await app.close();
      db.close();
    }

    // 检测抛错
    {
      const { app, db } = createTestApp({
        checkText: async () => {
          throw new Error("检测失败");
        },
      });
      const token = await login(app);

      const before = await app.inject({
        method: "GET",
        url: "/v1/me/name",
        headers: auth(token),
      });
      const original = (before.json() as { name: string }).name;

      const post = await app.inject({
        method: "POST",
        url: "/v1/me/name",
        payload: { name: "小明" },
        headers: auth(token),
      });
      expect(post.statusCode).toBe(503);
      expect(post.json()).toEqual({
        error: {
          code: "name_check_unavailable",
          message: "暂时无法检查名字，请稍后再试",
        },
      });

      const after = await app.inject({
        method: "GET",
        url: "/v1/me/name",
        headers: auth(token),
      });
      expect(after.json()).toEqual({ name: original });

      await app.close();
      db.close();
    }
  });

  it("名字含 AI 或 13 个字 → 400 invalid_input，且未调用 checkText", async () => {
    const { app, db, checkTextCalls } = createTestApp();

    const token = await login(app);
    for (const name of ["AI跑者", "跑".repeat(13)]) {
      const post = await app.inject({
        method: "POST",
        url: "/v1/me/name",
        payload: { name },
        headers: auth(token),
      });
      expect(post.statusCode).toBe(400);
      expect(post.json()).toEqual({
        error: { code: "invalid_input", message: "请求参数有误" },
      });
    }

    expect(checkTextCalls).toHaveLength(0);

    await app.close();
    db.close();
  });
});
