import type { FastifyInstance, FastifyRequest } from "fastify";

import { CONSENT_VERSION } from "../consent-version.js";
import { AppError, type AppDeps } from "./app.js";
import { requireAuth } from "./auth.js";

/**
 * 同意检查 preHandler：当前玩家没有同意当前版本协议时返回 consent_required。
 * 以后所有涉及定位的接口都挂它，需排在 requireAuth 之后。
 */
export function requireConsent(deps: Pick<AppDeps, "db">) {
  return async function requireConsentHandler(
    request: FastifyRequest,
  ): Promise<void> {
    const playerId = request.playerId;

    if (playerId === undefined) {
      throw new AppError("unauthorized");
    }

    const row = deps.db
      .prepare("SELECT 1 AS ok FROM consents WHERE player_id = ? AND version = ?")
      .get(playerId, CONSENT_VERSION) as { ok: number } | undefined;

    if (row === undefined) {
      throw new AppError("consent_required");
    }
  };
}

export function registerConsentRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post("/v1/consent", { preHandler: requireAuth(deps) }, async (request) => {
    readConsentVersion(request.body);

    const playerId = request.playerId;

    if (playerId === undefined) {
      throw new AppError("unauthorized");
    }

    // 重复同意不报错，且保留第一次同意时间（合规留证）
    deps.db
      .prepare(
        "INSERT OR IGNORE INTO consents (player_id, version, agreed_at) VALUES (?, ?, ?)",
      )
      .run(playerId, CONSENT_VERSION, deps.now());

    return { ok: true };
  });
}

function readConsentVersion(body: unknown): void {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("invalid_input");
  }

  if ((body as { version?: unknown }).version !== CONSENT_VERSION) {
    throw new AppError("invalid_input");
  }
}
