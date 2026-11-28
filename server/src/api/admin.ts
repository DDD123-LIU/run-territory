import { timingSafeEqual } from "node:crypto";

import type { FastifyInstance, FastifyRequest } from "fastify";

import { computeDayStats, type DayStats } from "../jobs/daily-stats.js";
import { dayKey } from "../time.js";
import { AppError, type AppDeps } from "./app.js";

const DAY_MS = 86400000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
/** 允许的查询跨度上限（含首尾两天） */
const MAX_RANGE_DAYS = 92;

export function registerAdminRoutes(
  app: FastifyInstance,
  deps: AppDeps,
): void {
  app.get("/v1/admin/stats", async (request) => {
    const token = readAdminToken(request);
    if (!tokensEqual(token, deps.env.adminToken)) {
      throw new AppError("unauthorized");
    }

    const { from, to } = readRange(request);

    const days: DayStats[] = [];
    for (let ms = from; ms <= to; ms += DAY_MS) {
      const day = dayKey(ms);
      const archived = deps.db
        .prepare("SELECT json FROM daily_stats WHERE day = ?")
        .get(day) as { json: string } | undefined;
      const stats =
        archived === undefined
          ? computeDayStats(deps.db, day)
          : (JSON.parse(archived.json) as DayStats);
      days.push(withRaceDefault(stats));
    }

    return { days };
  });
}

function readAdminToken(request: FastifyRequest): string {
  const value = request.headers["x-admin-token"];
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length > 0) return value[0]!;
  return "";
}

/** 长度不同直接判不等，避免 timingSafeEqual 抛错 */
function tokensEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

function readRange(request: FastifyRequest): { from: number; to: number } {
  const query = request.query as Record<string, unknown>;
  const from = parseDay(query.from);
  const to = parseDay(query.to);

  if (from === null || to === null) {
    throw new AppError("invalid_input");
  }
  if (from > to) {
    throw new AppError("invalid_input");
  }

  const diffDays = Math.round((to - from) / DAY_MS);
  if (diffDays + 1 > MAX_RANGE_DAYS) {
    throw new AppError("invalid_input");
  }

  return { from, to };
}

/**
 * 解析 "YYYY-MM-DD"，返回该日期北京时间 0 点对应的 UTC 毫秒；
 * 格式或日期非法时返回 null。
 */
function parseDay(value: unknown): number | null {
  if (typeof value !== "string") return null;

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);

  const utc = Date.UTC(year, month - 1, date);
  const check = new Date(utc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== date
  ) {
    return null;
  }

  return utc - BEIJING_OFFSET_MS;
}

/** 旧存档缺少 race 时补默认零值 */
function withRaceDefault(stats: DayStats): DayStats {
  if (stats.race === undefined) {
    return {
      ...stats,
      race: { rooms: 0, roomPlayers: 0, activeRoomPlayers: 0 },
    };
  }
  return stats;
}
