import { describe, expect, it } from "vitest";

import {
  distanceMeters,
  makeProjection,
  polygonCentroid,
  segmentIntersection,
} from "../../src/rules/geo.js";
import { offset } from "../helpers/geo.js";

const ORIGIN = { lat: 39.9, lng: 116.4 };

describe("geo 几何纯函数", () => {
  it("distanceMeters 对东移 100 米的点，结果在 100 ± 0.5 米内", () => {
    const p = offset(ORIGIN.lat, ORIGIN.lng, 100, 0);
    const d = distanceMeters(ORIGIN, p);
    expect(d).toBeGreaterThan(99.5);
    expect(d).toBeLessThan(100.5);
  });

  it("投影往返（toXY 再 toLatLng）误差 < 0.01 米", () => {
    const proj = makeProjection(ORIGIN);
    const p = offset(ORIGIN.lat, ORIGIN.lng, 123, 456);
    const back = proj.toLatLng(proj.toXY(p));
    expect(distanceMeters(p, back)).toBeLessThan(0.01);
  });

  it("两条交叉线段返回交点；平行、共线、不相交返回 null", () => {
    const hit = segmentIntersection(
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
      { x: 10, y: 0 },
    );
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeCloseTo(5, 6);
    expect(hit!.y).toBeCloseTo(5, 6);

    // 平行
    expect(
      segmentIntersection(
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 5 },
        { x: 10, y: 5 },
      ),
    ).toBeNull();

    // 共线（重叠）
    expect(
      segmentIntersection(
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 5, y: 0 },
        { x: 15, y: 0 },
      ),
    ).toBeNull();

    // 不相交（非平行非共线）
    expect(
      segmentIntersection(
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 3, y: 5 },
        { x: 8, y: 7 },
      ),
    ).toBeNull();
  });

  it("正方形重心在中心", () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const c = polygonCentroid(square);
    expect(c.x).toBeCloseTo(5, 6);
    expect(c.y).toBeCloseTo(5, 6);
  });
});
