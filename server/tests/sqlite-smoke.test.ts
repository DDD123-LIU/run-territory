import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

describe("node:sqlite", () => {
  it("在 BEGIN…COMMIT 中插入 1 行后可查询到 1 行", () => {
    const db = new DatabaseSync(":memory:");

    db.exec("CREATE TABLE smoke (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");

    db.exec("BEGIN");
    db.prepare("INSERT INTO smoke (name) VALUES (?)").run("a");
    db.exec("COMMIT");

    const rows = db.prepare("SELECT id, name FROM smoke").all();

    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("a");

    db.close();
  });
});
