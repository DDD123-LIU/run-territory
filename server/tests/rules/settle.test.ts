import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { loadRules } from "../../src/config.js";
import { settleCells, type CellState } from "../../src/rules/settle.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);
const rules = loadRules(RULES_FIXTURE);

function playerCell(
  ownerId: number,
  defense: number,
  lastOutdoorAt = 0,
  resourceSince = 0,
): CellState {
  return {
    kind: "player",
    ownerId,
    defense,
    lastOutdoorAt,
    resourceSince,
    wildInitialDefense: null,
    wildRecoveredAt: null,
  };
}

function wildCell(defense: number, wildRecoveredAt: number | null = null): CellState {
  return {
    kind: "wild",
    ownerId: null,
    defense,
    lastOutdoorAt: null,
    resourceSince: null,
    wildInitialDefense: defense,
    wildRecoveredAt,
  };
}

describe("settleCells 每格结算", () => {
  it("无主 → captured，防御 1，lastOutdoorAt 与 resourceSince = now", () => {
    const now = 1000;
    const result = settleCells({
      playerId: 1,
      now,
      cells: ["c1"],
      current: new Map(),
      effectedToday: new Set(),
      rules,
    });

    expect(result.next.get("c1")).toEqual({
      kind: "player",
      ownerId: 1,
      defense: 1,
      lastOutdoorAt: now,
      resourceSince: now,
      wildInitialDefense: null,
      wildRecoveredAt: null,
    });
    expect(result.outcomes).toEqual([{ id: "c1", outcome: "captured" }]);
    expect(result.counts).toEqual({ captured: 1, reinforced: 0, weakened: 0 });
  });

  it("自己的防御 2 → 3；已是 maxDefense 仍为 maxDefense，outcome reinforced，lastOutdoorAt 更新", () => {
    const now = 2000;
    const current = new Map<string, CellState>([
      ["c1", playerCell(1, 2, 100)],
      ["c2", playerCell(1, rules.maxDefense, 100)],
    ]);

    const result = settleCells({
      playerId: 1,
      now,
      cells: ["c1", "c2"],
      current,
      effectedToday: new Set(),
      rules,
    });

    expect(result.next.get("c1")!.defense).toBe(3);
    expect(result.next.get("c2")!.defense).toBe(rules.maxDefense);
    expect(result.next.get("c2")!.lastOutdoorAt).toBe(now);
    expect(result.counts.reinforced).toBe(2);
  });

  it("别人的防御 1 → next 里为 null（无主），outcome weakened，且不归当前玩家", () => {
    const result = settleCells({
      playerId: 1,
      now: 3000,
      cells: ["c1"],
      current: new Map([["c1", playerCell(2, 1)]]),
      effectedToday: new Set(),
      rules,
    });

    expect(result.next.get("c1")).toBeNull();
    expect(result.outcomes).toEqual([{ id: "c1", outcome: "weakened" }]);
    expect(result.counts.weakened).toBe(1);
  });

  it("别人的防御 3 → 2，主人不变", () => {
    const result = settleCells({
      playerId: 1,
      now: 4000,
      cells: ["c1"],
      current: new Map([["c1", playerCell(2, 3)]]),
      effectedToday: new Set(),
      rules,
    });

    const next = result.next.get("c1") as CellState;
    expect(next.defense).toBe(2);
    expect(next.ownerId).toBe(2);
  });

  it("野生防御 2 → 1，wildRecoveredAt = now；防御 1 → null", () => {
    const now = 5000;
    const result = settleCells({
      playerId: 1,
      now,
      cells: ["w1", "w2"],
      current: new Map([
        ["w1", wildCell(2)],
        ["w2", wildCell(1)],
      ]),
      effectedToday: new Set(),
      rules,
    });

    const w1 = result.next.get("w1") as CellState;
    expect(w1.defense).toBe(1);
    expect(w1.wildRecoveredAt).toBe(now);
    expect(result.next.get("w2")).toBeNull();
    expect(result.counts.weakened).toBe(2);
  });

  it("今天已生效的格 → skipped_today，不在 next 里，不计数，但在 visited 里", () => {
    const result = settleCells({
      playerId: 1,
      now: 6000,
      cells: ["c1"],
      current: new Map([["c1", playerCell(2, 3)]]),
      effectedToday: new Set(["c1"]),
      rules,
    });

    expect(result.outcomes).toEqual([{ id: "c1", outcome: "skipped_today" }]);
    expect(result.next.has("c1")).toBe(false);
    expect(result.counts).toEqual({ captured: 0, reinforced: 0, weakened: 0 });
    expect(result.visited).toEqual(["c1"]);
  });

  it("新的 effectedToday 含本次处理的格，不含 skipped；传入的集合未被修改", () => {
    const inputEffected = new Set(["skipped"]);
    const result = settleCells({
      playerId: 1,
      now: 7000,
      cells: ["captured_cell", "skipped"],
      current: new Map([["skipped", playerCell(2, 3)]]),
      effectedToday: inputEffected,
      rules,
    });

    expect(result.effectedToday.has("captured_cell")).toBe(true);
    expect(result.effectedToday.has("skipped")).toBe(true);
    // 传入集合未被修改
    expect(inputEffected.has("captured_cell")).toBe(false);
    expect(inputEffected.size).toBe(1);
  });

  it("混合场景（无主 1、自己 1、别人 1）→ counts = 1/1/1", () => {
    const result = settleCells({
      playerId: 1,
      now: 8000,
      cells: ["none", "own", "other"],
      current: new Map([
        ["own", playerCell(1, 1)],
        ["other", playerCell(2, 1)],
      ]),
      effectedToday: new Set(),
      rules,
    });

    expect(result.counts).toEqual({ captured: 1, reinforced: 1, weakened: 1 });
  });
});
