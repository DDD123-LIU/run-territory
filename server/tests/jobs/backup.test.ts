import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { openDb } from "../../src/db/schema.js";
import { runBackup } from "../../src/jobs/backup.js";

const DAY_MS = 86400000;

function makeTmpDir(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

describe("runBackup", () => {
  it("生成一个可打开的 app-*.db，能查到原表行数", () => {
    const backupDir = makeTmpDir("backup-");
    const dbDir = makeTmpDir("db-");
    const db = openDb(path.join(dbDir, "app.db"));

    const playerId = Number(
      db
        .prepare("INSERT INTO players (openid, created_at) VALUES ('openid-1', 0)")
        .run().lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO cells (id, kind, owner_id, defense) VALUES ('cell-1', 'player', ?, 1)",
    ).run(playerId);

    const now = Date.UTC(2026, 10, 28, 4, 0, 0);
    const result = runBackup(db, backupDir, now);

    const files = readdirSync(backupDir).filter((name) =>
      /^app-.*\.db$/.test(name),
    );
    expect(files).toHaveLength(1);
    expect(result.file).toBe(path.join(backupDir, files[0]!));
    expect(result.skipped).toBe(false);

    const backupDb = new DatabaseSync(result.file);
    const players = backupDb
      .prepare("SELECT COUNT(*) AS count FROM players")
      .get() as { count: number };
    const cells = backupDb
      .prepare("SELECT COUNT(*) AS count FROM cells")
      .get() as { count: number };
    expect(players.count).toBe(1);
    expect(cells.count).toBe(1);
    backupDb.close();

    db.close();
    rmSync(backupDir, { recursive: true, force: true });
    rmSync(dbDir, { recursive: true, force: true });
  });

  it("删除 8 天前的 app-old.db、保留 6 天前的 app-new.db，其他名字文件不动", () => {
    const backupDir = makeTmpDir("backup-");
    const dbDir = makeTmpDir("db-");
    const db = openDb(path.join(dbDir, "app.db"));

    const now = Date.UTC(2026, 10, 28, 4, 0, 0);

    const oldFile = path.join(backupDir, "app-old.db");
    const newFile = path.join(backupDir, "app-new.db");
    const otherFile = path.join(backupDir, "keep.txt");

    writeFileSync(oldFile, "old");
    writeFileSync(newFile, "new");
    writeFileSync(otherFile, "keep");

    utimesSync(oldFile, new Date(now - 8 * DAY_MS), new Date(now - 8 * DAY_MS));
    utimesSync(newFile, new Date(now - 6 * DAY_MS), new Date(now - 6 * DAY_MS));

    runBackup(db, backupDir, now);

    expect(existsSync(oldFile)).toBe(false);
    expect(existsSync(newFile)).toBe(true);
    expect(existsSync(otherFile)).toBe(true);

    db.close();
    rmSync(backupDir, { recursive: true, force: true });
    rmSync(dbDir, { recursive: true, force: true });
  });

  it("同一 now 连续执行两次不抛错，目录里只有 1 个本次备份文件", () => {
    const backupDir = makeTmpDir("backup-");
    const dbDir = makeTmpDir("db-");
    const db = openDb(path.join(dbDir, "app.db"));

    const now = Date.UTC(2026, 10, 28, 4, 0, 0);

    const first = runBackup(db, backupDir, now);
    expect(first.skipped).toBe(false);

    const second = runBackup(db, backupDir, now);
    expect(second.skipped).toBe(true);
    expect(second.file).toBe(first.file);

    const files = readdirSync(backupDir).filter((name) =>
      /^app-.*\.db$/.test(name),
    );
    expect(files).toHaveLength(1);

    db.close();
    rmSync(backupDir, { recursive: true, force: true });
    rmSync(dbDir, { recursive: true, force: true });
  });
});
