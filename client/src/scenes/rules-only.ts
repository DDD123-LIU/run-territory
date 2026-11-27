// 只看玩法：三句玩法说明 + 交通安全提示。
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

const RULES = [
  "走到路口，解锁手机打一个点",
  "锁屏，走到下一个路口再打一个",
  "回到起点附近，圈里的格子就归你",
];

export class RulesOnlyScene implements Scene {
  private startBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(private onStart: () => void) {}

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();
    drawText("玩法说明", w / 2, 80, 22, "#333333");

    drawWrapped(
      RULES.map((text, i) => `${i + 1}. ${text}`).join("\n"),
      32,
      140,
      w - 64,
      36,
      16,
      "#333333",
    );

    drawWrapped("出门打点请注意交通安全，不要边走边看手机", 32, h - 190, w - 64, 24, 14, "#666666");

    this.startBtn = drawButton(w / 2 - 100, h - 140, 200, 48, "我想开始玩", true);
  }

  onTap(x: number, y: number): void {
    if (pointInRect(x, y, this.startBtn)) {
      this.onStart();
    }
  }
}
