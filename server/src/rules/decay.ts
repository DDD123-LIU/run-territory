import type { RulesConfig } from "../config.js";
import type { CellState } from "./settle.js";

const DAY_MS = 86400000;

/** 自然降防，只对 player 格；按 1.7 实现 */
export function decayCell(
  cell: CellState,
  now: number,
  rules: RulesConfig,
): CellState | null | "unchanged" {
  if (cell.kind !== "player" || cell.lastOutdoorAt === null) return "unchanged";

  const k = Math.floor((now - cell.lastOutdoorAt) / (rules.decayDays * DAY_MS));
  if (k < 1) return "unchanged";

  const defense = cell.defense - k;
  if (defense <= 0) return null;

  return {
    ...cell,
    defense,
    lastOutdoorAt: cell.lastOutdoorAt + k * rules.decayDays * DAY_MS,
  };
}
