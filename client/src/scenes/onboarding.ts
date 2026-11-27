// 新手引导：3 屏，每屏一个简单图形 + 一句话。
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

interface ScreenSpec {
  text: string;
  draw: (ctx: CanvasRenderingContext2D, cx: number, cy: number) => void;
}

const SCREENS: ScreenSpec[] = [
  { text: "走到路口，解锁手机打一个点", draw: drawCrossAndDot },
  { text: "锁屏，走到下一个路口再打一个", draw: drawTwoDots },
  { text: "回到起点附近，圈里的格子就归你", draw: drawLoopAndHexagons },
];

export class OnboardingScene implements Scene {
  private index = 0;
  private skipBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private nextBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(private onFinish: () => void) {}

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();

    this.skipBtn = { x: w - 76, y: 24, w: 60, h: 40 };
    drawText("跳过", w - 46, 44, 16, "#999999");

    SCREENS[this.index].draw(getCtx(), w / 2, h * 0.36);

    drawText(SCREENS[this.index].text, w / 2, h * 0.6, 16, "#333333");

    this.drawDots(w, h * 0.66);

    const label = this.index === SCREENS.length - 1 ? "开始" : "下一步";
    this.nextBtn = drawButton(w / 2 - 100, h - 130, 200, 48, label, true);
  }

  private drawDots(w: number, y: number): void {
    const ctx = getCtx();
    for (let i = 0; i < SCREENS.length; i++) {
      ctx.beginPath();
      ctx.arc(w / 2 + (i - 1) * 24, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = i === this.index ? "#3478f6" : "#dddddd";
      ctx.fill();
    }
  }

  onTap(x: number, y: number): void {
    if (pointInRect(x, y, this.skipBtn)) {
      this.finish();
    } else if (pointInRect(x, y, this.nextBtn)) {
      if (this.index === SCREENS.length - 1) {
        this.finish();
      } else {
        this.index += 1;
        this.render();
      }
    }
  }

  private finish(): void {
    tt.setStorageSync("onboardingShown", true);
    this.onFinish();
  }
}

function drawCrossAndDot(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.strokeStyle = "#999999";
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 70, cy);
  ctx.lineTo(cx + 70, cy);
  ctx.moveTo(cx, cy - 70);
  ctx.lineTo(cx, cy + 70);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx + 24, cy + 24, 12, 0, Math.PI * 2);
  ctx.fillStyle = "#3478f6";
  ctx.fill();
}

function drawTwoDots(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.strokeStyle = "#999999";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 70, cy);
  ctx.lineTo(cx + 70, cy);
  ctx.stroke();

  dot(ctx, cx - 70, cy, "#3478f6");
  dot(ctx, cx + 70, cy, "#3478f6");
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, 12, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawLoopAndHexagons(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  const r = 60;
  const points = [0, 1, 2, 3].map((i) => {
    const angle = -Math.PI / 2 + (i * Math.PI) / 2;
    return { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r };
  });

  ctx.strokeStyle = "#999999";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
  ctx.stroke();

  hexagon(ctx, cx, cy - 14, 14, "#3478f6");
  hexagon(ctx, cx - 18, cy + 12, 14, "#7ab7ff");
  hexagon(ctx, cx + 18, cy + 12, 14, "#b3d4ff");
}

function hexagon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 3;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}
