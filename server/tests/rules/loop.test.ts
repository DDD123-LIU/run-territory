import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { loadRules } from "../../src/config.js";
import { distanceMeters } from "../../src/rules/geo.js";
import {
  detectLoop,
  nearestCloseableMeters,
} from "../../src/rules/loop.js";
import type { LatLng } from "../../src/rules/types.js";
import { offset } from "../helpers/geo.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);
const rules = loadRules(RULES_FIXTURE);

const ORIGIN = { lat: 39.9, lng: 116.4 };

/** 以 ORIGIN 为原点，按米生成一个点 */
const P = (east: number, north: number): LatLng =>
  offset(ORIGIN.lat, ORIGIN.lng, east, north);

/** 断言两个坐标距离 < 1 米 */
function expectNear(a: LatLng, b: LatLng) {
  expect(distanceMeters(a, b)).toBeLessThan(1);
}

describe("detectLoop 成圈判定", () => {
  it("P1、P2 后，N 回到 P2 附近（P1 很远）→ none", () => {
    const result = detectLoop([P(0, 0), P(300, 0)], P(320, 0), rules);
    expect(result).toEqual({ kind: "none" });
  });

  it("P1、P2、P3 后，N 距 P1 ≤ closeLoopMeters → return，fromSeq=1，4 个顶点，outside 为空", () => {
    const result = detectLoop([P(0, 0), P(150, 0), P(150, 150)], P(0, 30), rules);
    expect(result.kind).toBe("return");
    if (result.kind !== "return") return;
    expect(result.fromSeq).toBe(1);
    expect(result.polygon).toHaveLength(4);
    expect(result.outside).toHaveLength(0);
    expectNear(result.polygon[0], P(0, 0));
    expectNear(result.polygon[3], P(0, 30));
  });

  it("N 距 P1 = closeLoopMeters 成圈；+0.5 米不成圈", () => {
    const base = [P(0, 0), P(150, 0), P(150, 150)];

    const atLoop = detectLoop(base, P(0, rules.closeLoopMeters), rules);
    expect(atLoop.kind).toBe("return");

    const beyond = detectLoop(base, P(0, rules.closeLoopMeters + 0.5), rules);
    expect(beyond).toEqual({ kind: "none" });
  });

  it("N 同时在 P1、P2 附近（都不是 Pn）→ 取 P1", () => {
    const result = detectLoop([P(0, 0), P(40, 0), P(40, 150)], P(20, 0), rules);
    expect(result.kind).toBe("return");
    if (result.kind !== "return") return;
    expect(result.fromSeq).toBe(1);
  });

  it("线段交叉：P5→N 穿过 P2→P3 → cross，segmentSeq=2，多边形 X、P3、P4、P5，outside 含 P1、P2 和 N", () => {
    const points = [P(0, 0), P(50, 100), P(150, 100), P(150, 200), P(100, 200)];
    const next = P(100, 0);
    const result = detectLoop(points, next, rules);

    expect(result.kind).toBe("cross");
    if (result.kind !== "cross") return;
    expect(result.segmentSeq).toBe(2);
    expect(result.polygon).toHaveLength(4);
    expect(result.outside).toHaveLength(3);

    expectNear(result.crossPoint, P(100, 100));
    expectNear(result.polygon[1], P(150, 100)); // P3
    expectNear(result.polygon[2], P(150, 200)); // P4
    expectNear(result.polygon[3], P(100, 200)); // P5

    expectNear(result.outside[0], P(0, 0)); // P1
    expectNear(result.outside[1], P(50, 100)); // P2
    expectNear(result.outside[2], P(100, 0)); // N
  });

  it("新线段只与相邻段 P(n-1)→Pn 相交 → 不算", () => {
    const result = detectLoop([P(0, 0), P(100, 0), P(100, 100)], P(0, 100), rules);
    expect(result).toEqual({ kind: "none" });
  });

  it("同时满足回到旧点和交叉 → return", () => {
    const result = detectLoop(
      [P(0, 0), P(100, 0), P(100, 100), P(0, 100)],
      P(30, 0),
      rules,
    );
    expect(result.kind).toBe("return");
    if (result.kind !== "return") return;
    expect(result.fromSeq).toBe(1);
  });

  it("有两段相交时取离 Pn 最近的交点", () => {
    const points = [
      P(0, 0),
      P(0, 150),
      P(400, 150),
      P(400, 300),
      P(0, 300),
      P(0, 450),
    ];
    const next = P(300, 0);
    const result = detectLoop(points, next, rules);

    expect(result.kind).toBe("cross");
    if (result.kind !== "cross") return;
    // P6→N 穿过 P4→P5（y=300，离 P6 更近）与 P2→P3（y=150，更远）
    expect(result.segmentSeq).toBe(4);
    expectNear(result.crossPoint, P(100, 300));
  });
});

describe("nearestCloseableMeters 离成圈还差多远", () => {
  it("2 个点返回 null", () => {
    expect(nearestCloseableMeters([P(0, 0), P(100, 0)])).toBeNull();
  });

  it("3 个点返回 P3 到 P1 的距离", () => {
    const d = nearestCloseableMeters([P(0, 0), P(100, 0), P(0, 100)]);
    expect(d).not.toBeNull();
    expect(d!).toBeCloseTo(100, 1);
  });
});
