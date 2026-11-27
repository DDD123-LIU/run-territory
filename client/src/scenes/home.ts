// 就绪页：测试定位、重看引导、隐私政策。
import { readLocationOnce } from "../location";
import {
  clearScreen,
  drawButton,
  drawText,
  drawWrapped,
  getHeight,
  getWidth,
  pointInRect,
  showScene,
  type Rect,
  type Scene,
} from "../ui";
import { OnboardingScene } from "./onboarding";
import { PrivacyScene } from "./privacy";

export class HomeScene implements Scene {
  private testBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private reviewBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private privacyBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private statusText = "";
  private busy = false;

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();

    drawText("准备就绪", w / 2, 90, 22, "#333333");

    this.testBtn = drawButton(w / 2 - 100, 180, 200, 52, "测试定位", true);
    this.reviewBtn = drawButton(w / 2 - 100, 250, 200, 46, "重看引导", false);
    this.privacyBtn = drawButton(w / 2 - 100, 310, 200, 46, "隐私政策", false);

    if (this.statusText !== "") {
      drawWrapped(this.statusText, 24, 380, w - 48, 24, 15, "#333333");
    }

    drawText("出门打点请注意交通安全，不要边走边看手机", w / 2, h - 30, 12, "#999999");
  }

  onTap(x: number, y: number): void {
    if (this.busy) return;
    if (pointInRect(x, y, this.testBtn)) {
      void this.testLocation();
    } else if (pointInRect(x, y, this.reviewBtn)) {
      showScene(new OnboardingScene(() => showScene(new HomeScene())));
    } else if (pointInRect(x, y, this.privacyBtn)) {
      showScene(new PrivacyScene(() => showScene(new HomeScene())));
    }
  }

  private async testLocation(): Promise<void> {
    this.busy = true;
    this.statusText = "正在定位…";
    this.render();
    const start = Date.now();
    try {
      const reading = await readLocationOnce();
      const elapsed = Date.now() - start;
      const speedText =
        Number.isFinite(reading.speed) && reading.speed >= 0
          ? `${Math.round(reading.speed * 10) / 10} 米/秒`
          : "未知";
      this.statusText = `精度 ${Math.round(reading.accuracy)} 米，速度 ${speedText}，耗时 ${elapsed} 毫秒`;
    } catch (error) {
      this.statusText = error instanceof Error ? error.message : "定位失败，请走到开阔处再试";
    }
    this.busy = false;
    this.render();
  }
}
