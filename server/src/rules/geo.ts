import type { LatLng } from "./types.js";

/** 地球平均半径（米），haversine 距离与等距投影共用 */
const EARTH_RADIUS_METERS = 6371008.8;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** 两点地面距离（米），haversine 公式 */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
}

export interface XY {
  x: number;
  y: number;
}

export interface Projection {
  toXY(p: LatLng): XY;
  toLatLng(xy: XY): LatLng;
}

/**
 * 以 origin 为原点的等距投影：x 向东、y 向北，单位米。
 * x = R·Δλ·cos φ0，y = R·Δφ（弧度）。
 */
export function makeProjection(origin: LatLng): Projection {
  const phi0 = origin.lat * DEG_TO_RAD;
  const lambda0 = origin.lng * DEG_TO_RAD;
  const cosPhi0 = Math.cos(phi0);

  return {
    toXY(p) {
      const phi = p.lat * DEG_TO_RAD;
      const lambda = p.lng * DEG_TO_RAD;
      return {
        x: EARTH_RADIUS_METERS * (lambda - lambda0) * cosPhi0,
        y: EARTH_RADIUS_METERS * (phi - phi0),
      };
    },
    toLatLng(xy) {
      const phi = phi0 + xy.y / EARTH_RADIUS_METERS;
      const lambda = lambda0 + xy.x / (EARTH_RADIUS_METERS * cosPhi0);
      return { lat: phi * RAD_TO_DEG, lng: lambda * RAD_TO_DEG };
    },
  };
}

export interface SegmentIntersection {
  x: number;
  y: number;
  /** 交点在 p1→p2 上的参数 */
  t: number;
}

/** 平面线段 p1→p2 与 p3→p4 的交点；平行/共线/不相交返回 null */
export function segmentIntersection(
  p1: XY,
  p2: XY,
  p3: XY,
  p4: XY,
): SegmentIntersection | null {
  const d1x = p2.x - p1.x;
  const d1y = p2.y - p1.y;
  const d2x = p4.x - p3.x;
  const d2y = p4.y - p3.y;
  const denom = d1x * d2y - d1y * d2x;

  // 平行或共线
  if (Math.abs(denom) < 1e-12) return null;

  const t = ((p3.x - p1.x) * d2y - (p3.y - p1.y) * d2x) / denom;
  const u = ((p3.x - p1.x) * d1y - (p3.y - p1.y) * d1x) / denom;

  if (t < 0 || t > 1 || u < 0 || u > 1) return null;

  return { x: p1.x + t * d1x, y: p1.y + t * d1y, t };
}

/** 平面多边形面积加权重心；面积为 0 时取顶点平均 */
export function polygonCentroid(points: XY[]): XY {
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const cross = p.x * q.y - q.x * p.y;
    twiceArea += cross;
    cx += (p.x + q.x) * cross;
    cy += (p.y + q.y) * cross;
  }

  if (Math.abs(twiceArea) < 1e-12) {
    let sx = 0;
    let sy = 0;
    for (const p of points) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / points.length, y: sy / points.length };
  }

  return { x: cx / (3 * twiceArea), y: cy / (3 * twiceArea) };
}
