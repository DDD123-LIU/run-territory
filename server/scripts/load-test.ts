// 压测脚本：进程内启动服务，写入虚拟玩家后并发圈地，统计耗时与错误率。
// 用法：npm run load-test -- --seconds 300 --players 50
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { buildApp } from "../src/api/app.js";
import { hashToken } from "../src/api/auth.js";
import { loadRules } from "../src/config.js";
import { CONSENT_VERSION } from "../src/consent-version.js";
import { openDb } from "../src/db/schema.js";
import { offset } from "../tests/helpers/geo.js";

const serverDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

interface LatLng {
  lat: number;
  lng: number;
}

interface EndpointStat {
  count: number;
  latencies: number[];
  non2xx: number;
}

/** 所有虚拟玩家的方块都错开几百米，避免全部挤在同一批格子 */
function playerOrigin(index: number): LatLng {
  const col = index % 20;
  const row = Math.floor(index / 20);
  return offset(39.9, 116.4, col * 500, row * 500);
}

/** 以 origin 为左下角，生成约 300×300 米方块的 4 个角与回起点点 */
function square(origin: LatLng): LatLng[] {
  return [
    origin,
    offset(origin.lat, origin.lng, 300, 0),
    offset(origin.lat, origin.lng, 300, 300),
    offset(origin.lat, origin.lng, 0, 300),
    offset(origin.lat, origin.lng, 0, 30),
  ];
}

function parseArgs(argv: string[]): { seconds: number; players: number } {
  let seconds = 300;
  let players = 50;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--seconds") seconds = Number(argv[i + 1]);
    else if (argv[i] === "--players") players = Number(argv[i + 1]);
  }
  if (!Number.isInteger(seconds) || seconds <= 0) {
    throw new Error("--seconds 必须是正整数");
  }
  if (!Number.isInteger(players) || players <= 0) {
    throw new Error("--players 必须是正整数");
  }
  return { seconds, players };
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function newStat(): EndpointStat {
  return { count: 0, latencies: [], non2xx: 0 };
}

function record(stat: EndpointStat, result: { status: number; ms: number }): void {
  stat.count += 1;
  stat.latencies.push(result.ms);
  if (result.status < 200 || result.status >= 300) {
    stat.non2xx += 1;
  }
}

function percentile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((q / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx] * 100) / 100;
}

function makeRequest(baseUrl: string) {
  return async function request(
    pathname: string,
    body: unknown,
    token: string,
  ): Promise<{ status: number; ms: number; json: unknown }> {
    const start = performance.now();
    const res = await fetch(baseUrl + pathname, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const ms = performance.now() - start;
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // 忽略无响应体
    }
    return { status: res.status, ms, json };
  };
}

function point(p: LatLng) {
  return { lat: p.lat, lng: p.lng, accuracy: 10, speed: 0 };
}

function createPlayers(db: ReturnType<typeof openDb>, count: number, now: number) {
  const insertPlayer = db.prepare(
    "INSERT INTO players (openid, created_at) VALUES (?, ?)",
  );
  const insertSession = db.prepare(
    "INSERT INTO sessions (token_hash, player_id, expires_at) VALUES (?, ?, ?)",
  );
  const insertConsent = db.prepare(
    "INSERT INTO consents (player_id, version, agreed_at) VALUES (?, ?, ?)",
  );

  const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const players: { token: string; origin: LatLng }[] = [];

  for (let i = 0; i < count; i++) {
    const playerId = Number(
      insertPlayer.run(`load-player-${i}`, now).lastInsertRowid,
    );
    const token = `load-token-${i}-${randomBytes(16).toString("base64url")}`;
    insertSession.run(hashToken(token), playerId, now + SESSION_TTL_MS);
    insertConsent.run(playerId, CONSENT_VERSION, now);
    players.push({ token, origin: playerOrigin(i) });
  }

  return players;
}

async function playerLoop(
  origin: LatLng,
  token: string,
  deadline: number,
  request: ReturnType<typeof makeRequest>,
  stats: { start: EndpointStat; points: EndpointStat; map: EndpointStat },
  closed: { value: number },
): Promise<void> {
  const corners = square(origin);

  while (Date.now() < deadline) {
    // 开局（第 1 点）
    let res = await request("/v1/runs/start", point(corners[0]), token);
    record(stats.start, res);

    // 依次打剩余 3 个角与回起点（第 5 点成圈）
    for (let i = 1; i < corners.length; i++) {
      await sleep(1000 + Math.floor(Math.random() * 2000));
      res = await request("/v1/runs/current/points", point(corners[i]), token);
      record(stats.points, res);

      if (i === corners.length - 1) {
        const body = res.json as { run?: { status?: string } } | null;
        if (body?.run?.status === "closed") {
          closed.value += 1;
        }
      }
    }

    // 看一次地图
    await sleep(1000 + Math.floor(Math.random() * 2000));
    res = await request("/v1/map", { lat: origin.lat, lng: origin.lng }, token);
    record(stats.map, res);
  }
}

function buildResult(
  stats: { start: EndpointStat; points: EndpointStat; map: EndpointStat },
  closed: { value: number },
  durationSec: number,
): string {
  const all = [
    ...stats.start.latencies,
    ...stats.points.latencies,
    ...stats.map.latencies,
  ];
  const total = stats.start.count + stats.points.count + stats.map.count;
  const totalNon2xx =
    stats.start.non2xx + stats.points.non2xx + stats.map.non2xx;
  const non2xxPct = total === 0 ? 0 : (totalNon2xx / total) * 100;
  const pointsP95 = percentile(stats.points.latencies, 95);
  const passed = pointsP95 < 300 && non2xxPct < 1;

  return [
    "# 压测结果（LOAD-RESULT）",
    "",
    `- 运行时长：${durationSec} 秒`,
    `- 总请求数：${total}`,
    `- 每类接口请求数：start ${stats.start.count} / points ${stats.points.count} / map ${stats.map.count}`,
    `- 全部请求 p50 / p95 / p99（毫秒）：${percentile(all, 50)} / ${percentile(all, 95)} / ${percentile(all, 99)}`,
    `- 打点接口 p95（毫秒）：${pointsP95}`,
    `- 非 2xx 比例：${non2xxPct.toFixed(2)}%（${totalNon2xx} / ${total}）`,
    `- 成圈次数：${closed.value}`,
    `- CPU：${os.cpus()[0]?.model ?? "unknown"}`,
    `- Node：${process.version}`,
    "",
    "目标：打点接口 p95 < 300 毫秒、非 2xx 比例 < 1%",
    `结论：${passed ? "达标" : "未达标"}`,
    "",
  ].join("\n");
}

async function main(): Promise<void> {
  const { seconds, players } = parseArgs(process.argv.slice(2));

  // 日志关闭：压测不输出请求日志
  process.env.LOG_LEVEL = "silent";

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "run-grab-load-"));
  const dbPath = path.join(tmpDir, "load.db");

  let db: ReturnType<typeof openDb> | undefined;
  let app: ReturnType<typeof buildApp> | undefined;

  try {
    const rules = loadRules(
      path.resolve(serverDir, "tests/fixtures/rules.test.json"),
    );
    // 压测打点很快，放宽段均速，避免被全部判作废
    rules.maxSegmentSpeedKmh = 100000;

    db = openDb(dbPath);
    app = buildApp({
      db,
      rules,
      env: {
        port: 0,
        dbPath,
        backupDir: tmpDir,
        douyinAppid: "load-test",
        douyinSecret: "load-test",
        adminToken: "load-test",
      },
      douyin: {
        async code2session() {
          throw new Error("压测不走登录");
        },
      },
      now: Date.now,
    });

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const now = Date.now();
    const virtualPlayers = createPlayers(db, players, now);

    const stats = {
      start: newStat(),
      points: newStat(),
      map: newStat(),
    };
    const closed = { value: 0 };
    const deadline = Date.now() + seconds * 1000;
    const request = makeRequest(baseUrl);

    console.log(`开始压测：${players} 人、${seconds} 秒，端口 ${address.port}`);

    await Promise.all(
      virtualPlayers.map((p) =>
        playerLoop(p.origin, p.token, deadline, request, stats, closed),
      ),
    );

    const durationSec = Math.round((Date.now() - now) / 1000);
    const result = buildResult(stats, closed, durationSec);

    console.log(result);
    writeFileSync(path.resolve(serverDir, "LOAD-RESULT.md"), result, "utf8");
    console.log(`已写入 ${path.resolve(serverDir, "LOAD-RESULT.md")}`);
  } finally {
    if (app !== undefined) {
      await app.close();
    }
    if (db !== undefined) {
      db.close();
    }
    rmSync(tmpDir, { recursive: true, force: true });
    console.log("已删除临时数据库目录");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
