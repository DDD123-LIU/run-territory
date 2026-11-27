import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { loadRules } from "../../src/config.js";
import { distanceMeters } from "../../src/rules/geo.js";
import { checkPoint } from "../../src/rules/point-check.js";
import type { Candidate, ValidPoint } from "../../src/rules/types.js";
import { offset } from "../helpers/geo.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);
const rules = loadRules(RULES_FIXTURE);

const ORIGIN = { lat: 39.9, lng: 116.4 };

/** 足够慢的时间差，保证段均速远低于阈值，不影响距离判定 */
const SLOW_MS = 600000;

function cand(over: Partial<Candidate> = {}): Candidate {
  return {
    lat: ORIGIN.lat,
    lng: ORIGIN.lng,
    accuracy: rules.maxAccuracyMeters,
    speed: 0,
    serverTime: 0,
    ...over,
  };
}

function prev(over: Partial<ValidPoint> = {}): ValidPoint {
  return cand(over);
}

describe("checkPoint 打点校验", () => {
  it("精度 = 阈值通过；阈值 + 0.1 拒绝 accuracy", () => {
    expect(checkPoint(cand(), null, 0, rules)).toEqual({ kind: "ok" });
    expect(
      checkPoint(cand({ accuracy: rules.maxAccuracyMeters + 0.1 }), null, 0, rules),
    ).toEqual({ kind: "reject", reason: "accuracy" });
  });

  it("瞬时速度 = 阈值通过；+ 0.1 拒绝 instant_speed；-1 通过", () => {
    expect(
      checkPoint(cand({ speed: rules.maxInstantSpeedMps }), null, 0, rules),
    ).toEqual({ kind: "ok" });
    expect(
      checkPoint(
        cand({ speed: rules.maxInstantSpeedMps + 0.1 }),
        null,
        0,
        rules,
      ),
    ).toEqual({ kind: "reject", reason: "instant_speed" });
    expect(checkPoint(cand({ speed: -1 }), null, 0, rules)).toEqual({
      kind: "ok",
    });
  });

  it("距上一点 = minSegmentMeters 通过；略小（-0.5 米）拒绝 too_close", () => {
    // 向北偏移（同经度）时 haversine 距离 = R·Δφ，最精确
    const atMin = cand({
      ...offset(ORIGIN.lat, ORIGIN.lng, 0, rules.minSegmentMeters + 0.001),
      serverTime: SLOW_MS,
    });
    expect(checkPoint(atMin, prev(), 1, rules)).toEqual({ kind: "ok" });

    const below = cand({
      ...offset(ORIGIN.lat, ORIGIN.lng, 0, rules.minSegmentMeters - 0.5),
      serverTime: SLOW_MS,
    });
    expect(checkPoint(below, prev(), 1, rules)).toEqual({
      kind: "reject",
      reason: "too_close",
    });
  });

  it("距上一点 = maxSegmentMeters 通过；略大（+0.5 米）拒绝 too_far", () => {
    const atMax = cand({
      ...offset(ORIGIN.lat, ORIGIN.lng, 0, rules.maxSegmentMeters - 0.001),
      serverTime: SLOW_MS,
    });
    expect(checkPoint(atMax, prev(), 1, rules)).toEqual({ kind: "ok" });

    const above = cand({
      ...offset(ORIGIN.lat, ORIGIN.lng, 0, rules.maxSegmentMeters + 0.5),
      serverTime: SLOW_MS,
    });
    expect(checkPoint(above, prev(), 1, rules)).toEqual({
      kind: "reject",
      reason: "too_far",
    });
  });

  it("段均速：按阈值反推时间，正好等于阈值通过；略快作废 segment_speed；时间差为 0 作废", () => {
    const dNominal = (rules.minSegmentMeters + rules.maxSegmentMeters) / 2;
    const target = offset(ORIGIN.lat, ORIGIN.lng, dNominal, 0);
    const dActual = distanceMeters(ORIGIN, target);

    // v = d(米) * 3600 / Δt(毫秒)，反推正好等于阈值的毫秒数
    const exactDt = (dActual * 3600) / rules.maxSegmentSpeedKmh;

    const atThreshold = cand({ ...target, serverTime: Math.ceil(exactDt) });
    expect(checkPoint(atThreshold, prev(), 1, rules)).toEqual({ kind: "ok" });

    const faster = cand({ ...target, serverTime: Math.floor(exactDt) - 1 });
    expect(checkPoint(faster, prev(), 1, rules)).toEqual({
      kind: "void",
      reason: "segment_speed",
    });

    const zeroDt = cand({ ...target, serverTime: 0 });
    expect(checkPoint(zeroDt, prev({ serverTime: 0 }), 1, rules)).toEqual({
      kind: "void",
      reason: "segment_speed",
    });
  });

  it("count = maxPoints 拒绝 max_points", () => {
    expect(checkPoint(cand(), null, rules.maxPoints, rules)).toEqual({
      kind: "reject",
      reason: "max_points",
    });
  });

  it("第 1 个点（prev = null）只检查精度和瞬时速度", () => {
    // 精度超阈值
    expect(
      checkPoint(cand({ accuracy: rules.maxAccuracyMeters + 1 }), null, 0, rules),
    ).toEqual({ kind: "reject", reason: "accuracy" });
    // 瞬时速度超阈值
    expect(
      checkPoint(cand({ speed: rules.maxInstantSpeedMps + 1 }), null, 0, rules),
    ).toEqual({ kind: "reject", reason: "instant_speed" });
    // 正常通过
    expect(checkPoint(cand(), null, 0, rules)).toEqual({ kind: "ok" });
  });
});
