import { randomInt } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { RulesConfig } from "../config.js";
import { aiWeekCount } from "../race/ai-progress.js";
import {
  aiDisplayName,
  generateDefaultName,
  roomTitle,
} from "../race/names.js";
import { rankEntries } from "../race/rank.js";
import { weekKey } from "../time.js";
import { AppError } from "../api/app.js";

const DAY_MS = 86400000;

/** 邀请码字符集：A–Z、a–z、0–9 */
const INVITE_CHARSET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** 有显示名直接返回；没有则生成默认名并插入后返回 */
export function ensureDisplayName(
  db: DatabaseSync,
  playerId: number,
  now: number,
): string {
  const row = db
    .prepare("SELECT name FROM display_names WHERE player_id = ?")
    .get(playerId) as { name: string } | undefined;

  if (row !== undefined) {
    return row.name;
  }

  const name = generateDefaultName();
  db.prepare(
    "INSERT INTO display_names (player_id, name, updated_at) VALUES (?, ?, ?)",
  ).run(playerId, name, now);

  return name;
}

/** 某玩家某周去过的不同格子数 */
export function weekCount(
  db: DatabaseSync,
  playerId: number,
  week: string,
): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count FROM week_visits WHERE player_id = ? AND week = ?",
    )
    .get(playerId, week) as { count: number };

  return row.count;
}

interface RoomRow {
  id: number;
  ownerId: number;
  inviteCode: string;
  createdAt: number;
}

/** 生成 16 位字母数字邀请码 */
function generateInviteCode(): string {
  let code = "";
  for (let i = 0; i < 16; i++) {
    code += INVITE_CHARSET[randomInt(INVITE_CHARSET.length)];
  }
  return code;
}

/** 判断是否为邀请码唯一约束冲突 */
function isInviteUniqueError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes("UNIQUE constraint failed: rooms.invite_code")
  );
}

/**
 * 邀请码唯一冲突时最多重试 5 次；其他错误原样抛出。
 * 5 次仍冲突则抛「邀请码生成失败」（走统一 500），避免吞掉其他数据库错误而无限循环。
 */
function withUniqueInviteRetry<T>(fn: () => T): T {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      return fn();
    } catch (error) {
      if (!isInviteUniqueError(error)) {
        throw error;
      }
    }
  }
  throw new Error("邀请码生成失败");
}

function readRoom(db: DatabaseSync, roomId: number): RoomRow | undefined {
  return db
    .prepare(
      `SELECT id, owner_id AS ownerId, invite_code AS inviteCode, created_at AS createdAt
         FROM rooms WHERE id = ?`,
    )
    .get(roomId) as RoomRow | undefined;
}

function readRoomByCode(db: DatabaseSync, code: string): RoomRow | undefined {
  return db
    .prepare(
      `SELECT id, owner_id AS ownerId, invite_code AS inviteCode, created_at AS createdAt
         FROM rooms WHERE invite_code = ?`,
    )
    .get(code) as RoomRow | undefined;
}

function readDisplayName(db: DatabaseSync, playerId: number): string {
  const row = db
    .prepare("SELECT name FROM display_names WHERE player_id = ?")
    .get(playerId) as { name: string } | undefined;
  return row?.name ?? "";
}

/** 上周名次快照；仅当请求者本人在快照里时返回，否则 null */
function readLastWeek(
  db: DatabaseSync,
  roomId: number,
  viewerId: number,
  now: number,
): {
  week: string;
  entries: Array<{
    name: string;
    isAi: boolean;
    count: number;
    rank: number;
    isMe: boolean;
  }>;
} | null {
  const week = weekKey(now - 7 * DAY_MS);
  const rows = db
    .prepare(
      `SELECT player_id AS playerId, name, is_ai AS isAi, count, rank
         FROM room_week_ranks WHERE room_id = ? AND week = ? ORDER BY seat ASC`,
    )
    .all(roomId, week) as Array<{
    playerId: number | null;
    name: string;
    isAi: number;
    count: number;
    rank: number;
  }>;

  if (!rows.some((row) => row.playerId === viewerId)) {
    return null;
  }

  return {
    week,
    entries: rows.map((row) => ({
      name: row.name,
      isAi: row.isAi === 1,
      count: row.count,
      rank: row.rank,
      isMe: row.playerId === viewerId,
    })),
  };
}

/** 房间内真人 + AI 合计人数 */
function countRoomOccupancy(db: DatabaseSync, roomId: number): number {
  const members = db
    .prepare("SELECT COUNT(*) AS count FROM room_members WHERE room_id = ?")
    .get(roomId) as { count: number };
  const ais = db
    .prepare("SELECT COUNT(*) AS count FROM room_ais WHERE room_id = ?")
    .get(roomId) as { count: number };
  return members.count + ais.count;
}

/** 房主名下房间按 created_at、id 升序的序号（从 1 开始） */
function roomOrdinal(db: DatabaseSync, room: RoomRow): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM rooms
        WHERE owner_id = ? AND (created_at < ? OR (created_at = ? AND id < ?))`,
    )
    .get(room.ownerId, room.createdAt, room.createdAt, room.id) as {
    count: number;
  };
  return row.count + 1;
}

/** 同房间同难度 AI 按 added_at、id 升序的序号（从 1 开始） */
function aiOrdinal(
  db: DatabaseSync,
  roomId: number,
  level: string,
  addedAt: number,
  id: number,
): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM room_ais
        WHERE room_id = ? AND level = ? AND (added_at < ? OR (added_at = ? AND id < ?))`,
    )
    .get(roomId, level, addedAt, addedAt, id) as { count: number };
  return row.count + 1;
}

function aiTargetForLevel(
  level: "easy" | "normal" | "hard",
  rules: RulesConfig,
): number {
  if (level === "easy") return rules.aiTargetEasy;
  if (level === "hard") return rules.aiTargetHard;
  return rules.aiTargetNormal;
}

/** 房间榜条目：真人 + AI 统一排序 */
function buildRoomEntries(
  db: DatabaseSync,
  rules: RulesConfig,
  room: RoomRow,
  viewerId: number,
  now: number,
): Array<{
  key: string | null;
  name: string;
  isAi: boolean;
  aiLevel: "easy" | "normal" | "hard" | null;
  count: number;
  rank: number;
  isMe: boolean;
  isOwner: boolean;
}> {
  const week = weekKey(now);

  const members = db
    .prepare(
      "SELECT id, player_id AS playerId, joined_at AS joinedAt FROM room_members WHERE room_id = ?",
    )
    .all(room.id) as Array<{ id: number; playerId: number; joinedAt: number }>;

  const ais = db
    .prepare(
      "SELECT id, level, seed, added_at AS addedAt FROM room_ais WHERE room_id = ?",
    )
    .all(room.id) as Array<{
    id: number;
    level: "easy" | "normal" | "hard";
    seed: number;
    addedAt: number;
  }>;

  const inputs = [
    ...members.map((m) => ({
      count: weekCount(db, m.playerId, week),
      joinedAt: m.joinedAt,
      tieId: m.id,
      key: `m${m.id}`,
      name: readDisplayName(db, m.playerId),
      isAi: false,
      aiLevel: null as "easy" | "normal" | "hard" | null,
      isMe: m.playerId === viewerId,
      isOwner: m.playerId === room.ownerId,
    })),
    ...ais.map((ai) => ({
      count: aiWeekCount(
        aiTargetForLevel(ai.level, rules),
        ai.seed,
        ai.addedAt,
        now,
      ),
      joinedAt: ai.addedAt,
      tieId: 1_000_000_000 + ai.id,
      key: `a${ai.id}`,
      name: aiDisplayName(ai.level, aiOrdinal(db, room.id, ai.level, ai.addedAt, ai.id)),
      isAi: true,
      aiLevel: ai.level as "easy" | "normal" | "hard",
      isMe: false,
      isOwner: false,
    })),
  ];

  const ranked = rankEntries(inputs);
  return ranked.map((r) => ({
    key: viewerId === room.ownerId ? r.key : null,
    name: r.name,
    isAi: r.isAi,
    aiLevel: r.aiLevel,
    count: r.count,
    rank: r.rank,
    isMe: r.isMe,
    isOwner: r.isOwner,
  }));
}

/** 建房：生成邀请码、插 rooms 与本人 room_members，返回 roomId */
export function createRoom(
  db: DatabaseSync,
  rules: RulesConfig,
  playerId: number,
  now: number,
): number {
  const roomCount = db
    .prepare("SELECT COUNT(*) AS count FROM room_members WHERE player_id = ?")
    .get(playerId) as { count: number };
  if (roomCount.count >= rules.maxRoomsPerPlayer) {
    throw new AppError("room_limit");
  }

  const roomId = withUniqueInviteRetry(() => {
    const code = generateInviteCode();
    const inserted = db
      .prepare(
        "INSERT INTO rooms (owner_id, invite_code, created_at) VALUES (?, ?, ?)",
      )
      .run(playerId, code, now);
    return Number(inserted.lastInsertRowid);
  });

  db.prepare(
    "INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)",
  ).run(roomId, playerId, now);
  ensureDisplayName(db, playerId, now);

  return roomId;
}

/** 用邀请码加入；已是成员返回同一 roomId（幂等） */
export function joinRoom(
  db: DatabaseSync,
  rules: RulesConfig,
  playerId: number,
  code: string,
  now: number,
): number {
  if (typeof code !== "string" || !/^[A-Za-z0-9]{16}$/.test(code)) {
    throw new AppError("invalid_input");
  }

  const room = readRoomByCode(db, code);
  if (room === undefined) {
    throw new AppError("invite_invalid");
  }

  const existing = db
    .prepare("SELECT id FROM room_members WHERE room_id = ? AND player_id = ?")
    .get(room.id, playerId) as { id: number } | undefined;
  if (existing !== undefined) {
    return room.id;
  }

  const roomCount = db
    .prepare("SELECT COUNT(*) AS count FROM room_members WHERE player_id = ?")
    .get(playerId) as { count: number };
  if (roomCount.count >= rules.maxRoomsPerPlayer) {
    throw new AppError("room_limit");
  }

  if (countRoomOccupancy(db, room.id) >= rules.maxRoomMembers) {
    throw new AppError("room_full");
  }

  db.prepare(
    "INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)",
  ).run(room.id, playerId, now);
  ensureDisplayName(db, playerId, now);

  return room.id;
}

/** 解散房间：删除房间周榜、AI、成员、房间四张表中的行 */
function dissolveRoom(db: DatabaseSync, roomId: number): void {
  db.prepare("DELETE FROM room_week_ranks WHERE room_id = ?").run(roomId);
  db.prepare("DELETE FROM room_ais WHERE room_id = ?").run(roomId);
  db.prepare("DELETE FROM room_members WHERE room_id = ?").run(roomId);
  db.prepare("DELETE FROM rooms WHERE id = ?").run(roomId);
}

/** 退出房间；房主退出时转移给最早加入的其他真人，没有则解散 */
export function leaveRoom(
  db: DatabaseSync,
  roomId: number,
  playerId: number,
): void {
  const member = db
    .prepare("SELECT id FROM room_members WHERE room_id = ? AND player_id = ?")
    .get(roomId, playerId) as { id: number } | undefined;
  if (member === undefined) {
    throw new AppError("not_member");
  }

  db.prepare("DELETE FROM room_members WHERE id = ?").run(member.id);

  const room = readRoom(db, roomId);
  if (room === undefined || room.ownerId !== playerId) {
    return;
  }

  const next = db
    .prepare(
      `SELECT player_id AS playerId FROM room_members
        WHERE room_id = ? AND player_id != ?
        ORDER BY joined_at ASC, id ASC LIMIT 1`,
    )
    .get(roomId, playerId) as { playerId: number } | undefined;

  if (next !== undefined) {
    db.prepare("UPDATE rooms SET owner_id = ? WHERE id = ?").run(
      next.playerId,
      roomId,
    );
  } else {
    dissolveRoom(db, roomId);
  }
}

/** 房主移除成员或 AI；key 格式 m<id> / a<id>，不得移除房主本人 */
export function removeEntry(
  db: DatabaseSync,
  roomId: number,
  ownerId: number,
  key: string,
): void {
  const memberMatch = typeof key === "string" ? key.match(/^m(\d+)$/) : null;
  const aiMatch = typeof key === "string" ? key.match(/^a(\d+)$/) : null;

  if (memberMatch === null && aiMatch === null) {
    throw new AppError("invalid_input");
  }

  if (memberMatch !== null) {
    const memberId = Number(memberMatch[1]);
    const row = db
      .prepare(
        "SELECT player_id AS playerId FROM room_members WHERE id = ? AND room_id = ?",
      )
      .get(memberId, roomId) as { playerId: number } | undefined;
    if (row === undefined || row.playerId === ownerId) {
      throw new AppError("invalid_input");
    }
    db.prepare("DELETE FROM room_members WHERE id = ?").run(memberId);
    return;
  }

  const aiId = Number(aiMatch![1]);
  const row = db
    .prepare("SELECT id FROM room_ais WHERE id = ? AND room_id = ?")
    .get(aiId, roomId) as { id: number } | undefined;
  if (row === undefined) {
    throw new AppError("invalid_input");
  }
  db.prepare("DELETE FROM room_ais WHERE id = ?").run(aiId);
}

/** 换新邀请码并返回 */
export function resetInvite(db: DatabaseSync, roomId: number): string {
  return withUniqueInviteRetry(() => {
    const code = generateInviteCode();
    db.prepare("UPDATE rooms SET invite_code = ? WHERE id = ?").run(code, roomId);
    return code;
  });
}

/** 房主添加 AI；level 非法、AI 达上限、房间已满时抛对应错误 */
export function addAi(
  db: DatabaseSync,
  rules: RulesConfig,
  roomId: number,
  level: string,
  now: number,
): void {
  if (level !== "easy" && level !== "normal" && level !== "hard") {
    throw new AppError("invalid_input");
  }

  const aiCount = db
    .prepare("SELECT COUNT(*) AS count FROM room_ais WHERE room_id = ?")
    .get(roomId) as { count: number };
  if (aiCount.count >= rules.maxAisPerRoom) {
    throw new AppError("ai_limit");
  }

  if (countRoomOccupancy(db, roomId) >= rules.maxRoomMembers) {
    throw new AppError("room_full");
  }

  const seed = randomInt(0, 2 ** 31);
  db.prepare(
    "INSERT INTO room_ais (room_id, level, seed, added_at) VALUES (?, ?, ?, ?)",
  ).run(roomId, level, seed, now);
}

/** 退出本人所在的所有房间（注销时复用） */
export function leaveAllRooms(db: DatabaseSync, playerId: number): void {
  const rows = db
    .prepare("SELECT room_id AS roomId FROM room_members WHERE player_id = ?")
    .all(playerId) as Array<{ roomId: number }>;

  for (const row of rows) {
    leaveRoom(db, row.roomId, playerId);
  }
}

/** 房间详情；viewer 必须已是成员 */
export function roomDetail(
  db: DatabaseSync,
  rules: RulesConfig,
  roomId: number,
  viewerId: number,
  now: number,
): {
  id: number;
  title: string;
  isOwner: boolean;
  inviteCode: string;
  week: string;
  maxMembers: number;
  maxAis: number;
  entries: Array<{
    key: string | null;
    name: string;
    isAi: boolean;
    aiLevel: "easy" | "normal" | "hard" | null;
    count: number;
    rank: number;
    isMe: boolean;
    isOwner: boolean;
  }>;
  lastWeek: {
    week: string;
    entries: Array<{
      name: string;
      isAi: boolean;
      count: number;
      rank: number;
      isMe: boolean;
    }>;
  } | null;
} {
  const room = readRoom(db, roomId);
  if (room === undefined) {
    throw new AppError("not_member");
  }

  const ownerName = readDisplayName(db, room.ownerId);
  const ordinal = roomOrdinal(db, room);
  const lastWeek = readLastWeek(db, room.id, viewerId, now);

  return {
    id: room.id,
    title: roomTitle(ownerName, ordinal),
    isOwner: viewerId === room.ownerId,
    inviteCode: room.inviteCode,
    week: weekKey(now),
    maxMembers: rules.maxRoomMembers,
    maxAis: rules.maxAisPerRoom,
    entries: buildRoomEntries(db, rules, room, viewerId, now),
    lastWeek,
  };
}

/** 本人加入的房间列表（按 joined_at 升序） */
export function listRooms(
  db: DatabaseSync,
  rules: RulesConfig,
  playerId: number,
  now: number,
): {
  weekCount: number;
  maxRooms: number;
  rooms: Array<{
    id: number;
    title: string;
    memberCount: number;
    myRank: number;
    isOwner: boolean;
  }>;
} {
  const week = weekKey(now);
  const memberships = db
    .prepare(
      "SELECT room_id AS roomId FROM room_members WHERE player_id = ? ORDER BY joined_at ASC, id ASC",
    )
    .all(playerId) as Array<{ roomId: number }>;

  const rooms = memberships.map(({ roomId }) => {
    const room = readRoom(db, roomId)!;
    const ownerName = readDisplayName(db, room.ownerId);
    const ordinal = roomOrdinal(db, room);
    const entries = buildRoomEntries(db, rules, room, playerId, now);
    const myEntry = entries.find((entry) => entry.isMe);

    return {
      id: room.id,
      title: roomTitle(ownerName, ordinal),
      memberCount: countRoomOccupancy(db, roomId),
      myRank: myEntry?.rank ?? 0,
      isOwner: room.ownerId === playerId,
    };
  });

  return {
    weekCount: weekCount(db, playerId, week),
    maxRooms: rules.maxRoomsPerPlayer,
    rooms,
  };
}

/** 权限帮助：非成员抛 not_member */
export function requireMember(
  db: DatabaseSync,
  roomId: number,
  playerId: number,
): void {
  const row = db
    .prepare("SELECT id FROM room_members WHERE room_id = ? AND player_id = ?")
    .get(roomId, playerId);
  if (row === undefined) {
    throw new AppError("not_member");
  }
}

/** 权限帮助：非成员抛 not_member，成员非房主抛 not_owner */
export function requireOwner(
  db: DatabaseSync,
  roomId: number,
  playerId: number,
): void {
  requireMember(db, roomId, playerId);

  const room = readRoom(db, roomId);
  if (room === undefined || room.ownerId !== playerId) {
    throw new AppError("not_owner");
  }
}
