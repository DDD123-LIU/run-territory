// 设置页：重看新手引导、隐私政策、测试定位、注销并删除数据。
import { readLocationOnce } from "../location";
import { startAppFlow } from "../main";
import { clearToken, request } from "../net";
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
import { OnboardingScene } from "./onboarding";
import { PrivacyScene } from "./privacy";

type ConfirmStep = 0 | 1 | 2;

export class SettingsScene implements Scene {
  private backBtn: Rect = { x: 16, y: 24, w: 60, h: 40 };
  private guideBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private privacyBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private testBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private deleteBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private confirmOkBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private confirmCancelBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  private testStatus = "";
  private testBusy = false;
  private confirmStep: ConfirmStep = 0;
  private deleteBusy = false;
  private deleteError = "";

  constructor(private readonly onBack: () => void) {}

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();

    drawText("返回", 46, 44, 16, "#3478f6");
    drawText("设置", w / 2, 44, 22, "#333333");

    let y = 130;
    this.guideBtn = drawButton(w / 2 - 120, y, 240, 48, "重看新手引导", false);
    y += 66;
    this.privacyBtn = drawButton(w / 2 - 120, y, 240, 48, "隐私政策", false);
    y += 66;
    this.testBtn = drawButton(w / 2 - 120, y, 240, 48, "测试定位", false);
    y += 66;

    if (this.testStatus !== "") {
      drawText(this.testStatus, w / 2, y + 20, 13, "#666666");
      y += 44;
    }

    // 分隔线
    const ctx = getCtx();
    ctx.strokeStyle = "#e5e5e5";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(20, y);
    ctx.lineTo(w - 20, y);
    ctx.stroke();
    y += 40;

    // 注销并删除数据（红色文字按钮）
    this.deleteBtn = { x: w / 2 - 120, y, w: 240, h: 48 };
    if (this.deleteBusy) {
      ctx.fillStyle = "#d8d8d8";
      ctx.fillRect(w / 2 - 120, y, 240, 48);
      drawText("注销并删除数据", w / 2, y + 24, 18, "#888888");
    } else {
      drawText("注销并删除数据", w / 2, y + 24, 18, "#e64340");
    }

    if (this.deleteError !== "") {
      drawText(this.deleteError, w / 2, h - 100, 14, "#e64340");
    }

    drawText("出门打点请注意交通安全，不要边走边看手机", w / 2, h - 40, 12, "#999999");

    if (this.confirmStep !== 0) this.renderConfirm(w, h);
  }

  onTap(x: number, y: number): void {
    if (this.deleteBusy || this.testBusy) return;

    if (this.confirmStep !== 0) {
      if (pointInRect(x, y, this.confirmOkBtn)) {
        void this.onConfirmOk();
      } else if (pointInRect(x, y, this.confirmCancelBtn)) {
        this.confirmStep = 0;
        this.render();
      }
      return;
    }

    if (pointInRect(x, y, this.backBtn)) {
      this.onBack();
    } else if (pointInRect(x, y, this.guideBtn)) {
      showScene(new OnboardingScene(() => showScene(new SettingsScene(this.onBack))));
    } else if (pointInRect(x, y, this.privacyBtn)) {
      showScene(new PrivacyScene(() => showScene(new SettingsScene(this.onBack))));
    } else if (pointInRect(x, y, this.testBtn)) {
      void this.testLocation();
    } else if (pointInRect(x, y, this.deleteBtn)) {
      this.confirmStep = 1;
      this.render();
    }
  }

  private renderConfirm(w: number, h: number): void {
    const ctx = getCtx();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, w, h);

    const boxW = w - 60;
    const boxH = this.confirmStep === 1 ? 300 : 210;
    const bx = (w - boxW) / 2;
    const by = (h - boxH) / 2;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(bx, by, boxW, boxH);

    if (this.confirmStep === 1) {
      drawText("注销并删除数据", w / 2, by + 34, 20, "#333333");
      drawWrapped(
        "注销后会立即删除：你的打点记录、去过的格子、游戏进度。你名下的格子会变成无主。此操作不能撤销。",
        bx + 20,
        by + 70,
        boxW - 40,
        26,
        16,
        "#333333",
      );
      this.confirmOkBtn = drawButton(w / 2 - 110, by + 180, 220, 48, "继续", true);
      this.confirmCancelBtn = drawButton(w / 2 - 110, by + 240, 220, 48, "取消", false);
    } else {
      drawText("确定要注销吗？", w / 2, by + 40, 18, "#333333");
      this.confirmOkBtn = drawRedButton(w / 2 - 110, by + 90, 220, 48, "确定注销");
      this.confirmCancelBtn = drawButton(w / 2 - 110, by + 150, 220, 48, "取消", false);
    }
  }

  private async onConfirmOk(): Promise<void> {
    if (this.confirmStep === 1) {
      this.confirmStep = 2;
      this.render();
      return;
    }

    this.confirmStep = 0;
    this.deleteBusy = true;
    this.deleteError = "";
    this.render();
    try {
      await request("/v1/account/delete", { confirm: true });
      clearToken();
      tt.showToast({ title: "已注销", icon: "none" });
      void startAppFlow();
    } catch (error) {
      this.deleteError = error instanceof Error ? error.message : "注销失败，请稍后再试";
      this.deleteBusy = false;
      this.render();
    }
  }

  private async testLocation(): Promise<void> {
    this.testBusy = true;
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
    this.testBusy = false;
    this.render();
  }
}

function drawRedButton(x: number, y: number, w: number, h: number, label: string): Rect {
  const ctx = getCtx();
  ctx.fillStyle = "#e64340";
  ctx.fillRect(x, y, w, h);
  drawText(label, x + w / 2, y + h / 2, 18, "#ffffff");
  return { x, y, w, h };
}
