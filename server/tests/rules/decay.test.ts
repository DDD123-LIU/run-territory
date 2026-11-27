import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { loadRules } from "../../src/config.js";
import { decayCell } from "../../src/rules/decay.js";
import type { CellState } from "../../src/rules/settle.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);
const rules = loadRules(RULES_FIXTURE);

const DAY_MS = 86400000;

function playerCell(defense: number, lastOutdoorAt: number): CellState {
  return {
    kind: "player",
    ownerId: 1,
    defense,
    lastOutdoorAt,
    resourceSince: 0,
    wildInitialDefense: null,
    wildRecoveredAt: null,
  };
}

describe("decayCell 自然降防", () => {
  it("差 1 毫秒满 decayDays 天 → unchanged", () => {
    const cell = playerCell(3, 0);
    const now = rules.decayDays * DAY_MS - 1;
    expect(decayCell(cell, now, rules)).toBe("unchanged");
  });

  it("正好满 → 防御 -1，lastOutdoorAt 增加 decayDays 天", () => {
    const cell = playerCell(3, 0);
    const now = rules.decayDays * DAY_MS;
    const result = decayCell(cell, now, rules);

    expect(result).not.toBe("unchanged");
    expect(result).not.toBeNull();
    if (result === "unchanged" || result === null) return;
    expect(result.defense).toBe(2);
    expect(result.lastOutdoorAt).toBe(rules.decayDays * DAY_MS);
  });

  it("满 2 个周期、防御 2 → null（变无主）", () => {
    const cell = playerCell(2, 0);
    const now = 2 * rules.decayDays * DAY_MS;
    expect(decayCell(cell, now, rules)).toBeNull();
  });

  it("野生格 → unchanged", () => {
    const cell: CellState = {
      kind: "wild",
      ownerId: null,
      defense: 3,
      lastOutdoorAt: null,
      resourceSince: null,
      wildInitialDefense: 3,
      wildRecoveredAt: null,
    };
    expect(decayCell(cell, rules.decayDays * DAY_MS, rules)).toBe("unchanged");
  });
});
