import type { FastifyInstance } from "fastify";

import { ensureDisplayName } from "../db/rooms.js";
import { redact } from "../log.js";
import { validateDisplayName } from "../race/names.js";
import { AppError, type AppDeps } from "./app.js";
import { requireAuth } from "./auth.js";

export function registerMeRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get(
    "/v1/me/name",
    { preHandler: requireAuth(deps) },
    async (request) => {
      const playerId = requirePlayerId(request);
      return { name: ensureDisplayName(deps.db, playerId, deps.now()) };
    },
  );

  app.post(
    "/v1/me/name",
    { preHandler: requireAuth(deps) },
    async (request) => {
      const playerId = requirePlayerId(request);
      const raw = readName(request.body);
      const name = validateDisplayName(raw);

      if (name === null) {
        throw new AppError("invalid_input");
      }

      let verdict: "pass" | "reject";
      try {
        verdict = await deps.douyin.checkText(name, {
          appid: deps.env.douyinAppid,
          secret: deps.env.douyinSecret,
        });
      } catch (error) {
        // 检测失败只记一条 warn：错误名 + 说明，不记名字原文
        request.log.warn(
          redact({ name: error instanceof Error ? error.name : "unknown" }),
          "文本检测不可用",
        );
        throw new AppError("name_check_unavailable");
      }

      if (verdict === "reject") {
        throw new AppError("name_rejected");
      }

      deps.db
        .prepare(
          `INSERT INTO display_names (player_id, name, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(player_id) DO UPDATE SET
             name = excluded.name,
             updated_at = excluded.updated_at`,
        )
        .run(playerId, name, deps.now());

      return { name };
    },
  );
}

function readName(body: unknown): unknown {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }
  return (body as { name?: unknown }).name;
}

function requirePlayerId(request: {
  playerId?: number;
}): number {
  if (request.playerId === undefined) {
    throw new AppError("unauthorized");
  }
  return request.playerId;
}
