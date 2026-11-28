// 地图页：定位 → 请求附近格子 → 画六边形地图。坐标只存内存，不落存储、不打印、不显示数字。
import { withAuthRetry } from "../auth";
import { SAFETY_NOTICE, rejectCopy } from "../copy";
import { readLocationOnce, type LocationReading } from "../location";
import { ApiError, request } from "../net";
import { drawHexMap, drawMapLegend, type MapCell } from "../render/hexmap";
import {
  clearScreen,
  drawButton,
  drawText,
  drawWrapped,
  getCtx,
  getHeight,
  getWidth,
  pointInRect,
  showScene,
  type Rect,
  type Scene,
} from "../ui";
import { RunScene, type RunView } from "./run";
import { RoomsScene } from "./rooms";
import { SettingsScene } from "./settings";

const MAP_RADIUS_METERS = 1000;
const TOP_HEIGHT = 80;
const BOTTOM_HEIGHT = 200;

interface MapResponse {
  cells: MapCell[];
}

interface StartResponse {
  accepted: boolean;
  rejectReason: string | null;
  run: RunView | null;
}

interface CurrentResponse {
  run: RunView | null;
}

export class MapScene implements Scene {
  private loading = true;
  private error = "";
  private reading: LocationReading | null = null;
  private cells: MapCell[] = [];
  private busy = false;

  private refreshBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private roomsBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private settingsBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private retryBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private startBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private safetyStartBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private safetyCancelBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private safetyOpen = false;
  private startBusy = false;
  private startError = "";

  constructor() {
    void this.load();
  }

  /** tt.onShow 时自动刷新：重新定位并重新请求 */
  refresh(): void {
    void this.load();
  }

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();

    const mapHeight = h - TOP_HEIGHT - BOTTOM_HEIGHT;
    const scale = (Math.min(w, mapHeight) / 2) / MAP_RADIUS_METERS;

    if (this.reading !== null) {
      drawHexMap(getCtx(), {
        center: { lat: this.reading.lat, lng: this.reading.lng },
        cells: this.cells,
        scale,
        width: w,
        height: mapHeight,
        offsetY: TOP_HEIGHT,
      });
    } else {
      drawMapLegend(getCtx(), w);
      if (this.error !== "") {
        drawText(this.error, w / 2, TOP_HEIGHT + mapHeight / 2 - 30, 16, "#e64340");
        this.retryBtn = drawButton(w / 2 - 90, TOP_HEIGHT + mapHeight / 2, 180, 48, "重试", true);
      } else {
        drawText("正在定位…", w / 2, TOP_HEIGHT + mapHeight / 2, 16, "#666666");
      }
    }

    this.renderStatus(w);

    const bottomBtnW = (w - 40 - 2 * 10) / 3;
    this.refreshBtn = drawButton(20, h - 128, bottomBtnW, 48, "刷新", true);
    this.roomsBtn = drawButton(20 + bottomBtnW + 10, h - 128, bottomBtnW, 48, "周赛", false);
    this.settingsBtn = drawButton(20 + (bottomBtnW + 10) * 2, h - 128, bottomBtnW, 48, "设置", false);
    if (this.startBusy) {
      this.startBtn = drawDisabledButton(20, h - 196, w - 40, 56, "开始圈地");
    } else {
      this.startBtn = drawButton(20, h - 196, w - 40, 56, "开始圈地", true);
    }
    if (this.startError !== "") {
      drawText(this.startError, w / 2, h - 44, 12, "#e64340");
    } else {
      drawText("出门打点请注意交通安全，不要边走边看手机", w / 2, h - 44, 12, "#999999");
    }

    if (this.safetyOpen) this.renderSafety(w, h);
  }

  onTap(x: number, y: number): void {
    if (this.busy) return;

    if (this.safetyOpen) {
      if (pointInRect(x, y, this.safetyStartBtn)) {
        void this.startRun();
      } else if (pointInRect(x, y, this.safetyCancelBtn)) {
        this.safetyOpen = false;
        this.render();
      }
      return;
    }

    if (this.startBusy) return;

    if (this.error !== "" && pointInRect(x, y, this.retryBtn)) {
      void this.load();
    } else if (pointInRect(x, y, this.startBtn)) {
      this.safetyOpen = true;
      this.render();
    } else if (pointInRect(x, y, this.refreshBtn)) {
      void this.load();
    } else if (pointInRect(x, y, this.roomsBtn)) {
      showScene(new RoomsScene(() => showScene(new MapScene())));
    } else if (pointInRect(x, y, this.settingsBtn)) {
      showScene(new SettingsScene(() => showScene(new MapScene())));
    }
  }

  private renderStatus(w: number): void {
    if (this.reading === null) return;
    if (this.cells.length === 0) {
      drawText("附近还没有人占地，出门走一圈就是你的", w / 2, 44, 13, "#999999");
    } else {
      drawText(`定位精度约 ${Math.round(this.reading.accuracy)} 米`, w / 2, 44, 13, "#999999");
    }
  }

  private async load(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.loading = true;
    this.error = "";
    this.reading = null;
    this.cells = [];
    this.render();

    try {
      const reading = await readLocationOnce();
      const data = await withAuthRetry(() =>
        request<MapResponse>("/v1/map", { lat: reading.lat, lng: reading.lng }),
      );
      this.reading = reading;
      this.cells = data.cells;
    } catch (error) {
      this.error = error instanceof Error ? error.message : "定位失败，请走到开阔处再试";
    }

    this.loading = false;
    this.busy = false;
    this.render();
  }

  private renderSafety(w: number, h: number): void {
    const ctx = getCtx();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, w, h);

    const boxW = w - 60;
    const boxH = 280;
    const bx = (w - boxW) / 2;
    const by = (h - boxH) / 2;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(bx, by, boxW, boxH);

    drawText("安全提示", w / 2, by + 36, 20, "#333333");
    drawWrapped(SAFETY_NOTICE, bx + 20, by + 80, boxW - 40, 26, 16, "#333333");
    this.safetyStartBtn = drawButton(w / 2 - 110, by + 150, 220, 48, "我知道了，开始", true);
    this.safetyCancelBtn = drawButton(w / 2 - 110, by + 214, 220, 48, "取消", false);
  }

  private async startRun(): Promise<void> {
    this.safetyOpen = false;
    this.startBusy = true;
    this.startError = "";
    this.render();
    await this.tryStart(true);
  }

  private async tryStart(allowRecover: boolean): Promise<void> {
    try {
      const reading = await readLocationOnce();
      const data = await withAuthRetry(() =>
        request<StartResponse>("/v1/runs/start", reading),
      );
      if (data.accepted && data.run !== null) {
        showScene(new RunScene(data.run, this.cells, () => showScene(new MapScene())));
        return;
      }
      this.startError =
        data.rejectReason !== null ? rejectCopy(data.rejectReason) : "开局失败，请稍后再试";
    } catch (error) {
      if (allowRecover && error instanceof ApiError && error.code === "run_active") {
        await this.recoverActiveRun();
        return;
      }
      this.startError = error instanceof Error ? error.message : "定位失败，请走到开阔处再试";
    }
    this.startBusy = false;
    this.render();
  }

  private async recoverActiveRun(): Promise<void> {
    try {
      const data = await withAuthRetry(() =>
        request<CurrentResponse>("/v1/runs/current", undefined, "GET"),
      );
      if (data.run !== null) {
        showScene(new RunScene(data.run, this.cells, () => showScene(new MapScene())));
        return;
      }
      // 超时局已被服务端结算 → 只再试一次开局
      await this.tryStart(false);
    } catch (error) {
      this.startError = error instanceof Error ? error.message : "网络不太好，请稍后重试";
      this.startBusy = false;
      this.render();
    }
  }
}

function drawDisabledButton(x: number, y: number, w: number, h: number, label: string): Rect {
  const ctx = getCtx();
  ctx.fillStyle = "#d8d8d8";
  ctx.fillRect(x, y, w, h);
  drawText(label, x + w / 2, y + h / 2, 18, "#888888");
  return { x, y, w, h };
}
