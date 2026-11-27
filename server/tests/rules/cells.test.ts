import path from "node:path";
import { fileURLToPath } from "node:url";

import { cellToLatLng, polygonToCells } from "h3-js";
import { describe, expect, it } from "vitest";

import { loadRules } from "../../src/config.js";
import { pointCell, runCells } from "../../src/rules/cells.js";
import {
  distanceMeters,
  makeProjection,
  polygonCentroid,
  type XY,
} from "../../src/rules/geo.js";
import type { LatLng } from "../../src/rules/types.js";
import { offset } from "../helpers/geo.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/rules.test.json",
);
const rules = loadRules(RULES_FIXTURE);

const ORIGIN = { lat: 39.9, lng: 116.4 };
const P = (east: number, north: number): LatLng =>
  offset(ORIGIN.lat, ORIGIN.lng, east, north);

function toCoords(polygon: LatLng[]): number[][] {
  return polygon.map((p) => [p.lat, p.lng]);
}

/** 射线法判断点是否在多边形内（平面坐标） */
function pointInPolygonXY(p: XY, poly: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const cross =
      yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi;
    if (cross) inside = !inside;
  }
  return inside;
}

function centroidOf(polygon: LatLng[]): LatLng {
  const proj = makeProjection(polygon[0]);
  const xy = polygonCentroid(polygon.map((p) => proj.toXY(p)));
  return proj.toLatLng(xy);
}

describe("runCells 结算格子", () => {
  it("约 400×400 米正方形圈住的格子数 > 0，且每个格子中心都在多边形内", () => {
    const polygon = [P(0, 0), P(400, 0), P(400, 400), P(0, 400)];
    const result = runCells({ polygon, outside: [], rules });

    expect(result.tooSmall).toBe(false);
    expect(result.cells.length).toBeGreaterThan(0);

    const proj = makeProjection(polygon[0]);
    const polyXY = polygon.map((p) => proj.toXY(p));
    for (const cell of result.cells) {
      const [lat, lng] = cellToLatLng(cell);
      expect(pointInPolygonXY(proj.toXY({ lat, lng }), polyXY)).toBe(true);
    }
  });

  it("大正方形圈住的格子数 > maxCellsPerRun 时，结果正好 maxCellsPerRun 个且都是离重心最近的", () => {
    const polygon = [P(0, 0), P(2000, 0), P(2000, 2000), P(0, 2000)];
    const full = polygonToCells(toCoords(polygon), 10);
    expect(full.length).toBeGreaterThan(rules.maxCellsPerRun);

    const result = runCells({ polygon, outside: [], rules });
    expect(result.cells).toHaveLength(rules.maxCellsPerRun);

    const centroid = centroidOf(polygon);
    const distOf = (cell: string) => {
      const [lat, lng] = cellToLatLng(cell);
      return distanceMeters(centroid, { lat, lng });
    };

    const kept = result.cells;
    const keptSet = new Set(kept);
    const dropped = full.filter((c) => !keptSet.has(c));

    const farthestKept = Math.max(...kept.map(distOf));
    const nearestDropped = Math.min(...dropped.map(distOf));
    expect(farthestKept).toBeLessThanOrEqual(nearestDropped);
  });

  it("很小的三角形（边长 20 米）不含格子中心 → tooSmall = true", () => {
    const polygon = [P(0, 0), P(20, 0), P(0, 20)];
    const result = runCells({ polygon, outside: [], rules });
    expect(result.tooSmall).toBe(true);
    expect(result.cells).toHaveLength(0);
  });

  it("尾巴点所在格与圈住的格重复时只出现一次", () => {
    const polygon = [P(-200, -200), P(200, -200), P(200, 200), P(-200, 200)];
    const outside = [ORIGIN];
    const result = runCells({ polygon, outside, rules });

    const centerCell = pointCell(ORIGIN);
    expect(result.cells.filter((c) => c === centerCell)).toHaveLength(1);
    expect(new Set(result.cells).size).toBe(result.cells.length);
  });

  it("polygon = null 时只返回点所在格（去重）", () => {
    const outside = [P(0, 0), P(5, 0), P(200, 0)];
    const result = runCells({ polygon: null, outside, rules });

    expect(result.tooSmall).toBe(false);
    expect(result.cells).toHaveLength(2);
    expect(result.cells).toContain(pointCell(P(0, 0)));
    expect(result.cells).toContain(pointCell(P(200, 0)));
  });
});
