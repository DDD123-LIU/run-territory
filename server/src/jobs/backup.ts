import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

const DAY_MS = 86400000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 备份结果 */
export interface BackupResult {
  /** 本次备份文件的绝对路径 */
  file: string;
  /** 目标文件已存在时跳过生成，仍执行清理 */
  skipped: boolean;
}

/**
 * 生成一致备份并清理 7 天前的旧备份。幂等：同一时刻重复执行不会重复生成。
 */
export function runBackup(
  db: DatabaseSync,
  backupDir: string,
  now: number,
): BackupResult {
  const dir = path.resolve(backupDir);
  mkdirSync(dir, { recursive: true });

  const target = path.join(dir, `app-${formatBeijing(now)}.db`);

  // 同名文件已存在则跳过生成，避免 VACUUM INTO 因目标已存在而报错
  const skipped = existsSync(target);
  if (!skipped) {
    const escaped = target.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}'`);
  }

  // 删除修改时间早于 7 天前的 app-*.db
  const cutoff = now - 7 * DAY_MS;
  for (const name of readdirSync(dir)) {
    if (!/^app-.*\.db$/.test(name)) continue;
    const file = path.join(dir, name);
    if (statSync(file).mtimeMs < cutoff) {
      rmSync(file);
    }
  }

  return { file: target, skipped };
}

/** 北京时间格式：YYYYMMDD-HHmm */
function formatBeijing(ms: number): string {
  const beijing = new Date(ms + BEIJING_OFFSET_MS);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return (
    `${beijing.getUTCFullYear()}` +
    `${pad(beijing.getUTCMonth() + 1)}` +
    `${pad(beijing.getUTCDate())}` +
    `-${pad(beijing.getUTCHours())}${pad(beijing.getUTCMinutes())}`
  );
}
