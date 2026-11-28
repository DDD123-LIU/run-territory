import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { loadRules } from "../../src/config.js";
import { CONSENT_VERSION } from "../../src/consent-version.js";
import { openDb } from "../../src/db/schema.js";
import { offset } from "../helpers/geo.js";

// 日志级别降到最低，确保所有日志都写进内存流
process.env.LOG_LEVEL = "trace";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

const OPENID = "openid-for-log-leak-test";
const BASE_MS = Date.UTC(2026, 10, 28, 4, 0, 0);

const ORIGIN = { lat: 39.9, lng: 116.4 };
const P = (east: number, north: number) =>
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
  const lines: string[] = [];
  const logStream = {
    write(line: string): void {
      lines.push(line);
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
    logStream,
  });

  return { app, db, clock, lines };
}

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

function point(p: { lat: number; lng: number }) {
  return { lat: p.lat, lng: p.lng, accuracy: 10, speed: 0 };
}

describe("日志隐私", () => {
  it("登录到注销全程，日志不出现坐标、令牌、openid 与请求体", async () => {
    const { app, db, clock, lines } = createTestApp();

    // 记录这一过程里所有发过的坐标（每个经纬度保留 5 位小数）
    const sentCoords = new Set<string>();
    const record = (p: { lat: number; lng: number }) => {
      sentCoords.add(p.lat.toFixed(5));
      sentCoords.add(p.lng.toFixed(5));
    };

    const post = (url: string, payload: unknown, token: string) =>
      app.inject({
        method: "POST",
        url,
        payload,
        headers: auth(token),
      });

    // 登录
    const loginRes = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: { code: "code-1" },
    });
    const token = (loginRes.json() as { token: string }).token;

    // 同意
    await post("/v1/consent", { version: CONSENT_VERSION }, token);

    // 看地图
    record(ORIGIN);
    await post("/v1/map", { lat: ORIGIN.lat, lng: ORIGIN.lng }, token);

    // 开局
    const s0 = P(0, 0);
    record(s0);
    await post("/v1/runs/start", point(s0), token);

    // 打点 1
    clock.advance(120000);
    const p1 = P(200, 0);
    record(p1);
    await post("/v1/runs/current/points", point(p1), token);

    // 中间夹一个被拒的点（太近）
    clock.advance(120000);
    const rejected = P(200, 20);
    record(rejected);
    const rejectedRes = await post("/v1/runs/current/points", point(rejected), token);
    expect((rejectedRes.json() as { accepted: boolean }).accepted).toBe(false);

    // 打点 2
    clock.advance(120000);
    const p2 = P(200, 200);
    record(p2);
    await post("/v1/runs/current/points", point(p2), token);

    // 打点 3
    clock.advance(120000);
    const p3 = P(0, 200);
    record(p3);
    await post("/v1/runs/current/points", point(p3), token);

    // 回到起点成圈
    clock.advance(120000);
    const close = P(0, 30);
    record(close);
    const closeRes = await post("/v1/runs/current/points", point(close), token);
    expect((closeRes.json() as { run: { status: string } }).run.status).toBe("closed");

    // 再开一局 → 结束
    const s1 = P(0, 0);
    record(s1);
    await post("/v1/runs/start", point(s1), token);
    await app.inject({
      method: "POST",
      url: "/v1/runs/current/finish",
      headers: auth(token),
    });

    // 再开一局 → 段均速作废
    const s2 = P(0, 0);
    record(s2);
    await post("/v1/runs/start", point(s2), token);
    clock.advance(10000);
    const tooFast = P(200, 0);
    record(tooFast);
    const voidRes = await post("/v1/runs/current/points", point(tooFast), token);
    expect((voidRes.json() as { run: { status: string } }).run.status).toBe("void");

    // 用错误参数调打点接口（400）
    const badRes = await post(
      "/v1/runs/current/points",
      { lat: "not-a-number", lng: "not-a-number", accuracy: 10, speed: 0 },
      token,
    );
    expect(badRes.statusCode).toBe(400);

    // 注销
    await post("/v1/account/delete", { confirm: true }, token);

    const all = lines.join("\n");

    // 0. 确保日志确实写进了内存流，避免空过
    expect(lines.length).toBeGreaterThan(0);

    // 1. 日志全文不出现任何一个坐标字符串（保留 5 位小数）
    for (const coord of sentCoords) {
      expect(all).not.toContain(coord);
    }

    // 2. 坐标类键名后面不能跟数字（只允许 "[已隐藏]"）
    expect(all).not.toMatch(/"(lat|lng|latitude|longitude)"\s*:\s*-?\d/);

    // 3. 不出现令牌原文与 openid
    expect(all).not.toContain(token);
    expect(all).not.toContain(OPENID);

    // 4. 没有任何一行包含请求体（例如 accuracy 后跟数字）
    expect(all).not.toMatch(/"accuracy"\s*:\s*-?\d/);

    await app.close();
    db.close();
  });
});
