// 定位：只在同意后、用户主动触发时读取一次；坐标仅存内存、不留存、不打印。
let consentGranted = false;

export function setConsentGranted(value: boolean): void {
  consentGranted = value;
}

export function isConsentGranted(): boolean {
  return consentGranted;
}

export interface LocationReading {
  lat: number;
  lng: number;
  accuracy: number;
  speed: number;
  clientTime: number;
}

interface GetLocationError {
  errMsg: string;
  errCode?: number;
}

export function readLocationOnce(): Promise<LocationReading> {
  if (!consentGranted) {
    return Promise.reject(new Error("尚未同意使用位置信息"));
  }
  return new Promise<LocationReading>((resolve, reject) => {
    tt.getLocation({
      type: "wgs84",
      success: (res) => {
        const lat = Number(res.latitude);
        const lng = Number(res.longitude);
        if (
          !Number.isFinite(lat) ||
          lat < -90 ||
          lat > 90 ||
          !Number.isFinite(lng) ||
          lng < -180 ||
          lng > 180
        ) {
          reject(new Error("定位失败，请走到开阔处再试"));
          return;
        }
        resolve({
          lat,
          lng,
          accuracy: res.accuracy,
          speed: res.speed,
          clientTime: Date.now(),
        });
      },
      fail: (err: GetLocationError) => {
        reject(new Error(mapLocationError(err)));
      },
    });
  });
}

function mapLocationError(err: GetLocationError): string {
  const code = Number(err.errCode);
  const msg = err.errMsg || "";
  if (code === 21301 || code === 10200 || msg.includes("auth deny") || msg.includes("permission")) {
    return "没有定位权限：请在系统设置里允许抖音使用位置";
  }
  if (code === 10501) {
    return "请在前台使用";
  }
  return "定位失败，请走到开阔处再试";
}
