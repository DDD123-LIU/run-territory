import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import cron from "node-cron";

import { buildApp } from "./api/app.js";
import { loadEnv, loadRules } from "./config.js";
import { openDb } from "./db/schema.js";
import * as douyin from "./douyin.js";
import { runBackup } from "./jobs/backup.js";
import { runDailyStats } from "./jobs/daily-stats.js";
import { runDecay } from "./jobs/decay.js";
import { runRetention } from "./jobs/retention.js";
import { settleTimedOutRuns } from "./jobs/run-timeout.js";
import { runWeeklySnapshot } from "./jobs/weekly-snapshot.js";

// server/.env 存在时先加载（Node 内置，不引入依赖）；已存在的环境变量优先
const serverDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const envFile = path.join(serverDir, ".env");

if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const rules = loadRules();
const env = loadEnv();
const db = openDb(env.dbPath);
const app = buildApp({ db, rules, env, douyin, now: Date.now });

const cronOptions = { timezone: "Asia/Shanghai" };

// 每分钟结算一次超时未成圈的一局
cron.schedule(
  "* * * * *",
  () => {
    try {
      const settled = settleTimedOutRuns(db, rules, Date.now());
      if (settled > 0) {
        app.log.info({ settled }, "已结算超时的一局");
      }
    } catch (error) {
      app.log.error(
        { message: error instanceof Error ? error.message : "unknown" },
        "结算超时一局失败",
      );
    }
  },
  cronOptions,
);

// 每小时第 5 分钟清理过期数据
cron.schedule(
  "5 * * * *",
  () => {
    try {
      const result = runRetention(db, rules, Date.now());
      app.log.info(result, "数据保留清理完成");
    } catch (error) {
      app.log.error(
        { message: error instanceof Error ? error.message : "unknown" },
        "数据保留清理失败",
      );
    }
  },
  cronOptions,
);

// 每 5 分钟幂等生成上周名次快照与每周成绩
cron.schedule(
  "*/5 * * * *",
  () => {
    try {
      const result = runWeeklySnapshot(db, rules, Date.now());
      if (result.rooms > 0 || result.players > 0) {
        app.log.info(result, "周赛快照与成绩已生成");
      }
    } catch (error) {
      app.log.error(
        {
          name: error instanceof Error ? error.name : "unknown",
          message: error instanceof Error ? error.message : "unknown",
        },
        "周赛快照生成失败",
      );
    }
  },
  cronOptions,
);

// 每天 00:10 自然降防，然后计算前一天运营统计
cron.schedule(
  "10 0 * * *",
  () => {
    try {
      const decayed = runDecay(db, rules, Date.now());
      const stats = runDailyStats(db, Date.now());
      app.log.info({ decayed, stats }, "每日降防与统计完成");
    } catch (error) {
      app.log.error(
        { message: error instanceof Error ? error.message : "unknown" },
        "每日降防与统计失败",
      );
    }
  },
  cronOptions,
);

// 每天 03:00 备份数据库
cron.schedule(
  "0 3 * * *",
  () => {
    try {
      const file = runBackup(db, env.backupDir, Date.now());
      app.log.info({ file }, "数据库备份完成");
    } catch (error) {
      app.log.error(
        { message: error instanceof Error ? error.message : "unknown" },
        "数据库备份失败",
      );
    }
  },
  cronOptions,
);

await app.listen({ port: env.port, host: "0.0.0.0" });
