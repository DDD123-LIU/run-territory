import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 规则配置：20 个阈值，全部必须是大于 0 的数字 */
export interface RulesConfig {
  maxAccuracyMeters: number;
  maxInstantSpeedMps: number;
  minSegmentMeters: number;
  maxSegmentMeters: number;
  maxSegmentSpeedKmh: number;
  closeLoopMeters: number;
  minPoints: number;
  maxPoints: number;
  runTimeoutMinutes: number;
  maxCellsPerRun: number;
  decayDays: number;
  maxDefense: number;
  mapRadiusMeters: number;
  pointRetentionDays: number;
  maxRoomsPerPlayer: number;
  maxRoomMembers: number;
  maxAisPerRoom: number;
  aiTargetEasy: number;
  aiTargetNormal: number;
  aiTargetHard: number;
}

/** 必须存在且合法的规则键（`_说明` 之类的注释键不在此列） */
export const RULES_NUMBER_KEYS: readonly (keyof RulesConfig)[] = [
  "maxAccuracyMeters",
  "maxInstantSpeedMps",
  "minSegmentMeters",
  "maxSegmentMeters",
  "maxSegmentSpeedKmh",
  "closeLoopMeters",
  "minPoints",
  "maxPoints",
  "runTimeoutMinutes",
  "maxCellsPerRun",
  "decayDays",
  "maxDefense",
  "mapRadiusMeters",
  "pointRetentionDays",
  "maxRoomsPerPlayer",
  "maxRoomMembers",
  "maxAisPerRoom",
  "aiTargetEasy",
  "aiTargetNormal",
  "aiTargetHard",
];

/** 环境变量配置 */
export interface EnvConfig {
  port: number;
  dbPath: string;
  backupDir: string;
  douyinAppid: string;
  douyinSecret: string;
  adminToken: string;
}

/**
 * 默认规则配置路径：相对 server/ 目录。
 * 本文件在 src/ 或 dist/ 下，向上一级即 server/。
 */
export const DEFAULT_RULES_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../config/rules.local.json",
);

export const MISSING_RULES_MESSAGE =
  "缺少规则配置：请复制 config/rules.example.json 为 rules.local.json 并填写";

/**
 * 读取并校验规则配置。
 * 未传路径时依次取环境变量 RULES_PATH、默认的 server/config/rules.local.json。
 */
export function loadRules(rulesPath?: string): RulesConfig {
  const file = rulesPath ?? process.env.RULES_PATH ?? DEFAULT_RULES_PATH;

  if (!existsSync(file)) {
    throw new Error(MISSING_RULES_MESSAGE);
  }

  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));

  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`规则配置格式有误：${file} 应为 JSON 对象`);
  }

  const values = raw as Record<string, unknown>;

  for (const key of RULES_NUMBER_KEYS) {
    if (!(key in values)) {
      throw new Error(`规则配置缺少键：${key}`);
    }

    const value = values[key];

    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      throw new Error(`规则配置项 ${key} 必须是大于 0 的数字`);
    }
  }

  return values as unknown as RulesConfig;
}

/**
 * 读取环境变量配置。
 * PORT 默认 3000，DB_PATH 默认 ./data/app.db；抖音凭据与管理令牌为空时抛错。
 */
export function loadEnv(): EnvConfig {
  const portRaw = process.env.PORT;
  const port =
    portRaw === undefined || portRaw.trim() === "" ? 3000 : Number(portRaw);

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`环境变量 PORT 无效：${portRaw}`);
  }

  const dbPath = process.env.DB_PATH?.trim() || "./data/app.db";
  const backupDir = process.env.BACKUP_DIR?.trim() || "./data/backups";

  const required = (name: string): string => {
    const value = process.env[name]?.trim();
    if (value === undefined || value === "") {
      throw new Error(`缺少环境变量：${name}`);
    }
    return value;
  };

  return {
    port,
    dbPath,
    backupDir,
    douyinAppid: required("DOUYIN_APPID"),
    douyinSecret: required("DOUYIN_SECRET"),
    adminToken: required("ADMIN_TOKEN"),
  };
}
