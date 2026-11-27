import { createHash, randomBytes } from "node:crypto";

import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance, FastifyRequest } from "fastify";

import { CONSENT_VERSION } from "../consent-version.js";
import { tx } from "../db/schema.js";
import { redact } from "../log.js";
import { AppError, type AppDeps } from "./app.js";

/** 令牌有效期：30 天 */
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

declare module "fastify" {
  interface FastifyRequest {
    /** requireAuth 通过后挂上的玩家 id */
    playerId?: number;
  }
}

/** 令牌只存 SHA-256 十六进制，原令牌不落库 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function registerAuthRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post("/v1/auth/login", async (request) => {
    const code = readLoginCode(request.body);

    let openid: string;
    try {
      const identity = await deps.douyin.code2session(code, {
        appid: deps.env.douyinAppid,
        secret: deps.env.douyinSecret,
      });
      openid = identity.openid;
    } catch (error) {
      // 只记录脱敏后的错误摘要；不记录 URL、凭据与任何会话密钥
      request.log.warn(
        redact({ message: error instanceof Error ? error.message : "unknown" }),
        "抖音登录失败",
      );
      throw new AppError("unauthorized");
    }

    const now = deps.now();

    const playerId = tx(deps.db, () => {
      const existing = deps.db
        .prepare("SELECT id FROM players WHERE openid = ? AND deleted_at IS NULL")
        .get(openid) as { id: number } | undefined;

      if (existing !== undefined) {
        return existing.id;
      }

      const inserted = deps.db
        .prepare("INSERT INTO players (openid, created_at) VALUES (?, ?)")
        .run(openid, now);
      return Number(inserted.lastInsertRowid);
    });

    const token = randomBytes(32).toString("base64url");
    deps.db
      .prepare(
        "INSERT INTO sessions (token_hash, player_id, expires_at) VALUES (?, ?, ?)",
      )
      .run(hashToken(token), playerId, now + SESSION_TTL_MS);

    const consent = deps.db
      .prepare("SELECT 1 AS ok FROM consents WHERE player_id = ? AND version = ?")
      .get(playerId, CONSENT_VERSION) as { ok: number } | undefined;

    // 响应里不含 openid
    return {
      token,
      consentVersion: CONSENT_VERSION,
      consented: consent !== undefined,
    };
  });
}

function readLoginCode(body: unknown): string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("invalid_input");
  }

  const code = (body as { code?: unknown }).code;

  if (typeof code !== "string" || code.trim() === "") {
    throw new AppError("invalid_input");
  }

  return code;
}

/**
 * 鉴权 preHandler：校验 Authorization: Bearer <token>，
 * 通过后把 playerId 挂到 request 上。
 */
export function requireAuth(deps: Pick<AppDeps, "db" | "now">) {
  return async function requireAuthHandler(
    request: FastifyRequest,
  ): Promise<void> {
    const header = request.headers.authorization;
    const token =
      typeof header === "string" && header.startsWith("Bearer ")
        ? header.slice("Bearer ".length).trim()
        : "";

    if (token === "") {
      throw new AppError("unauthorized");
    }

    const row = lookupSession(deps.db, deps.now(), token);

    if (row === undefined) {
      throw new AppError("unauthorized");
    }

    if (row.deletedAt !== null) {
      throw new AppError("account_deleted");
    }

    request.playerId = row.playerId;
  };
}

function lookupSession(
  db: DatabaseSync,
  now: number,
  token: string,
): { playerId: number; deletedAt: number | null } | undefined {
  return db
    .prepare(
      `SELECT s.player_id AS playerId, p.deleted_at AS deletedAt
         FROM sessions s
         JOIN players p ON p.id = s.player_id
        WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(hashToken(token), now) as
    | { playerId: number; deletedAt: number | null }
    | undefined;
}
