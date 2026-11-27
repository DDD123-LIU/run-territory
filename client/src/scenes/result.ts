// 结算页与作废页：展示结算数字、逐个点亮格子；不判定结果，只按服务端 result 显示。
import { cellToBoundary, cellToLatLng } from "h3-js";
import { TIMEOUT_COPY, TOO_SMALL_COPY, VOID_COPY } from "../copy";
import { projectMeters } from "../render/hexmap";
import { shareResult } from "../render/share";
import {
  clearScreen,
  drawButton,
  drawText,
  getCtx,
  getHeight,
  getWidth,
  pointInRect,
  type Rect,
  type Scene,
} from "../ui";

export type Outcome = "captured" | "reinforced" | "weakened" | "skipped_today";

export interface ResultCell {
  id: string;
  outcome: Outcome;
}

export interface RunResult {
  captured: number;
  reinforced: number;
  weakened: number;
  tooSmall: boolean;
  cells: ResultCell[];
}

const OUTCOME_COLOR: Record<Exclude<Outcome, "skipped_today">, string> = {
  captured: "#2F80ED",
  reinforced: "#1B4F9C",
  weakened: "#999999",
};

/** 结算页：标题、三个数字、格子逐个点亮、回地图。 */
export class ResultScene implements Scene {
  private backBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private shareBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private revealCount = 0;
  private revealTimer: number | null = null;
  private readonly drawable: { id: string; outcome: Exclude<Outcome, "skipped_today"> }[];

  constructor(
    private readonly result: RunResult,
    private readonly closed: boolean,
    private readonly timeoutBanner: boolean,
    private readonly onBack: () => void,
  ) {
    this.drawable = result.cells.filter(
      (c): c is { id: string; outcome: Exclude<Outcome, "skipped_today"> } =>
        c.outcome !== "skipped_today",
    );
    if (this.drawable.length > 0) {
      this.revealTimer = setInterval(() => {
        if (this.revealCount < this.drawable.length) {
          this.revealCount += 1;
          this.render();
        } else {
          this.stopReveal();
        }
      }, 80) as unknown as number;
    }
  }

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();

    drawText(this.closed ? "成圈了！" : "本局结束", w / 2, 70, 26, "#333333");

    let cursorY = 120;
    if (this.timeoutBanner) {
      drawText(TIMEOUT_COPY, w / 2, cursorY, 14, "#e64340");
      cursorY += 30;
    }

    this.drawStat(w * 0.18, cursorY + 22, "新占", this.result.captured);
    this.drawStat(w * 0.5, cursorY + 22, "加固", this.result.reinforced);
    this.drawStat(w * 0.82, cursorY + 22, "削弱", this.result.weakened);
    cursorY += 78;

    if (this.result.tooSmall) {
      drawText(TOO_SMALL_COPY, w / 2, cursorY, 14, "#e64340");
      cursorY += 28;
    }

    this.drawCells(w, cursorY + 16, h - 190);

    this.shareBtn = drawButton(w / 2 - 100, h - 178, 200, 48, "分享战果", false);
    this.backBtn = drawButton(w / 2 - 100, h - 120, 200, 48, "回地图", true);
  }

  onTap(x: number, y: number): void {
    if (pointInRect(x, y, this.shareBtn)) {
      void shareResult(this.result);
    } else if (pointInRect(x, y, this.backBtn)) {
      this.stopReveal();
      this.onBack();
    }
  }

  private stopReveal(): void {
    if (this.revealTimer !== null) {
      clearInterval(this.revealTimer);
      this.revealTimer = null;
    }
  }

  private drawStat(x: number, y: number, label: string, value: number): void {
    drawText(String(value), x, y, 40, "#3478f6");
    drawText(label, x, y + 34, 14, "#666666");
  }

  /** 把非 skipped_today 的格子画在画面中部，以它们中心平均位置为原点缩放到占满。 */
  private drawCells(w: number, topY: number, bottomY: number): void {
    if (this.drawable.length === 0 || this.revealCount <= 0) return;

    let latSum = 0;
    let lngSum = 0;
    for (const cell of this.drawable) {
      const [lat, lng] = cellToLatLng(cell.id);
      latSum += lat;
      lngSum += lng;
    }
    const origin = { lat: latSum / this.drawable.length, lng: lngSum / this.drawable.length };

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const projected: { x: number; y: number }[][] = [];
    for (const cell of this.drawable) {
      const verts = cellToBoundary(cell.id).map(([lat, lng]) =>
        projectMeters(origin, { lat, lng }),
      );
      projected.push(verts);
      for (const v of verts) {
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
      }
    }

    const boundsW = maxX - minX || 1;
    const boundsH = maxY - minY || 1;
    const availW = w * 0.8;
    const availH = Math.max(40, bottomY - topY);
    const scale = Math.min(availW / boundsW, availH / boundsH);
    const cx = w / 2;
    const cy = topY + availH / 2;

    const ctx = getCtx();
    const count = Math.min(this.revealCount, this.drawable.length);
    for (let i = 0; i < count; i++) {
      const verts = projected[i];
      const color = OUTCOME_COLOR[this.drawable[i].outcome];
      ctx.beginPath();
      ctx.moveTo(cx + verts[0].x * scale, cy - verts[0].y * scale);
      for (let j = 1; j < verts.length; j++) {
        ctx.lineTo(cx + verts[j].x * scale, cy - verts[j].y * scale);
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}

/** 作废页：一行大字文案 + 回地图。 */
export class VoidScene implements Scene {
  private backBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(private readonly onBack: () => void) {}

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();
    drawText(VOID_COPY, w / 2, h / 2 - 40, 20, "#e64340");
    this.backBtn = drawButton(w / 2 - 100, h / 2 + 20, 200, 48, "回地图", true);
  }

  onTap(x: number, y: number): void {
    if (pointInRect(x, y, this.backBtn)) {
      this.onBack();
    }
  }
}
