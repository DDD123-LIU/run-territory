import type { RulesConfig } from "../config.js";
import {
  distanceMeters,
  makeProjection,
  segmentIntersection,
  type XY,
} from "./geo.js";
import type { LatLng } from "./types.js";

export type LoopResult =
  | { kind: "none" }
  | { kind: "return"; fromSeq: number; polygon: LatLng[]; outside: LatLng[] }
  | {
      kind: "cross";
      segmentSeq: number;
      crossPoint: LatLng;
      polygon: LatLng[];
      outside: LatLng[];
    };

/** 成圈判定；points = P1…Pn，next = 新点 N（已通过 1.2 校验） */
export function detectLoop(
  points: LatLng[],
  next: LatLng,
  rules: RulesConfig,
): LoopResult {
  const n = points.length;

  // 方式 1：回到旧点，在 P1…P(n-1) 中取编号最小的 Pi
  for (let i = 1; i <= n - 1; i++) {
    if (distanceMeters(points[i - 1], next) <= rules.closeLoopMeters) {
      return {
        kind: "return",
        fromSeq: i,
        polygon: [...points.slice(i - 1), next],
        outside: points.slice(0, i - 1),
      };
    }
  }

  // 方式 2：线段交叉，j ≤ n-2（排除与新线段相邻的段），取离 Pn 最近的交点
  if (n >= 3) {
    const proj = makeProjection(points[0]);
    const pnXY = proj.toXY(points[n - 1]);
    const nextXY = proj.toXY(next);

    let best: { segmentSeq: number; xy: XY; t: number } | null = null;
    for (let j = 1; j <= n - 2; j++) {
      const hit = segmentIntersection(
        pnXY,
        nextXY,
        proj.toXY(points[j - 1]),
        proj.toXY(points[j]),
      );
      if (hit && (best === null || hit.t < best.t)) {
        best = { segmentSeq: j, xy: { x: hit.x, y: hit.y }, t: hit.t };
      }
    }

    if (best) {
      const crossPoint = proj.toLatLng(best.xy);
      return {
        kind: "cross",
        segmentSeq: best.segmentSeq,
        crossPoint,
        polygon: [crossPoint, ...points.slice(best.segmentSeq)],
        outside: [...points.slice(0, best.segmentSeq), next],
      };
    }
  }

  return { kind: "none" };
}

/** 离成圈还差多远：最新点 Pn 到 P1…P(n-2) 最近距离；n < 3 返回 null */
export function nearestCloseableMeters(points: LatLng[]): number | null {
  const n = points.length;
  if (n < 3) return null;

  const last = points[n - 1];
  let min = Infinity;
  for (let i = 0; i < n - 2; i++) {
    const d = distanceMeters(points[i], last);
    if (d < min) min = d;
  }
  return min;
}
