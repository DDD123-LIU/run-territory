/**
 * 测试专用：按米在经纬度上生成偏移点。
 * 使用与 distanceMeters 相同的地球半径（6 371 008.8 米），
 * 这样 offset(X 米) 生成的点到原点的 haversine 距离就是 X 米，
 * 让“= 阈值”这类边界用例能精确成立（与投影、haversine 保持一致）。
 */

const EARTH_RADIUS_METERS = 6371008.8;

export interface LatLng {
  lat: number;
  lng: number;
}

/** 以 (lat, lng) 为原点，向东 eastMeters、向北 northMeters 生成一个点 */
export function offset(
  lat: number,
  lng: number,
  eastMeters: number,
  northMeters: number,
): LatLng {
  const metersPerDegree = (EARTH_RADIUS_METERS * Math.PI) / 180;
  const metersPerDegreeLng =
    metersPerDegree * Math.cos((lat * Math.PI) / 180);
  return {
    lat: lat + northMeters / metersPerDegree,
    lng: lng + eastMeters / metersPerDegreeLng,
  };
}
