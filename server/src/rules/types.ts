/** 经纬度坐标 */
export interface LatLng {
  lat: number;
  lng: number;
}

/** 待校验的新点 */
export interface Candidate extends LatLng {
  accuracy: number;
  speed: number;
  serverTime: number;
}

/** 已计入一局的有效点（字段与候选点一致） */
export type ValidPoint = Candidate;
