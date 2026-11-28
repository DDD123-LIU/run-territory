// 本卡用到的抖音小游戏 API 类型声明（不安装第三方类型包）。

interface DouyinTouch {
  clientX: number;
  clientY: number;
  identifier?: number;
}

interface DouyinTouchEvent {
  touches: DouyinTouch[];
  changedTouches: DouyinTouch[];
}

interface DouyinSystemInfo {
  windowWidth: number;
  windowHeight: number;
  pixelRatio: number;
}

interface DouyinRequestOptions {
  url: string;
  method?: "GET" | "POST";
  data?: unknown;
  header?: Record<string, string>;
  timeout?: number;
  success?: (res: { statusCode: number; data: unknown }) => void;
  fail?: (err: { errMsg: string }) => void;
  complete?: () => void;
}

interface DouyinLoginResult {
  code: string;
}

interface DouyinGetLocationResult {
  latitude: string;
  longitude: string;
  accuracy: number;
  speed: number;
}

interface DouyinCanvas {
  width: number;
  height: number;
  getContext(contextId: "2d"): CanvasRenderingContext2D;
  toTempFilePath(options: {
    success?: (res: { tempFilePath: string }) => void;
    fail?: (err: { errMsg: string }) => void;
    complete?: () => void;
  }): void;
}

declare const tt: {
  createCanvas(): DouyinCanvas;
  getSystemInfoSync(): DouyinSystemInfo;
  onTouchStart(callback: (event: DouyinTouchEvent) => void): void;
  onTouchMove(callback: (event: DouyinTouchEvent) => void): void;
  onTouchEnd(callback: (event: DouyinTouchEvent) => void): void;
  login(options: {
    success?: (res: DouyinLoginResult) => void;
    fail?: (err: { errMsg: string }) => void;
    complete?: () => void;
  }): void;
  request(options: DouyinRequestOptions): void;
  getLocation(options: {
    type?: string;
    success?: (res: DouyinGetLocationResult) => void;
    fail?: (err: { errMsg: string; errCode?: number }) => void;
    complete?: () => void;
  }): void;
  getStorageSync(key: string): unknown;
  setStorageSync(key: string, value: unknown): void;
  removeStorageSync(key: string): void;
  getLaunchOptionsSync(): { query?: Record<string, string>; scene?: string };
  onShow(callback: (res?: { query?: Record<string, string> }) => void): void;
  showToast(options: { title: string; icon?: string; duration?: number }): void;
  shareAppMessage(options: {
    title?: string;
    imageUrl?: string;
    query?: string;
    success?: () => void;
    fail?: (err: { errMsg: string }) => void;
    complete?: () => void;
  }): void;
  showKeyboard(options: {
    defaultValue: string;
    maxLength: number;
    multiple: boolean;
    confirmHold: boolean;
    confirmType: string;
    success?: () => void;
    fail?: (err: { errMsg: string }) => void;
  }): void;
  hideKeyboard(): void;
  onKeyboardConfirm(callback: (res: { value: string }) => void): void;
  offKeyboardConfirm(callback: (res: { value: string }) => void): void;
  showModal(options: {
    title: string;
    content: string;
    confirmText?: string;
    cancelText?: string;
    success?: (res: { confirm: boolean; cancel: boolean }) => void;
  }): void;
  showActionSheet(options: {
    itemList: string[];
    success?: (res: { tapIndex: number }) => void;
    fail?: () => void;
  }): void;
};
