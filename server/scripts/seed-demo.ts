// 开发用演示数据：在指定中心点附近随机写入一些格子，方便在模拟器里看到地图效果。
// 只在开发时运行，NODE_ENV=production 时直接退出。
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  cellToLatLng,
  getHexagonEdgeLengthAvg,
  gridDisk,
  latLngToCell,
} from "h3-js";

import { openDb } from "../src/db/schema.js";
import { distanceMeters } from "../src/rules/geo.js";

const serverDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const envFile = path.join(serverDir, ".env");

if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

if (process.env.NODE_ENV === "production") {
  console.error("seed:demo 仅用于开发环境，禁止在 production 运行");
  process.exit(1);
}

const [latArg, lngArg] = process.argv.slice(2);
const lat = Number(latArg);
const lng = Number(lngArg);

if (
  !Number.isFinite(lat) ||
  lat < -90 ||
  lat > 90 ||
  !Number.isFinite(lng) ||
  lng < -180 ||
  lng > 180
) {
  console.error("用法：npm run seed:demo -- <纬度> <经度>");
  process.exit(1);
}

const db = openDb(process.env.DB_PATH?.trim() || "./data/app.db");

const me = db
  .prepare("SELECT id FROM players WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 1")
  .get() as { id: number } | undefined;

if (me === undefined) {
  console.error("没有可用玩家，请先在客户端登录一次再运行 seed:demo");
  process.exit(1);
}

// 别人的格子：使用一个独立的演示玩家
const existingOther = db
  .prepare("SELECT id FROM players WHERE openid = 'demo-other' AND deleted_at IS NULL")
  .get() as { id: number } | undefined;

const otherId = existingOther?.id ?? Number(
  db
    .prepare("INSERT INTO players (openid, created_at) VALUES ('demo-other', ?)")
    .run(Date.now()).lastInsertRowid,
);

const RESOLUTION = 10;
const RADIUS = 600;
const center = latLngToCell(lat, lng, RESOLUTION);
const edge = getHexagonEdgeLengthAvg(RESOLUTION, "m");
const rings = Math.ceil(RADIUS / (edge * Math.sqrt(3))) + 1;

const candidates = gridDisk(center, rings)
  .filter((id) => {
    const [clat, clng] = cellToLatLng(id);
    return distanceMeters({ lat, lng }, { lat: clat, lng: clng }) <= RADIUS;
  })
  .sort(() => Math.random() - 0.5);

const existing = new Set(
  (db.prepare("SELECT id FROM cells").all() as { id: string }[]).map((r) => r.id),
);

const insert = db.prepare(
  `INSERT INTO cells (id, kind, owner_id, defense, wild_initial_defense)
   VALUES (?, ?, ?, ?, ?)`,
);

const plan = [
  { count: 6, kind: "player" as const, owner: me.id },
  { count: 6, kind: "player" as const, owner: otherId },
  { count: 4, kind: "wild" as const, owner: null },
];

let written = 0;
for (const group of plan) {
  for (let i = 0; i < group.count; i++) {
    const cell = candidates.find((c) => !existing.has(c));
    if (cell === undefined) break;
    existing.add(cell);
    const defense = Math.floor(Math.random() * 3) + 1;
    insert.run(
      cell,
      group.kind,
      group.owner,
      defense,
      group.kind === "wild" ? defense : null,
    );
    written += 1;
  }
}

console.log(`已写入 ${written} 个演示格子`);
