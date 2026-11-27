// 局内画面：打点、连线、虚线、剩余时间、结束确认。判定全部以服务端为准。
import { withAuthRetry } from "../auth";
import { FINISH_CONFIRM, TIMEOUT_COPY, rejectCopy } from "../copy";
import { readLocationOnce } from "../location";
import { ApiError, request } from "../net";
import { drawHexMap, projectMeters, type MapCell } from "../render/hexmap";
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
import { ResultScene, VoidScene, type RunResult } from "./result";

const MAP_RADIUS_METERS = 1000;
const MAP_PAGE_TOP_HEIGHT = 80;
const MAP_PAGE_BOTTOM_HEIGHT = 200;
const RUN_TOP_HEIGHT = 80;
const RUN_BOTTOM_HEIGHT = 170;

export interface RunPoint {
  seq: number;
  lat: number;
  lng: number;
}

export interface RunView {
  status: "active" | "closed" | "open_ended" | "void";
  voidReason: string | null;
  pointCount: number;
  remainingSec: number;
  nearestCloseableMeters: number | null;
  points?: RunPoint[];
}

interface PointResponse {
  accepted: boolean;
  rejectReason: string | null;
  run: RunView;
  result: RunResult | null;
}

interface CurrentResponse {
  run: RunView | null;
}

interface FinishResponse {
  run: RunView;
  result: RunResult;
}

const EMPTY_RESULT: RunResult = {
  captured: 0,
  reinforced: 0,
  weakened: 0,
  tooSmall: false,
  cells: [],
};

export class RunScene implements Scene {
  private run: RunView;
  private points: RunPoint[] = [];
  private remainingSec: number;
  private rejectMessage = "";
  private busy = false;
  private confirmOpen = false;
  private timerId: number | null = null;
  private retryingAfterTimeout = false;
  private timeoutRetryId: number | null = null;

  private pointBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private finishBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private confirmOkBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private confirmCancelBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(
    run: RunView,
    private readonly cells: MapCell[],
    private readonly onExitToMap: () => void,
  ) {
    this.run = run;
    this.points = run.points ?? [];
    this.remainingSec = run.remainingSec;
    this.startTimer();
  }

  /** tt.onShow 时刷新进行中的一局；返回 null 按超时处理。 */
  async refreshFromServer(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const data = await withAuthRetry(() =>
        request<CurrentResponse>("/v1/runs/current", undefined, "GET"),
      );
      if (data.run === null) {
        this.stopTimer();
        this.clearMemory();
        tt.showToast({ title: TIMEOUT_COPY, icon: "none" });
        this.onExitToMap();
        return;
      }
      this.applyRun(data.run);
      this.startTimer();
      this.busy = false;
      this.render();
    } catch {
      this.busy = false;
      this.render();
    }
  }

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();
    const mapHeight = h - RUN_TOP_HEIGHT - RUN_BOTTOM_HEIGHT;
    const scale =
      (Math.min(w, h - MAP_PAGE_TOP_HEIGHT - MAP_PAGE_BOTTOM_HEIGHT) / 2) /
      MAP_RADIUS_METERS;

    const latest = this.points[this.points.length - 1] ?? null;
    if (latest !== null) {
      drawHexMap(getCtx(), {
        center: { lat: latest.lat, lng: latest.lng },
        cells: this.cells,
        scale,
        width: w,
        height: mapHeight,
        offsetY: RUN_TOP_HEIGHT,
      });
      this.drawRunPath(w, mapHeight, scale, latest);
    } else {
      drawText("正在加载…", w / 2, RUN_TOP_HEIGHT + mapHeight / 2, 16, "#666666");
    }

    drawText(this.infoLine(), w / 2, 44, 16, "#333333");

    const prompt = this.retryingAfterTimeout
      ? "网络不太好，稍后自动重试"
      : this.rejectMessage !== "" ? this.rejectMessage : this.promptLine();
    const promptColor = this.retryingAfterTimeout || this.rejectMessage !== "" ? "#e64340" : "#333333";
    drawText(prompt, w / 2, h - 150, 17, promptColor);

    if (this.busy) {
      this.pointBtn = drawDisabledButton(20, h - 128, w - 40, 56, "打点");
      this.finishBtn = drawDisabledButton(w / 2 - 60, h - 62, 120, 42, "结束");
    } else {
      this.pointBtn = drawButton(20, h - 128, w - 40, 56, "打点", true);
      this.finishBtn = drawButton(w / 2 - 60, h - 62, 120, 42, "结束", false);
    }

    if (this.confirmOpen) this.renderConfirm(w, h);
  }

  onTap(x: number, y: number): void {
    if (this.confirmOpen) {
      if (pointInRect(x, y, this.confirmOkBtn)) {
        this.confirmOpen = false;
        void this.doFinish();
      } else if (pointInRect(x, y, this.confirmCancelBtn)) {
        this.confirmOpen = false;
        this.render();
      }
      return;
    }

    if (this.busy) return;

    if (pointInRect(x, y, this.pointBtn)) {
      void this.doPoint();
    } else if (pointInRect(x, y, this.finishBtn)) {
      this.confirmOpen = true;
      this.render();
    }
  }

  private startTimer(): void {
    this.stopTimer();
    this.timerId = setInterval(() => this.tick(), 1000) as unknown as number;
  }

  private stopTimer(): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.timeoutRetryId !== null) {
      clearTimeout(this.timeoutRetryId);
      this.timeoutRetryId = null;
    }
  }

  private tick(): void {
    if (this.remainingSec > 0) {
      this.remainingSec -= 1;
    }
    if (this.remainingSec <= 0) {
      this.remainingSec = 0;
      void this.onTimeout();
      return;
    }
    this.render();
  }

  private async onTimeout(): Promise<void> {
    if (this.busy) return;
    this.stopTimer();
    this.busy = true;
    try {
      const data = await withAuthRetry(() =>
        request<CurrentResponse>("/v1/runs/current", undefined, "GET"),
      );
      if (data.run === null) {
        this.clearMemory();
        tt.showToast({ title: TIMEOUT_COPY, icon: "none" });
        this.onExitToMap();
        return;
      }
      this.applyRun(data.run);
      this.busy = false;
      this.startTimer();
      this.render();
    } catch {
      this.busy = false;
      this.retryingAfterTimeout = true;
      this.render();
      this.timeoutRetryId = setTimeout(() => {
        this.timeoutRetryId = null;
        void this.onTimeout();
      }, 10000) as unknown as number;
    }
  }

  private applyRun(run: RunView): void {
    this.run = run;
    this.points = run.points ?? [];
    this.remainingSec = run.remainingSec;
    this.retryingAfterTimeout = false;
  }

  private clearMemory(): void {
    this.points = [];
    this.run.points = [];
  }

  private infoLine(): string {
    const mm = Math.floor(this.remainingSec / 60);
    const ss = this.remainingSec % 60;
    const mmss = `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
    return `已打 ${this.points.length} 个点 · 剩余 ${mmss}`;
  }

  private promptLine(): string {
    const n = this.points.length;
    if (n < 3) {
      return `再打 ${3 - n} 个点，然后回到起点附近就能成圈`;
    }
    return `回到虚线那头就成圈，还有 ${this.run.nearestCloseableMeters ?? 0} 米`;
  }

  private findNearestOldPoint(): RunPoint | null {
    const n = this.points.length;
    if (n < 3) return null;
    const last = this.points[n - 1];
    const center = { lat: last.lat, lng: last.lng };
    let best: RunPoint | null = null;
    let bestD = Infinity;
    for (let i = 0; i < n - 2; i++) {
      const p = this.points[i];
      const m = projectMeters(center, { lat: p.lat, lng: p.lng });
      const d = Math.hypot(m.x, m.y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private drawRunPath(w: number, mapHeight: number, scale: number, center: RunPoint): void {
    const cx = w / 2;
    const cy = RUN_TOP_HEIGHT + mapHeight / 2;
    const ctx = getCtx();

    const project = (p: RunPoint) => {
      const m = projectMeters({ lat: center.lat, lng: center.lng }, { lat: p.lat, lng: p.lng });
      return { x: cx + m.x * scale, y: cy - m.y * scale };
    };

    if (this.points.length >= 2) {
      ctx.strokeStyle = "#222222";
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      const first = project(this.points[0]);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < this.points.length; i++) {
        const p = project(this.points[i]);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }

    const nearest = this.findNearestOldPoint();
    if (nearest !== null) {
      const last = project(this.points[this.points.length - 1]);
      const np = project(nearest);
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = "#666666";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(np.x, np.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    for (const p of this.points) {
      const pos = project(p);
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 13, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = "#222222";
      ctx.lineWidth = 2;
      ctx.stroke();
      drawText(String(p.seq), pos.x, pos.y, 12, "#000000");
    }
  }

  private renderConfirm(w: number, h: number): void {
    const ctx = getCtx();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, w, h);

    const boxW = w - 60;
    const boxH = 230;
    const bx = (w - boxW) / 2;
    const by = (h - boxH) / 2;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(bx, by, boxW, boxH);

    drawWrapped(FINISH_CONFIRM, bx + 20, by + 40, boxW - 40, 26, 16, "#333333");
    this.confirmOkBtn = drawButton(w / 2 - 110, by + 110, 220, 48, "确定结束", true);
    this.confirmCancelBtn = drawButton(w / 2 - 110, by + 170, 220, 48, "取消", false);
  }

  private async doPoint(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      const reading = await readLocationOnce();
      const data = await withAuthRetry(() =>
        request<PointResponse>("/v1/runs/current/points", reading),
      );
      const status = data.run.status;

      if (status === "void") {
        this.stopTimer();
        this.clearMemory();
        showScene(new VoidScene(this.onExitToMap));
        return;
      }
      if (status === "closed") {
        this.stopTimer();
        this.clearMemory();
        showScene(new ResultScene(data.result ?? EMPTY_RESULT, true, false, this.onExitToMap));
        return;
      }
      if (status === "open_ended") {
        this.stopTimer();
        this.clearMemory();
        showScene(new ResultScene(data.result ?? EMPTY_RESULT, false, true, this.onExitToMap));
        return;
      }

      if (data.accepted) {
        this.rejectMessage = "";
      } else {
        this.rejectMessage = rejectCopy(data.rejectReason);
      }
      this.applyRun(data.run);
      this.busy = false;
      this.render();
    } catch (error) {
      if (error instanceof ApiError && error.code === "no_active_run") {
        this.stopTimer();
        this.clearMemory();
        this.onExitToMap();
        return;
      }
      this.rejectMessage = error instanceof Error ? error.message : "网络不太好，请稍后重试";
      this.busy = false;
      this.render();
    }
  }

  private async doFinish(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      const data = await withAuthRetry(() =>
        request<FinishResponse>("/v1/runs/current/finish"),
      );
      this.stopTimer();
      this.clearMemory();
      showScene(new ResultScene(data.result, false, false, this.onExitToMap));
    } catch (error) {
      if (error instanceof ApiError && error.code === "no_active_run") {
        this.stopTimer();
        this.clearMemory();
        this.onExitToMap();
        return;
      }
      this.rejectMessage = error instanceof Error ? error.message : "网络不太好，请稍后重试";
      this.busy = false;
      this.render();
    }
  }
}

function drawDisabledButton(
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
): Rect {
  const ctx = getCtx();
  ctx.fillStyle = "#d8d8d8";
  ctx.fillRect(x, y, w, h);
  drawText(label, x + w / 2, y + h / 2, 18, "#888888");
  return { x, y, w, h };
}
