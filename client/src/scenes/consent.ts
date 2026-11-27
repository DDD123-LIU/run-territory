// 定位说明与单独同意。
import { withAuthRetry } from "../auth";
import { LOCATION_NOTICE, PRIVACY_VERSION } from "../legal/privacy";
import { setConsentGranted } from "../location";
import { request } from "../net";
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
import { HomeScene } from "./home";
import { PrivacyScene } from "./privacy";
import { RulesOnlyScene } from "./rules-only";

export class ConsentScene implements Scene {
  private noticeLink: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private agreeBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private disagreeBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private errorMessage = "";
  private busy = false;

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();
    drawText("使用位置信息说明", w / 2, 70, 22, "#333333");
    drawWrapped(LOCATION_NOTICE, 24, 120, w - 48, 26, 16, "#333333");

    this.noticeLink = { x: w / 2 - 110, y: h - 252, w: 220, h: 40 };
    drawText("查看完整隐私政策", w / 2, h - 232, 16, "#3478f6");

    this.agreeBtn = drawButton(w / 2 - 100, h - 190, 200, 48, "同意并继续", true);
    this.disagreeBtn = drawButton(w / 2 - 100, h - 130, 200, 48, "不同意", false);

    if (this.errorMessage !== "") {
      drawText(this.errorMessage, w / 2, h - 70, 14, "#e64340");
    }
  }

  onTap(x: number, y: number): void {
    if (this.busy) return;
    if (pointInRect(x, y, this.agreeBtn)) {
      void this.agree();
    } else if (pointInRect(x, y, this.disagreeBtn)) {
      showScene(new RulesOnlyScene(() => showScene(new ConsentScene())));
    } else if (pointInRect(x, y, this.noticeLink)) {
      showScene(new PrivacyScene(() => showScene(new ConsentScene())));
    }
  }

  private async agree(): Promise<void> {
    this.busy = true;
    this.errorMessage = "";
    this.render();
    try {
      await withAuthRetry(() => request("/v1/consent", { version: PRIVACY_VERSION }));
      setConsentGranted(true);
      showScene(new HomeScene());
    } catch (error) {
      this.errorMessage = error instanceof Error ? error.message : "操作失败";
      this.busy = false;
      this.render();
    }
  }
}
