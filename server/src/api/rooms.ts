import type { FastifyInstance, FastifyRequest } from "fastify";

import {
  addAi,
  createRoom,
  joinRoom,
  leaveRoom,
  listRooms,
  removeEntry,
  requireMember,
  requireOwner,
  resetInvite,
  roomDetail,
} from "../db/rooms.js";
import { tx } from "../db/schema.js";
import { AppError, type AppDeps } from "./app.js";
import { requireAuth } from "./auth.js";

export function registerRoomRoutes(app: FastifyInstance, deps: AppDeps): void {
  const preHandler = requireAuth(deps);

  app.get("/v1/rooms", { preHandler }, async (request) => {
    const playerId = requirePlayerId(request);
    return listRooms(deps.db, deps.rules, playerId, deps.now());
  });

  app.get("/v1/rooms/:id", { preHandler }, async (request) => {
    const playerId = requirePlayerId(request);
    const roomId = readIdParam(request);
    requireMember(deps.db, roomId, playerId);
    return roomDetail(deps.db, deps.rules, roomId, playerId, deps.now());
  });

  app.post("/v1/rooms", { preHandler }, async (request) => {
    const playerId = requirePlayerId(request);
    const now = deps.now();
    const roomId = tx(deps.db, () =>
      createRoom(deps.db, deps.rules, playerId, now),
    );
    return { room: roomDetail(deps.db, deps.rules, roomId, playerId, now) };
  });

  app.post("/v1/rooms/join", { preHandler }, async (request) => {
    const playerId = requirePlayerId(request);
    const code = readCode(request.body);
    const now = deps.now();
    const roomId = tx(deps.db, () =>
      joinRoom(deps.db, deps.rules, playerId, code, now),
    );
    return { roomId };
  });

  app.post("/v1/rooms/:id/leave", { preHandler }, async (request) => {
    const playerId = requirePlayerId(request);
    const roomId = readIdParam(request);
    tx(deps.db, () => leaveRoom(deps.db, roomId, playerId));
    return { ok: true };
  });

  app.post("/v1/rooms/:id/remove", { preHandler }, async (request) => {
    const playerId = requirePlayerId(request);
    const roomId = readIdParam(request);
    const key = readKey(request.body);
    requireOwner(deps.db, roomId, playerId);
    tx(deps.db, () => removeEntry(deps.db, roomId, playerId, key));
    return { ok: true };
  });

  app.post("/v1/rooms/:id/reset-invite", { preHandler }, async (request) => {
    const playerId = requirePlayerId(request);
    const roomId = readIdParam(request);
    requireOwner(deps.db, roomId, playerId);
    const inviteCode = tx(deps.db, () => resetInvite(deps.db, roomId));
    return { inviteCode };
  });

  app.post("/v1/rooms/:id/ais", { preHandler }, async (request) => {
    const playerId = requirePlayerId(request);
    const roomId = readIdParam(request);
    const level = readLevel(request.body);
    const now = deps.now();
    requireOwner(deps.db, roomId, playerId);
    tx(deps.db, () => addAi(deps.db, deps.rules, roomId, level, now));
    return { room: roomDetail(deps.db, deps.rules, roomId, playerId, now) };
  });
}

function requirePlayerId(request: FastifyRequest): number {
  if (request.playerId === undefined) {
    throw new AppError("unauthorized");
  }
  return request.playerId;
}

function readIdParam(request: FastifyRequest): number {
  const raw = (request.params as { id: string }).id;
  if (!/^\d+$/.test(raw)) {
    throw new AppError("invalid_input");
  }
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError("invalid_input");
  }
  return id;
}

function readCode(body: unknown): string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("invalid_input");
  }
  const code = (body as { code?: unknown }).code;
  if (typeof code !== "string") {
    throw new AppError("invalid_input");
  }
  return code;
}

function readKey(body: unknown): string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("invalid_input");
  }
  const key = (body as { key?: unknown }).key;
  if (typeof key !== "string") {
    throw new AppError("invalid_input");
  }
  return key;
}

function readLevel(body: unknown): string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("invalid_input");
  }
  const level = (body as { level?: unknown }).level;
  if (typeof level !== "string") {
    throw new AppError("invalid_input");
  }
  return level;
}
