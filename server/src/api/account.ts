import type { FastifyInstance, FastifyRequest } from "fastify";

import { leaveAllRooms } from "../db/rooms.js";
import { tx } from "../db/schema.js";
import { AppError, type AppDeps } from "./app.js";
import { requireAuth } from "./auth.js";

export function registerAccountRoutes(
  app: FastifyInstance,
  deps: AppDeps,
): void {
  app.post(
    "/v1/account/delete",
    { preHandler: requireAuth(deps) },
    async (request) => {
      readConfirm(request.body);
      const playerId = requirePlayerId(request);
      const now = deps.now();

      tx(deps.db, () => deletePlayerData(deps.db, playerId, now));

      return { ok: true };
    },
  );
}

/**
 * 注销并删除玩家数据。所有多步写库都在同一个事务内。
 * 周赛卡已接入：退出所有房间（含房主转移或解散），并删除显示名、周结果、
 * 房间周榜中该玩家的行（他人的快照行保留）。
 * 注意：在家收获卡仍需把「删除背包与加固记录」等清理逻辑接进这个函数。
 */
function deletePlayerData(
  db: AppDeps["db"],
  playerId: number,
  now: number,
): void {
  // 1. 进行中的一局改为 void，不结算
  db.prepare(
    "UPDATE runs SET status = 'void', void_reason = 'account_deleted', ended_at = ? WHERE player_id = ? AND status = 'active'",
  ).run(now, playerId);

  // 2. 删除该玩家所有局的点，并清空所有局的坐标与结算结果
  db.prepare(
    "DELETE FROM points WHERE run_id IN (SELECT id FROM runs WHERE player_id = ?)",
  ).run(playerId);
  db.prepare(
    "UPDATE runs SET origin_lat = NULL, origin_lng = NULL, result_json = NULL WHERE player_id = ?",
  ).run(playerId);

  // 3. 删除周表与每日生效记录
  db.prepare("DELETE FROM week_visits WHERE player_id = ?").run(playerId);
  db.prepare("DELETE FROM cell_daily_effects WHERE player_id = ?").run(playerId);

  // 4. 删除名下格子（全部变无主，未收获资源随之清零）
  db.prepare("DELETE FROM cells WHERE kind = 'player' AND owner_id = ?").run(
    playerId,
  );

  // 4.5 退出所有房间（含房主转移或解散），并删除该玩家的显示名、周结果、
  // 房间周榜行（他人的快照行保留）
  leaveAllRooms(db, playerId);
  db.prepare("DELETE FROM display_names WHERE player_id = ?").run(playerId);
  db.prepare("DELETE FROM week_results WHERE player_id = ?").run(playerId);
  db.prepare("DELETE FROM room_week_ranks WHERE player_id = ?").run(playerId);

  // 5. 删除所有会话，令牌立即失效
  db.prepare("DELETE FROM sessions WHERE player_id = ?").run(playerId);

  // 6. 玩家标记注销，openid 置空（consents 保留作合规留证）
  db.prepare("UPDATE players SET openid = NULL, deleted_at = ? WHERE id = ?").run(
    now,
    playerId,
  );
}

function readConfirm(body: unknown): void {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("invalid_input");
  }
  if ((body as Record<string, unknown>).confirm !== true) {
    throw new AppError("invalid_input");
  }
}

function requirePlayerId(request: FastifyRequest): number {
  if (request.playerId === undefined) {
    throw new AppError("unauthorized");
  }
  return request.playerId;
}
