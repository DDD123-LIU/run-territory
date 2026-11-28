/** 参与排名的条目：格子数、加入时间、同分再按 tieId 稳定排序 */
export interface RankInput {
  count: number;
  joinedAt: number;
  tieId: number;
}

/**
 * 按 count 降序、joinedAt 升序、tieId 升序排序，并计算竞赛排名。
 * 同分名次相同，下一名跳号（如 [30, 30, 12] → [1, 1, 3]）。
 * 不修改入参数组。
 */
export function rankEntries<T extends RankInput>(
  items: T[],
): Array<T & { rank: number }> {
  const sorted = items.slice().sort(
    (a, b) =>
      b.count - a.count || a.joinedAt - b.joinedAt || a.tieId - b.tieId,
  );

  const result: Array<T & { rank: number }> = [];
  for (let i = 0; i < sorted.length; i++) {
    const rank =
      i === 0 || sorted[i].count !== sorted[i - 1].count
        ? i + 1
        : result[i - 1].rank;
    result.push({ ...sorted[i], rank });
  }

  return result;
}
