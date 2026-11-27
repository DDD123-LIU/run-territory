import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** 全部建表语句；全部使用 IF NOT EXISTS，重复执行不报错 */
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  openid TEXT UNIQUE,                 -- 注销后置 NULL
  created_at INTEGER NOT NULL,
  deleted_at INTEGER                  -- 非空即已注销
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,        -- 令牌的 SHA-256 十六进制，原令牌不存
  player_id INTEGER NOT NULL REFERENCES players(id),
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS consents (
  player_id INTEGER NOT NULL REFERENCES players(id),
  version TEXT NOT NULL,
  agreed_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, version)
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL REFERENCES players(id),
  status TEXT NOT NULL CHECK (status IN ('active','closed','open_ended','void')),
  void_reason TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  origin_lat REAL,                    -- 位置敏感，随坐标保留期清空
  origin_lng REAL,
  result_json TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS runs_one_active ON runs(player_id) WHERE status = 'active';
CREATE TABLE IF NOT EXISTS points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id),
  seq INTEGER NOT NULL CHECK (seq >= 1),
  lat REAL NOT NULL,                  -- 位置敏感
  lng REAL NOT NULL,
  accuracy REAL NOT NULL,
  speed REAL NOT NULL,
  client_time INTEGER,
  server_time INTEGER NOT NULL,
  cell TEXT NOT NULL,
  UNIQUE (run_id, seq)
);
CREATE INDEX IF NOT EXISTS points_server_time ON points(server_time);
CREATE TABLE IF NOT EXISTS cells (
  id TEXT PRIMARY KEY,                -- H3 分辨率 10 编号；无主格不存行
  kind TEXT NOT NULL CHECK (kind IN ('player','wild')),
  owner_id INTEGER REFERENCES players(id),
  defense INTEGER NOT NULL CHECK (defense BETWEEN 1 AND 3),
  last_outdoor_at INTEGER,
  resource_since INTEGER,
  wild_initial_defense INTEGER,
  wild_recovered_at INTEGER,
  CHECK ((kind = 'player' AND owner_id IS NOT NULL) OR (kind = 'wild' AND owner_id IS NULL))
);
CREATE INDEX IF NOT EXISTS cells_owner ON cells(owner_id);
CREATE TABLE IF NOT EXISTS cell_daily_effects (
  player_id INTEGER NOT NULL,
  cell_id TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (player_id, cell_id, day)
);
CREATE TABLE IF NOT EXISTS week_visits (
  player_id INTEGER NOT NULL,
  week TEXT NOT NULL,
  cell_id TEXT NOT NULL,
  PRIMARY KEY (player_id, week, cell_id)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  player_id INTEGER,
  type TEXT NOT NULL,
  reason TEXT                          -- 不含坐标
);
CREATE INDEX IF NOT EXISTS events_day ON events(day);
CREATE TABLE IF NOT EXISTS daily_stats (
  day TEXT PRIMARY KEY,
  json TEXT NOT NULL
);
`;

/**
 * 打开数据库并建好全部表。
 * 路径所在目录不存在时创建；":memory:" 用于测试。
 */
export function openDb(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA_SQL);

  return db;
}

/**
 * 事务包装：BEGIN → fn → COMMIT；fn 抛错时 ROLLBACK 并重新抛出。
 * 后续所有多步写入都用它。
 */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
