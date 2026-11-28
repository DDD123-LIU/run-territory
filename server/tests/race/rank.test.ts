import { describe, expect, it } from "vitest";

import { rankEntries } from "../../src/race/rank.js";

describe("rankEntries", () => {
  it("[30, 30, 12] → [1, 1, 3]；[0, 0] → [1, 1]；空数组 → 空数组", () => {
    expect(
      rankEntries([
        { count: 30, joinedAt: 0, tieId: 1 },
        { count: 30, joinedAt: 0, tieId: 2 },
        { count: 12, joinedAt: 0, tieId: 3 },
      ]).map((item) => item.rank),
    ).toEqual([1, 1, 3]);

    expect(
      rankEntries([
        { count: 0, joinedAt: 0, tieId: 1 },
        { count: 0, joinedAt: 0, tieId: 2 },
      ]).map((item) => item.rank),
    ).toEqual([1, 1]);

    expect(rankEntries([])).toEqual([]);
  });

  it("同分时 joinedAt 早的排前；joinedAt 也相同按 tieId", () => {
    const ranked = rankEntries([
      { count: 10, joinedAt: 300, tieId: 1 },
      { count: 10, joinedAt: 100, tieId: 9 },
      { count: 10, joinedAt: 100, tieId: 2 },
      { count: 20, joinedAt: 999, tieId: 1 },
    ]);

    expect(ranked.map((item) => item.count)).toEqual([20, 10, 10, 10]);
    expect(ranked.map((item) => item.joinedAt)).toEqual([999, 100, 100, 300]);
    expect(ranked.map((item) => item.tieId)).toEqual([1, 2, 9, 1]);
  });

  it("不修改入参数组", () => {
    const input = [
      { count: 30, joinedAt: 0, tieId: 1 },
      { count: 12, joinedAt: 0, tieId: 2 },
    ];
    const copy = input.map((item) => ({ ...item }));

    const result = rankEntries(input);

    expect(result).not.toBe(input);
    expect(input).toEqual(copy);
  });
});
