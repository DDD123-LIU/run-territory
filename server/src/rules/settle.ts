import type { RulesConfig } from "../config.js";

export interface CellState {
  kind: "player" | "wild";
  ownerId: number | null;
  defense: number;
  lastOutdoorAt: number | null;
  resourceSince: number | null;
  wildInitialDefense: number | null;
  wildRecoveredAt: number | null;
}

export type Outcome = "captured" | "reinforced" | "weakened" | "skipped_today";

/** 按 1.6 结算每一格，不修改传入的 current 与 effectedToday */
export function settleCells(input: {
  playerId: number;
  now: number;
  cells: string[];
  current: Map<string, CellState>;
  effectedToday: Set<string>;
  rules: RulesConfig;
}): {
  next: Map<string, CellState | null>;
  outcomes: { id: string; outcome: Outcome }[];
  counts: { captured: number; reinforced: number; weakened: number };
  visited: string[];
  effectedToday: Set<string>;
} {
  const next = new Map<string, CellState | null>();
  const outcomes: { id: string; outcome: Outcome }[] = [];
  const counts = { captured: 0, reinforced: 0, weakened: 0 };
  const visited: string[] = [];
  const effectedToday = new Set(input.effectedToday);

  for (const id of input.cells) {
    visited.push(id);

    if (input.effectedToday.has(id)) {
      outcomes.push({ id, outcome: "skipped_today" });
      continue;
    }

    const existing = input.current.get(id);

    if (!existing) {
      // 无主 → captured
      next.set(id, {
        kind: "player",
        ownerId: input.playerId,
        defense: 1,
        lastOutdoorAt: input.now,
        resourceSince: input.now,
        wildInitialDefense: null,
        wildRecoveredAt: null,
      });
      outcomes.push({ id, outcome: "captured" });
      counts.captured++;
      effectedToday.add(id);
      continue;
    }

    if (existing.kind === "player" && existing.ownerId === input.playerId) {
      // 自己的 → reinforced（已满也重置 lastOutdoorAt）
      next.set(id, {
        ...existing,
        defense: Math.min(existing.defense + 1, input.rules.maxDefense),
        lastOutdoorAt: input.now,
      });
      outcomes.push({ id, outcome: "reinforced" });
      counts.reinforced++;
      effectedToday.add(id);
      continue;
    }

    // 别人的或野生 → weakened
    const defense = existing.defense - 1;
    if (defense <= 0) {
      next.set(id, null);
    } else if (existing.kind === "wild") {
      next.set(id, { ...existing, defense, wildRecoveredAt: input.now });
    } else {
      next.set(id, { ...existing, defense });
    }
    outcomes.push({ id, outcome: "weakened" });
    counts.weakened++;
    effectedToday.add(id);
  }

  return { next, outcomes, counts, visited, effectedToday };
}
