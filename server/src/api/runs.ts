import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance, FastifyRequest } from "fastify";

import { dayKey } from "../time.js";
import { readRunPoints, settleRun, type StoredPoint } from "../db/settle-tx.js";
import { tx } from "../db/schema.js";
import { pointCell } from "../rules/cells.js";
import { detectLoop, nearestCloseableMeters } from "../rules/loop.js";
import { checkPoint } from "../rules/point-check.js";
import type { RulesConfig } from "../config.js";
import { AppError, type AppDeps } from "./app.js";
import { requireAuth } from "./auth.js";
import { requireConsent } from "./consent.js";

type RunStatus = "active" | "closed" | "open_ended" | "void";

interface RunRow {
  id: number;
  status: RunStatus;
  voidReason: string | null;
  startedAt: number;
  endedAt: number | null;
}

/** 解析并校验后的打点请求体 */
interface ParsedPoint {
  lat: number;
  lng: number;
  accuracy: number;
  speed: number;
  clientTime: number | null;
  serverTime: number;
}

/** 校验打点请求体；不通过抛 invalid_input */
export function parsePointBody(body: unknown, now: number): ParsedPoint {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("invalid_input");
  }

  const b = body as Record<string, unknown>;
  const { lat, lng, accuracy, speed, clientTime } = b;

  if (!isFiniteNumber(lat) || lat < -90 || lat > 90) {
    throw new AppError("invalid_input");
  }
  if (!isFiniteNumber(lng) || lng < -180 || lng > 180) {
    throw new AppError("invalid_input");
  }
  if (!isFiniteNumber(accuracy) || accuracy < 0) {
    throw new AppError("invalid_input");
  }
  if (!isFiniteNumber(speed)) {
    throw new AppError("invalid_input");
  }
  if (clientTime !== undefined && !isFiniteNumber(clientTime)) {
    throw new AppError("invalid_input");
  }

  return {
    lat,
    lng,
    accuracy,
    speed,
    clientTime: clientTime === undefined ? null : clientTime,
    serverTime: now,
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function registerRunRoutes(app: FastifyInstance, deps: AppDeps): void {
  const preHandler = [requireAuth(deps), requireConsent(deps)];

  app.post("/v1/runs/start", { preHandler }, async (request) => {
    const now = deps.now();
    const parsed = parsePointBody(request.body, now);
    const playerId = requirePlayerId(request);

    // 1. 已有进行中的一局
    if (readActiveRun(deps.db, playerId) !== undefined) {
      throw new AppError("run_active");
    }

    // 2. 校验第 1 点
    const check = checkPoint(parsed, null, 0, deps.rules);
    if (check.kind === "reject") {
      writeEvent(deps.db, now, playerId, "point_rejected", check.reason);
      return { accepted: false, rejectReason: check.reason, run: null, result: null };
    }

    // 3. 建局 + 第 1 点 + 事件
    const runId = tx(deps.db, () => {
      const inserted = deps.db
        .prepare(
          "INSERT INTO runs (player_id, status, started_at, origin_lat, origin_lng) VALUES (?, 'active', ?, ?, ?)",
        )
        .run(playerId, now, parsed.lat, parsed.lng);
      const id = Number(inserted.lastInsertRowid);
      insertPoint(deps.db, id, 1, parsed);
      writeEvent(deps.db, now, playerId, "run_start", null);
      return id;
    });

    const run = readRun(deps.db, runId);
    const points = readRunPoints(deps.db, runId);
    return {
      accepted: true,
      rejectReason: null,
      run: buildRunView(run, points, deps.rules, now),
      result: null,
    };
  });

  app.post("/v1/runs/current/points", { preHandler }, async (request) => {
    const now = deps.now();
    const parsed = parsePointBody(request.body, now);
    const playerId = requirePlayerId(request);

    const run = readActiveRun(deps.db, playerId);
    if (run === undefined) {
      throw new AppError("no_active_run");
    }

    const points = readRunPoints(deps.db, run.id);

    // 2. 超时 → 按未成圈结束结算
    if (now - run.startedAt > deps.rules.runTimeoutMinutes * 60000) {
      const result = tx(deps.db, () =>
        settleRun(deps.db, {
          runId: run.id,
          playerId,
          now,
          status: "open_ended",
          polygon: null,
          outside: toLatLngs(points),
          rules: deps.rules,
        }),
      );
      const settledRun = readRun(deps.db, run.id);
      return {
        accepted: false,
        rejectReason: "timeout",
        run: buildRunView(settledRun, points, deps.rules, now),
        result,
      };
    }

    // 3. 校验新点
    const last = points[points.length - 1] ?? null;
    const check = checkPoint(parsed, last, points.length, deps.rules);

    if (check.kind === "reject") {
      writeEvent(deps.db, now, playerId, "point_rejected", check.reason);
      return {
        accepted: false,
        rejectReason: check.reason,
        run: buildRunView(run, points, deps.rules, now),
        result: null,
      };
    }

    if (check.kind === "void") {
      tx(deps.db, () => {
        deps.db
          .prepare(
            "UPDATE runs SET status = 'void', void_reason = 'segment_speed', ended_at = ? WHERE id = ?",
          )
          .run(now, run.id);
        writeEvent(deps.db, now, playerId, "void", "segment_speed");
      });
      const voidedRun = readRun(deps.db, run.id);
      return {
        accepted: false,
        rejectReason: null,
        run: buildRunView(voidedRun, points, deps.rules, now),
        result: null,
      };
    }

    // 4. 成圈判定
    const loop = detectLoop(toLatLngs(points), parsed, deps.rules);

    if (loop.kind === "none") {
      insertPoint(deps.db, run.id, points.length + 1, parsed);
      const newPoints = readRunPoints(deps.db, run.id);
      return {
        accepted: true,
        rejectReason: null,
        run: buildRunView(run, newPoints, deps.rules, now),
        result: null,
      };
    }

    // return / cross：插入本点 + 结算，同一事务
    const result = tx(deps.db, () => {
      insertPoint(deps.db, run.id, points.length + 1, parsed);
      return settleRun(deps.db, {
        runId: run.id,
        playerId,
        now,
        status: "closed",
        polygon: loop.polygon,
        outside: loop.outside,
        rules: deps.rules,
      });
    });

    const closedRun = readRun(deps.db, run.id);
    const allPoints = readRunPoints(deps.db, run.id);
    return {
      accepted: true,
      rejectReason: null,
      run: buildRunView(closedRun, allPoints, deps.rules, now),
      result,
    };
  });

  app.get("/v1/runs/current", { preHandler }, async (request) => {
    const now = deps.now();
    const playerId = requirePlayerId(request);

    const run = readActiveRun(deps.db, playerId);
    if (run === undefined) {
      return { run: null };
    }

    const points = readRunPoints(deps.db, run.id);

    if (now - run.startedAt > deps.rules.runTimeoutMinutes * 60000) {
      tx(deps.db, () =>
        settleRun(deps.db, {
          runId: run.id,
          playerId,
          now,
          status: "open_ended",
          polygon: null,
          outside: toLatLngs(points),
          rules: deps.rules,
        }),
      );
      return { run: null };
    }

    return { run: buildRunView(run, points, deps.rules, now) };
  });

  app.post("/v1/runs/current/finish", { preHandler }, async (request) => {
    const now = deps.now();
    const playerId = requirePlayerId(request);

    const run = readActiveRun(deps.db, playerId);
    if (run === undefined) {
      throw new AppError("no_active_run");
    }

    const points = readRunPoints(deps.db, run.id);

    const result = tx(deps.db, () =>
      settleRun(deps.db, {
        runId: run.id,
        playerId,
        now,
        status: "open_ended",
        polygon: null,
        outside: toLatLngs(points),
        rules: deps.rules,
      }),
    );

    const settledRun = readRun(deps.db, run.id);
    return {
      run: buildRunView(settledRun, points, deps.rules, now),
      result,
    };
  });
}

function requirePlayerId(request: FastifyRequest): number {
  if (request.playerId === undefined) {
    throw new AppError("unauthorized");
  }
  return request.playerId;
}

function readActiveRun(db: DatabaseSync, playerId: number): RunRow | undefined {
  return db
    .prepare(
      `SELECT id, status, void_reason AS voidReason, started_at AS startedAt, ended_at AS endedAt
         FROM runs WHERE player_id = ? AND status = 'active'`,
    )
    .get(playerId) as RunRow | undefined;
}

function readRun(db: DatabaseSync, runId: number): RunRow {
  return db
    .prepare(
      `SELECT id, status, void_reason AS voidReason, started_at AS startedAt, ended_at AS endedAt
         FROM runs WHERE id = ?`,
    )
    .get(runId) as unknown as RunRow;
}

function insertPoint(db: DatabaseSync, runId: number, seq: number, p: ParsedPoint): void {
  db.prepare(
    `INSERT INTO points (run_id, seq, lat, lng, accuracy, speed, client_time, server_time, cell)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(runId, seq, p.lat, p.lng, p.accuracy, p.speed, p.clientTime, p.serverTime, pointCell(p));
}

function writeEvent(
  db: DatabaseSync,
  now: number,
  playerId: number,
  type: string,
  reason: string | null,
): void {
  db.prepare(
    "INSERT INTO events (day, player_id, type, reason) VALUES (?, ?, ?, ?)",
  ).run(dayKey(now), playerId, type, reason);
}

function toLatLngs(points: readonly StoredPoint[]): { lat: number; lng: number }[] {
  return points.map((p) => ({ lat: p.lat, lng: p.lng }));
}

function buildRunView(
  run: RunRow,
  points: readonly StoredPoint[],
  rules: RulesConfig,
  now: number,
): Record<string, unknown> {
  const elapsedSec = Math.floor((now - run.startedAt) / 1000);
  const remainingSec = Math.max(0, rules.runTimeoutMinutes * 60 - elapsedSec);
  const nearest = nearestCloseableMeters(toLatLngs(points));

  const view: Record<string, unknown> = {
    status: run.status,
    voidReason: run.voidReason,
    pointCount: points.length,
    remainingSec,
    nearestCloseableMeters: nearest === null ? null : Math.round(nearest),
  };

  if (run.status === "active") {
    view.points = points.map((p) => ({ seq: p.seq, lat: p.lat, lng: p.lng }));
  }

  return view;
}
