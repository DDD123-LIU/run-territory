// 隐私政策全文：可滚动，顶部返回。
import { PRIVACY_POLICY } from "../legal/privacy";
import {
  clearScreen,
  drawText,
  drawTextLines,
  getCtx,
  getHeight,
  getWidth,
  pointInRect,
  wrapText,
  type Rect,
  type Scene,
} from "../ui";

export class PrivacyScene implements Scene {
  private scrollY = 0;
  private backBtn: Rect = { x: 16, y: 24, w: 60, h: 40 };
  private contentHeight = 0;

  constructor(private onBack: () => void) {}

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();

    drawText("返回", 46, 44, 16, "#3478f6");

    const fontSize = 15;
    const lineHeight = 24;
    const top = 70;
    const lines = wrapText(PRIVACY_POLICY, w - 40, fontSize);
    this.contentHeight = lines.length * lineHeight;
    const maxScroll = Math.max(0, this.contentHeight - (h - top - 20));
    if (this.scrollY < -maxScroll) this.scrollY = -maxScroll;
    if (this.scrollY > 0) this.scrollY = 0;

    const ctx = getCtx();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top - 6, w, h - top + 6);
    ctx.clip();
    drawTextLines(lines, 20, top + this.scrollY, lineHeight, fontSize, "#333333");
    ctx.restore();
  }

  onTap(x: number, y: number): void {
    if (pointInRect(x, y, this.backBtn)) {
      this.onBack();
    }
  }

  onScroll(dy: number): void {
    this.scrollY += dy;
    this.render();
  }
}
