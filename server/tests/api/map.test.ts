import path from "node:path";
import { fileURLToPath } from "node:url";

import { latLngToCell } from "h3-js";
import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { loadRules } from "../../src/config.js";
import { CONSENT_VERSION } from "../../src/consent-version.js";
import { openDb } from "../../src/db/schema.js";
import { offset } from "../helpers/geo.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

const ORIGIN = { lat: 39.9, lng: 116.4 };

interface CellView {
  id: string;
  kind: "mine" | "other" | "wild";
  defense: number;
}

function createTestApp() {
  const db = openDb(":memory:");
  let nowMs = Date.now();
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
    now: () => nowMs,
  });

  return { app, db, setNow: (ms: number) => { nowMs = ms; } };
}

async function login(
  app: ReturnType<typeof createTestApp>["app"],
  code: string,
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { code },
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

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

function playerId(
  db: ReturnType<typeof createTestApp>["db"],
  openid: string,
): number {
  return (
    db.prepare("SELECT id FROM players WHERE openid = ?").get(openid) as {
      id: number;
    }
  ).id;
}

function insertCell(
  db: ReturnType<typeof createTestApp>["db"],
  id: string,
  kind: "player" | "wild",
  ownerId: number | null,
  defense: number,
): void {
  db.prepare(
    "INSERT INTO cells (id, kind, owner_id, defense) VALUES (?, ?, ?, ?)",
  ).run(id, kind, ownerId, defense);
}

/** 登录 A/B 并同意，预置 1 公里内 4 个格 + 2 公里外 1 个格 */
async function setupSeeded() {
  const { app, db, setNow } = createTestApp();
  const tokenA = await login(app, "code-a");
  const tokenB = await login(app, "code-b");
  await consent(app, tokenA);
  await consent(app, tokenB);

  const aId = playerId(db, "openid-code-a");
  const bId = playerId(db, "openid-code-b");

  const cellAt = (east: number, north: number) => {
    const p = offset(ORIGIN.lat, ORIGIN.lng, east, north);
    return latLngToCell(p.lat, p.lng, 10);
  };

  const a1 = cellAt(250, 0);
  const a2 = cellAt(0, 250);
  const b1 = cellAt(-250, 0);
  const w1 = cellAt(0, -250);
  const far = cellAt(2000, 0);

  insertCell(db, a1, "player", aId, 3);
  insertCell(db, a2, "player", aId, 1);
  insertCell(db, b1, "player", bId, 3);
  insertCell(db, w1, "wild", null, 1);
  insertCell(db, far, "player", aId, 3);

  return { app, db, setNow, tokenA, tokenB, aId, bId, a1, a2, b1, w1, far };
}

describe("POST /v1/map", () => {
  it("未登录 401；未同意 403 consent_required；lat 为字符串/null/200 均 400", async () => {
    const { app, db } = createTestApp();

    const noToken = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: ORIGIN,
    });
    expect(noToken.statusCode).toBe(401);
    expect(noToken.json()).toEqual({
      error: { code: "unauthorized", message: "请重新登录" },
    });

    const token = await login(app, "code-a");
    const noConsent = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: ORIGIN,
      headers: auth(token),
    });
    expect(noConsent.statusCode).toBe(403);
    expect(noConsent.json()).toEqual({
      error: {
        code: "consent_required",
        message: "需要先同意位置信息使用说明",
      },
    });

    await consent(app, token);

    for (const lat of ["39.9", null, 200]) {
      const res = await app.inject({
        method: "POST",
        url: "/v1/map",
        payload: { lat, lng: 116.4 },
        headers: auth(token),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        error: { code: "invalid_input", message: "请求参数有误" },
      });
    }

    await app.close();
    db.close();
  });

  it("返回 1 公里内 2 mine / 1 other / 1 wild，2 公里外不返回，防御值正确", async () => {
    const { app, db, tokenA, a1, a2, b1, w1, far } = await setupSeeded();

    const res = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: ORIGIN,
      headers: auth(tokenA),
    });

    expect(res.statusCode).toBe(200);
    const cells = (res.json() as { cells: CellView[] }).cells;
    expect(cells).toHaveLength(4);

    expect(cells.filter((c) => c.kind === "mine")).toHaveLength(2);
    expect(cells.filter((c) => c.kind === "other")).toHaveLength(1);
    expect(cells.filter((c) => c.kind === "wild")).toHaveLength(1);
    expect(cells.some((c) => c.id === far)).toBe(false);

    const byId = new Map(cells.map((c) => [c.id, c]));
    expect(byId.get(a1)?.defense).toBe(3);
    expect(byId.get(a2)?.defense).toBe(1);
    expect(byId.get(b1)?.defense).toBe(3);
    expect(byId.get(w1)?.defense).toBe(1);

    await app.close();
    db.close();
  });

  it("隐私：响应无 owner/player/nickname/openid，格子对象键恰为 id/kind/defense，且不含 B 的玩家 ID", async () => {
    const { app, db, tokenA, bId } = await setupSeeded();

    const res = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: ORIGIN,
      headers: auth(tokenA),
    });

    expect(res.statusCode).toBe(200);

    for (const needle of ["owner", "player", "nickname", "openid"]) {
      expect(res.body).not.toContain(needle);
    }

    const cells = (res.json() as { cells: CellView[] }).cells;
    for (const cell of cells) {
      expect(Object.keys(cell).sort()).toEqual(["defense", "id", "kind"]);
      for (const value of Object.values(cell)) {
        expect(value).not.toBe(bId);
      }
    }

    await app.close();
    db.close();
  });

  it("B 请求同一位置：A 的格是 other，B 自己的是 mine，野生仍是 wild", async () => {
    const { app, db, tokenB, a1, a2, b1, w1 } = await setupSeeded();

    const res = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: ORIGIN,
      headers: auth(tokenB),
    });

    expect(res.statusCode).toBe(200);
    const cells = (res.json() as { cells: CellView[] }).cells;
    const kindById = new Map(cells.map((c) => [c.id, c.kind]));

    expect(kindById.get(a1)).toBe("other");
    expect(kindById.get(a2)).toBe("other");
    expect(kindById.get(b1)).toBe("mine");
    expect(kindById.get(w1)).toBe("wild");

    await app.close();
    db.close();
  });

  it("同一天多次请求只写 1 条 open；次日再请求写第 2 条；事件任何列都不含坐标", async () => {
    const { app, db, setNow, tokenA } = await setupSeeded();

    for (let i = 0; i < 3; i++) {
      await app.inject({
        method: "POST",
        url: "/v1/map",
        payload: ORIGIN,
        headers: auth(tokenA),
      });
    }

    const countOpen = () =>
      (
        db.prepare("SELECT COUNT(*) AS count FROM events WHERE type = 'open'").get() as {
          count: number;
        }
      ).count;

    expect(countOpen()).toBe(1);

    setNow(Date.now() + 24 * 60 * 60 * 1000);
    await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: ORIGIN,
      headers: auth(tokenA),
    });
    expect(countOpen()).toBe(2);

    const events = db.prepare("SELECT * FROM events").all() as Record<
      string,
      unknown
    >[];
    for (const event of events) {
      for (const value of Object.values(event)) {
        expect(value).not.toBe(ORIGIN.lat);
        expect(value).not.toBe(ORIGIN.lng);
      }
    }

    await app.close();
    db.close();
  });

  it("请求坐标不入库：points、runs 行数不变", async () => {
    const { app, db, tokenA } = await setupSeeded();

    const countPoints = () =>
      (db.prepare("SELECT COUNT(*) AS count FROM points").get() as { count: number })
        .count;
    const countRuns = () =>
      (db.prepare("SELECT COUNT(*) AS count FROM runs").get() as { count: number })
        .count;

    const beforePoints = countPoints();
    const beforeRuns = countRuns();

    await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: ORIGIN,
      headers: auth(tokenA),
    });

    expect(countPoints()).toBe(beforePoints);
    expect(countRuns()).toBe(beforeRuns);

    await app.close();
    db.close();
  });
});
