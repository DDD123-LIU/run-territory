// 地图页：定位 → 请求附近格子 → 画六边形地图。坐标只存内存，不落存储、不打印、不显示数字。
import { withAuthRetry } from "../auth";
import { readLocationOnce, type LocationReading } from "../location";
import { request } from "../net";
import { drawHexMap, drawMapLegend, type MapCell } from "../render/hexmap";
import {
  clearScreen,
  drawButton,
  drawText,
  getCtx,
  getHeight,
  getWidth,
  pointInRect,
  showScene,
  type Rect,
  type Scene,
} from "../ui";
import { OnboardingScene } from "./onboarding";
import { PrivacyScene } from "./privacy";

const MAP_RADIUS_METERS = 1000;
const TOP_HEIGHT = 80;
const BOTTOM_HEIGHT = 140;

interface MapResponse {
  cells: MapCell[];
}

export class MapScene implements Scene {
  private loading = true;
  private error = "";
  private reading: LocationReading | null = null;
  private cells: MapCell[] = [];
  private menuOpen = false;
  private testStatus = "";
  private busy = false;

  private refreshBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private moreBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private retryBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private guideBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private privacyBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private testBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private backBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor() {
    void this.load();
  }

  /** tt.onShow 时自动刷新：重新定位并重新请求 */
  refresh(): void {
    if (!this.menuOpen) {
      void this.load();
    }
  }

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();

    if (this.menuOpen) {
      this.renderMenu(w, h);
      return;
    }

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

    this.refreshBtn = drawButton(w / 2 - 120, h - 128, 110, 48, "刷新", true);
    this.moreBtn = drawButton(w / 2 + 10, h - 128, 110, 48, "更多", false);
    drawText("出门打点请注意交通安全，不要边走边看手机", w / 2, h - 40, 12, "#999999");
  }

  onTap(x: number, y: number): void {
    if (this.busy) return;

    if (this.menuOpen) {
      if (pointInRect(x, y, this.guideBtn)) {
        showScene(new OnboardingScene(() => showScene(new MapScene())));
      } else if (pointInRect(x, y, this.privacyBtn)) {
        showScene(new PrivacyScene(() => showScene(new MapScene())));
      } else if (pointInRect(x, y, this.testBtn)) {
        void this.testLocation();
      } else if (pointInRect(x, y, this.backBtn)) {
        this.menuOpen = false;
        this.render();
      }
      return;
    }

    if (this.error !== "" && pointInRect(x, y, this.retryBtn)) {
      void this.load();
    } else if (pointInRect(x, y, this.refreshBtn)) {
      void this.load();
    } else if (pointInRect(x, y, this.moreBtn)) {
      this.menuOpen = true;
      this.testStatus = "";
      this.render();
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

  private renderMenu(w: number, h: number): void {
    drawText("更多", w / 2, 90, 22, "#333333");

    this.guideBtn = drawButton(w / 2 - 110, 170, 220, 46, "重看引导", false);
    this.privacyBtn = drawButton(w / 2 - 110, 230, 220, 46, "隐私政策", false);
    this.testBtn = drawButton(w / 2 - 110, 290, 220, 46, "测试定位", false);
    this.backBtn = drawButton(w / 2 - 110, 350, 220, 46, "返回", true);

    if (this.testStatus !== "") {
      drawText(this.testStatus, w / 2, 430, 14, "#333333");
    }
    drawText("出门打点请注意交通安全，不要边走边看手机", w / 2, h - 40, 12, "#999999");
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

  private async testLocation(): Promise<void> {
    this.busy = true;
    this.testStatus = "正在定位…";
    this.render();
    const start = Date.now();
    try {
      const reading = await readLocationOnce();
      const elapsed = Date.now() - start;
      const speedText =
        Number.isFinite(reading.speed) && reading.speed >= 0
          ? `${Math.round(reading.speed * 10) / 10} 米/秒`
          : "未知";
      this.testStatus = `精度 ${Math.round(reading.accuracy)} 米，速度 ${speedText}，耗时 ${elapsed} 毫秒`;
    } catch (error) {
      this.testStatus = error instanceof Error ? error.message : "定位失败，请走到开阔处再试";
    }
    this.busy = false;
    this.render();
  }
}
