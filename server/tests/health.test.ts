import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../src/api/app.js";
import { loadRules } from "../src/config.js";
import { openDb } from "../src/db/schema.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/rules.test.json",
);

describe("GET /health", () => {
  it("返回 200 与 { ok: true }", async () => {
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
          throw new Error("健康检查不应调用抖音登录");
        },
        async checkText() {
          return "pass";
        },
      },
      now: () => Date.now(),
    });

    const res = await app.inject({ method: "GET", url: "/health" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });

    await app.close();
    db.close();
  });
});
