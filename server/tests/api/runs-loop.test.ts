import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/api/app.js";
import { loadRules } from "../../src/config.js";
import { CONSENT_VERSION } from "../../src/consent-version.js";
import { openDb } from "../../src/db/schema.js";
import { runCells } from "../../src/rules/cells.js";
import type { LatLng } from "../../src/rules/types.js";
import { offset } from "../helpers/geo.js";

process.env.LOG_LEVEL = "silent";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

const OPENID = "openid-for-runs-loop-test";
const BASE_MS = Date.UTC(2026, 10, 28, 4, 0, 0); // 北京时间 2026-11-28 12:00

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

function point(p: LatLng): { lat: number; lng: number; accuracy: number; speed: number } {
  return { lat: p.lat, lng: p.lng, accuracy: 10, speed: 0 };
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

/** 走完 400×400 米方形（第 5 点回到起点附近），返回第 5 点的响应 */
async function runSquareLoop(app: App, token: string, clock: Clock) {
  await app.inject({
    method: "POST",
    url: "/v1/runs/start",
    payload: point(SQUARE[0]),
    headers: auth(token),
  });

  let last;
  for (let i = 1; i < SQUARE.length; i++) {
    clock.advance(120000);
    last = await app.inject({
      method: "POST",
      url: "/v1/runs/current/points",
      payload: point(SQUARE[i]),
      headers: auth(token),
    });
  }
  return last!;
}

function getPlayerId(db: ReturnType<typeof createTestApp>["db"], openid = OPENID): number {
  return (db.prepare("SELECT id FROM players WHERE openid = ?").get(openid) as {
    id: number;
  }).id;
}

describe("POST /v1/runs/current/points 成圈结算", () => {
  it("走 400×400 米方形回到起点附近：status=closed，result.captured > 0", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    const res = await runSquareLoop(app, token, clock);
    const body = res.json() as {
      accepted: boolean;
      run: { status: string };
      result: { captured: number };
    };

    expect(body.accepted).toBe(true);
    expect(body.run.status).toBe("closed");
    expect(body.result.captured).toBeGreaterThan(0);

    await app.close();
    db.close();
  });

  it("成圈后写库：cells 归属数=captured，week_visits=cells.length，cell_daily_effects=非 skipped 数", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    const res = await runSquareLoop(app, token, clock);
    const body = res.json() as {
      result: { captured: number; cells: { outcome: string }[] };
    };
    const playerId = getPlayerId(db);

    const owned = db
      .prepare("SELECT COUNT(*) AS count FROM cells WHERE owner_id = ?")
      .get(playerId) as { count: number };
    expect(owned.count).toBe(body.result.captured);

    const weekVisits = db
      .prepare("SELECT COUNT(*) AS count FROM week_visits WHERE player_id = ?")
      .get(playerId) as { count: number };
    expect(weekVisits.count).toBe(body.result.cells.length);

    const daily = db
      .prepare("SELECT COUNT(*) AS count FROM cell_daily_effects WHERE player_id = ?")
      .get(playerId) as { count: number };
    const nonSkipped = body.result.cells.filter(
      (c) => c.outcome !== "skipped_today",
    ).length;
    expect(daily.count).toBe(nonSkipped);

    await app.close();
    db.close();
  });

  it("同一天再走同样的圈：全部 skipped_today，counts 全 0，格子不变", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    await runSquareLoop(app, token, clock);

    const snapshot = db
      .prepare("SELECT id, kind, owner_id, defense FROM cells ORDER BY id")
      .all() as { id: string; kind: string; owner_id: number | null; defense: number }[];

    const second = await runSquareLoop(app, token, clock);
    const body = second.json() as {
      result: { captured: number; reinforced: number; weakened: number; cells: { outcome: string }[] };
    };

    expect(body.result.captured).toBe(0);
    expect(body.result.reinforced).toBe(0);
    expect(body.result.weakened).toBe(0);
    expect(body.result.cells.every((c) => c.outcome === "skipped_today")).toBe(true);

    const after = db
      .prepare("SELECT id, kind, owner_id, defense FROM cells ORDER BY id")
      .all() as { id: string; kind: string; owner_id: number | null; defense: number }[];
    expect(after).toEqual(snapshot);

    await app.close();
    db.close();
  });

  it("圈内预置别人的格(防御1)与野生格(防御2)：别人的被删、野生变防御1，weakened=2", async () => {
    const { app, db, rules, clock } = createTestApp();
    const token = await loginAndConsent(app);

    // 预置另一个玩家
    const otherId = Number(
      db
        .prepare("INSERT INTO players (openid, created_at) VALUES (?, ?)")
        .run("openid-other", BASE_MS).lastInsertRowid,
    );

    // 计算成圈会结算的格子，取两个预置
    const cells = runCells({ polygon: SQUARE, outside: [], rules }).cells;
    expect(cells.length).toBeGreaterThanOrEqual(2);
    const [otherCell, wildCell] = cells;

    db.prepare(
      "INSERT INTO cells (id, kind, owner_id, defense) VALUES (?, 'player', ?, 1)",
    ).run(otherCell, otherId);
    db.prepare(
      "INSERT INTO cells (id, kind, owner_id, defense) VALUES (?, 'wild', NULL, 2)",
    ).run(wildCell);

    const res = await runSquareLoop(app, token, clock);
    const body = res.json() as { result: { weakened: number } };

    expect(body.result.weakened).toBe(2);

    const otherRow = db
      .prepare("SELECT COUNT(*) AS count FROM cells WHERE id = ?")
      .get(otherCell) as { count: number };
    expect(otherRow.count).toBe(0);

    const wildDefense = db
      .prepare("SELECT defense FROM cells WHERE id = ?")
      .get(wildCell) as { defense: number };
    expect(wildDefense.defense).toBe(1);

    await app.close();
    db.close();
  });

  it("成圈后 GET current 返回 run:null，runs.result_json 与响应 result 一致", async () => {
    const { app, db, clock } = createTestApp();
    const token = await loginAndConsent(app);

    const res = await runSquareLoop(app, token, clock);
    const body = res.json() as { result: unknown };

    const getRes = await app.inject({
      method: "GET",
      url: "/v1/runs/current",
      headers: auth(token),
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json()).toEqual({ run: null });

    const playerId = getPlayerId(db);
    const run = db
      .prepare("SELECT result_json AS resultJson FROM runs WHERE player_id = ?")
      .get(playerId) as { resultJson: string };
    expect(JSON.parse(run.resultJson)).toEqual(body.result);

    await app.close();
    db.close();
  });
});
