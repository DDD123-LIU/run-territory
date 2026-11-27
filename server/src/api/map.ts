import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance, FastifyRequest } from "fastify";

import {
  cellToLatLng,
  getHexagonEdgeLengthAvg,
  gridDisk,
  latLngToCell,
} from "h3-js";

import type { RulesConfig } from "../config.js";
import { distanceMeters } from "../rules/geo.js";
import { dayKey } from "../time.js";
import { AppError, type AppDeps } from "./app.js";
import { requireAuth } from "./auth.js";
import { requireConsent } from "./consent.js";

/** H3 分辨率 10，与 rules/cells.ts 保持一致 */
const CELL_RESOLUTION = 10;

interface MapBody {
  lat: number;
  lng: number;
}

interface CellRow {
  id: string;
  kind: "player" | "wild";
  ownerId: number | null;
  defense: number;
}

/** 附近格子：只返回 id / kind / defense，绝不把 owner 泄露给客户端 */
export function registerMapRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post(
    "/v1/map",
    { preHandler: [requireAuth(deps), requireConsent(deps)] },
    async (request) => {
      const body = readMapBody(request.body);
      const playerId = requirePlayerId(request);
      const now = deps.now();

      const cells = nearbyCells(deps.db, body, deps.rules.mapRadiusMeters);

      // 每天首次请求地图写一条 open 事件（不含坐标），用于统计 DAU
      writeDailyOpen(deps.db, now, playerId);

      return {
        cells: cells.map((cell) => ({
          id: cell.id,
          kind: cellKind(cell, playerId),
          defense: cell.defense,
        })),
      };
    },
  );
}

/** 以请求点为圆心，取 mapRadiusMeters 内、且 cells 表里有行的格子 */
function nearbyCells(
  db: DatabaseSync,
  point: MapBody,
  radiusMeters: RulesConfig["mapRadiusMeters"],
): CellRow[] {
  const center = latLngToCell(point.lat, point.lng, CELL_RESOLUTION);
  const edge = getHexagonEdgeLengthAvg(CELL_RESOLUTION, "m");
  const rings = Math.ceil(radiusMeters / (edge * Math.sqrt(3))) + 1;

  const within = gridDisk(center, rings).filter((id) => {
    const [lat, lng] = cellToLatLng(id);
    return distanceMeters(point, { lat, lng }) <= radiusMeters;
  });

  if (within.length === 0) return [];

  const placeholders = within.map(() => "?").join(", ");
  return db
    .prepare(
      `SELECT id, kind, owner_id AS ownerId, defense
         FROM cells WHERE id IN (${placeholders})`,
    )
    .all(...within) as unknown as CellRow[];
}

/** 玩家自己的格 mine，别人的格 other，野生格 wild */
function cellKind(cell: CellRow, playerId: number): "mine" | "other" | "wild" {
  if (cell.kind === "wild") return "wild";
  return cell.ownerId === playerId ? "mine" : "other";
}

/** 每个玩家每天只写一条 open 事件，单条 SQL 避免并发重复 */
function writeDailyOpen(db: DatabaseSync, now: number, playerId: number): void {
  const day = dayKey(now);
  db.prepare(
    `INSERT INTO events (day, player_id, type, reason)
     SELECT ?, ?, 'open', NULL
      WHERE NOT EXISTS (
        SELECT 1 FROM events
         WHERE day = ? AND player_id = ? AND type = 'open'
      )`,
  ).run(day, playerId, day, playerId);
}

function readMapBody(body: unknown): MapBody {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("invalid_input");
  }

  const { lat, lng } = body as Record<string, unknown>;

  if (!isFiniteNumber(lat) || lat < -90 || lat > 90) {
    throw new AppError("invalid_input");
  }
  if (!isFiniteNumber(lng) || lng < -180 || lng > 180) {
    throw new AppError("invalid_input");
  }

  return { lat, lng };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function requirePlayerId(request: FastifyRequest): number {
  if (request.playerId === undefined) {
    throw new AppError("unauthorized");
  }
  return request.playerId;
}
