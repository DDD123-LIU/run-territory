import { cellToLatLng, latLngToCell, polygonToCells } from "h3-js";

import type { RulesConfig } from "../config.js";
import { distanceMeters, makeProjection, polygonCentroid } from "./geo.js";
import type { LatLng } from "./types.js";

/** H3 分辨率 10 */
const CELL_RESOLUTION = 10;

/** 点所在格子 */
export function pointCell(p: LatLng): string {
  return latLngToCell(p.lat, p.lng, CELL_RESOLUTION);
}

/** 计算一局参与结算的格子（去重），按 1.5 实现 */
export function runCells(input: {
  polygon: LatLng[] | null;
  outside: LatLng[];
  rules: RulesConfig;
}): { cells: string[]; tooSmall: boolean } {
  let polygonCells: string[] = [];
  let tooSmall = false;

  if (input.polygon !== null) {
    const coords = input.polygon.map((p) => [p.lat, p.lng]);
    polygonCells = polygonToCells(coords, CELL_RESOLUTION);

    if (polygonCells.length === 0) {
      tooSmall = true;
    } else if (polygonCells.length > input.rules.maxCellsPerRun) {
      // 按格子中心到多边形重心的距离由近到远取前 maxCellsPerRun 个
      const proj = makeProjection(input.polygon[0]);
      const centroid = proj.toLatLng(
        polygonCentroid(input.polygon.map((p) => proj.toXY(p))),
      );
      polygonCells.sort((a, b) => {
        const [aLat, aLng] = cellToLatLng(a);
        const [bLat, bLng] = cellToLatLng(b);
        const da = distanceMeters(centroid, { lat: aLat, lng: aLng });
        const db = distanceMeters(centroid, { lat: bLat, lng: bLng });
        if (da !== db) return da - db;
        return a.localeCompare(b);
      });
      polygonCells = polygonCells.slice(0, input.rules.maxCellsPerRun);
    }
  }

  const outsideCells = input.outside.map(pointCell);
  const cells = [...new Set([...polygonCells, ...outsideCells])];
  return { cells, tooSmall };
}
