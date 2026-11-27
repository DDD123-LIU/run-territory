import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildApp } from "./api/app.js";
import { loadEnv, loadRules } from "./config.js";
import { openDb } from "./db/schema.js";
import * as douyin from "./douyin.js";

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
const app = buildApp({ db, rules, env, douyin });

await app.listen({ port: env.port, host: "0.0.0.0" });
