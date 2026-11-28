import type { DatabaseSync } from "node:sqlite";

import type { RulesConfig } from "../config.js";
import { ensureDisplayName, weekCount } from "../db/rooms.js";
import { tx } from "../db/schema.js";
import { aiWeekCount } from "../race/ai-progress.js";
import { aiDisplayName } from "../race/names.js";
import { rankEntries } from "../race/rank.js";
import { weekKey } from "../time.js";

const DAY_MS = 86400000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 快照任务本轮新写入的房间数与成绩人数 */
export interface WeeklySnapshotResult {
  rooms: number;
  players: number;
}

interface MemberRow {
  id: number;
  playerId: number;
  joinedAt: number;
}

interface AiRow {
  id: number;
  level: "easy" | "normal" | "hard";
  seed: number;
  addedAt: number;
}

/**
 * 幂等生成上周名次快照与每周成绩。
 * 时间由参数传入；所有多步写库都在同一个事务里。
 */
export function runWeeklySnapshot(
  db: DatabaseSync,
  rules: RulesConfig,
  now: number,
): WeeklySnapshotResult {
  return tx(db, () => {
    const lastWeek = weekKey(now - 7 * DAY_MS);
    const weekEnd = weekStartUtc(now);

    let rooms = 0;
    let players = 0;

    // 1. 房间快照：已有该周快照的房间跳过
    const roomRows = db.prepare("SELECT id FROM rooms").all() as Array<{
      id: number;
    }>;
    const readExisting = db.prepare(
      "SELECT seat FROM room_week_ranks WHERE room_id = ? AND week = ? LIMIT 1",
    );
    const readMembers = db.prepare(
      "SELECT id, player_id AS playerId, joined_at AS joinedAt FROM room_members WHERE room_id = ? AND joined_at < ?",
    );
    const readAis = db.prepare(
      "SELECT id, level, seed, added_at AS addedAt FROM room_ais WHERE room_id = ? AND added_at < ?",
    );
    const insertRank = db.prepare(
      "INSERT INTO room_week_ranks (room_id, week, seat, player_id, name, is_ai, count, rank) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );

    for (const room of roomRows) {
      if (readExisting.get(room.id, lastWeek) !== undefined) {
        continue;
      }

      const members = readMembers.all(room.id, weekEnd) as unknown as MemberRow[];
      const ais = readAis.all(room.id, weekEnd) as unknown as AiRow[];

      // 没有符合条件的真人或 AI → 不写，下次再看
      if (members.length === 0 && ais.length === 0) {
        continue;
      }

      const inputs = [
        ...members.map((m) => ({
          count: weekCount(db, m.playerId, lastWeek),
          joinedAt: m.joinedAt,
          tieId: m.id,
          playerId: m.playerId,
          isAi: false,
          name: ensureDisplayName(db, m.playerId, now),
        })),
        ...ais.map((ai) => ({
          count: aiWeekCount(
            aiTargetForLevel(ai.level, rules),
            ai.seed,
            ai.addedAt,
            weekEnd - 1,
          ),
          joinedAt: ai.addedAt,
          tieId: ai.id,
          playerId: null,
          isAi: true,
          name: aiDisplayName(
            ai.level,
            aiOrdinal(db, room.id, ai.level, ai.addedAt, ai.id),
          ),
        })),
      ];

      const ranked = rankEntries(inputs);
      ranked.forEach((entry, index) => {
        insertRank.run(
          room.id,
          lastWeek,
          index,
          entry.playerId,
          entry.name,
          entry.isAi ? 1 : 0,
          entry.count,
          entry.rank,
        );
      });
      rooms++;
    }

    // 2. 每周成绩：仅保留数字，幂等写入
    const playerRows = db
      .prepare(
        "SELECT player_id AS playerId, COUNT(*) AS count FROM week_visits WHERE week = ? GROUP BY player_id",
      )
      .all(lastWeek) as Array<{ playerId: number; count: number }>;
    const insertResult = db.prepare(
      "INSERT OR IGNORE INTO week_results (player_id, week, count) VALUES (?, ?, ?)",
    );
    for (const row of playerRows) {
      const result = insertResult.run(row.playerId, lastWeek, row.count);
      if (Number(result.changes) > 0) {
        players++;
      }
    }

    return { rooms, players };
  });
}

/** 本周一 0:00（北京时间）对应的 UTC 毫秒，即上周结束时刻 */
function weekStartUtc(now: number): number {
  const beijing = new Date(now + BEIJING_OFFSET_MS);
  const daysFromMonday = (beijing.getUTCDay() + 6) % 7;
  return (
    Date.UTC(
      beijing.getUTCFullYear(),
      beijing.getUTCMonth(),
      beijing.getUTCDate(),
    ) -
    daysFromMonday * DAY_MS -
    BEIJING_OFFSET_MS
  );
}

/** 难度对应的 AI 周目标 */
function aiTargetForLevel(
  level: "easy" | "normal" | "hard",
  rules: RulesConfig,
): number {
  if (level === "easy") return rules.aiTargetEasy;
  if (level === "hard") return rules.aiTargetHard;
  return rules.aiTargetNormal;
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
