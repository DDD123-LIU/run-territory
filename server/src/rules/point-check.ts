import type { RulesConfig } from "../config.js";
import { distanceMeters } from "./geo.js";
import type { Candidate, ValidPoint } from "./types.js";

export type RejectReason =
  | "max_points"
  | "accuracy"
  | "instant_speed"
  | "too_close"
  | "too_far";

export type PointCheck =
  | { kind: "ok" }
  | { kind: "reject"; reason: RejectReason }
  | { kind: "void"; reason: "segment_speed" };

const MS_PER_HOUR = 3600000;

/** 按 1.2 的顺序校验新点，命中第一条即返回 */
export function checkPoint(
  cand: Candidate,
  prev: ValidPoint | null,
  count: number,
  rules: RulesConfig,
): PointCheck {
  if (count >= rules.maxPoints) return { kind: "reject", reason: "max_points" };
  if (cand.accuracy > rules.maxAccuracyMeters)
    return { kind: "reject", reason: "accuracy" };
  // speed < 0 表示手机不知道速度，视为通过
  if (cand.speed > rules.maxInstantSpeedMps)
    return { kind: "reject", reason: "instant_speed" };

  if (prev) {
    const d = distanceMeters(cand, prev);
    if (d < rules.minSegmentMeters) return { kind: "reject", reason: "too_close" };
    if (d > rules.maxSegmentMeters) return { kind: "reject", reason: "too_far" };

    const dt = cand.serverTime - prev.serverTime;
    // v = (d 米 / 1000) / (dt 毫秒 / 3600000) = 公里/小时；dt ≤ 0 视为无穷大
    const v = dt <= 0 ? Infinity : d / 1000 / (dt / MS_PER_HOUR);
    if (v > rules.maxSegmentSpeedKmh)
      return { kind: "void", reason: "segment_speed" };
  }

  return { kind: "ok" };
}
