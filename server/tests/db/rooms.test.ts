import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { loadRules } from "../../src/config.js";
import { createRoom } from "../../src/db/rooms.js";
import { openDb } from "../../src/db/schema.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);

describe("邀请码重试", () => {
  it("对不存在的玩家建房立即抛错而不是挂住", () => {
    const db = openDb(":memory:");
    const rules = loadRules(RULES_FIXTURE);

    expect(() =>
      createRoom(db, rules, 999999, Date.UTC(2026, 10, 28, 4, 0, 0)),
    ).toThrow();

    db.close();
  });
});
