// 适龄提示：只在第一次打开时出现。
import {
  clearScreen,
  drawButton,
  drawText,
  drawWrapped,
  getHeight,
  getWidth,
  pointInRect,
  type Rect,
  type Scene,
} from "../ui";

export class AgeScene implements Scene {
  private btn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(private onProceed: () => void) {}

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();
    drawText("16+", w / 2, h * 0.3, 56, "#333333");
    drawWrapped("本游戏需要独自外出行走，适合 16 岁及以上用户", 24, h * 0.44, w - 48, 26, 16, "#666666");
    this.btn = drawButton(w / 2 - 100, h * 0.58, 200, 48, "我知道了", true);
  }

  onTap(x: number, y: number): void {
    if (pointInRect(x, y, this.btn)) {
      tt.setStorageSync("ageShown", true);
      this.onProceed();
    }
  }
}
