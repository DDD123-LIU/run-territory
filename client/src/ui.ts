// 极简 Canvas 2D 界面工具：清屏、文字、按钮、命中检测、场景切换与滚动分发。

export interface Scene {
  render(): void;
  onTap(x: number, y: number): void;
  onScroll?(dy: number): void;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

let canvas: {
  width: number;
  height: number;
  getContext(contextId: "2d"): CanvasRenderingContext2D;
};
let ctx: CanvasRenderingContext2D;
let width = 0;
let height = 0;
let pixelRatio = 1;

let currentScene: Scene | null = null;
let touchStartY = 0;
let touchLastY = 0;
let touchMoved = false;

export function initUI(): void {
  const sys = tt.getSystemInfoSync();
  width = sys.windowWidth;
  height = sys.windowHeight;
  pixelRatio = sys.pixelRatio;
  canvas = tt.createCanvas();
  canvas.width = Math.floor(width * pixelRatio);
  canvas.height = Math.floor(height * pixelRatio);
  ctx = canvas.getContext("2d");
  // 用逻辑像素坐标作画。
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

  tt.onTouchStart((event) => {
    const touch = event.changedTouches[0] || event.touches[0];
    if (!touch) return;
    touchStartY = touch.clientY;
    touchLastY = touch.clientY;
    touchMoved = false;
  });

  tt.onTouchMove((event) => {
    const touch = event.touches[0] || event.changedTouches[0];
    if (!touch || !currentScene) return;
    const y = touch.clientY;
    if (Math.abs(y - touchStartY) > 6) touchMoved = true;
    if (currentScene.onScroll) currentScene.onScroll(y - touchLastY);
    touchLastY = y;
  });

  tt.onTouchEnd((event) => {
    const touch = event.changedTouches[0] || event.touches[0];
    if (!touch || !currentScene) return;
    if (!touchMoved) currentScene.onTap(touch.clientX, touch.clientY);
  });
}

export function getWidth(): number {
  return width;
}

export function getHeight(): number {
  return height;
}

export function getCtx(): CanvasRenderingContext2D {
  return ctx;
}

export function getCurrentScene(): Scene | null {
  return currentScene;
}

export function showScene(scene: Scene): void {
  currentScene = scene;
  scene.render();
}

export function clearScreen(): void {
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
}

export function drawText(
  text: string,
  x: number,
  y: number,
  fontSize: number,
  color: string,
  align: "left" | "center" | "right" = "center",
): void {
  ctx.font = `${fontSize}px sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}

export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  ctx.font = `${fontSize}px sans-serif`;
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph === "") {
      lines.push("");
      continue;
    }
    let line = "";
    for (const ch of paragraph) {
      const candidate = line + ch;
      if (ctx.measureText(candidate).width > maxWidth && line !== "") {
        lines.push(line);
        line = ch;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function drawTextLines(
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
  fontSize: number,
  color: string,
): void {
  ctx.font = `${fontSize}px sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== "") {
      ctx.fillText(lines[i], x, y + i * lineHeight);
    }
  }
}

export function drawWrapped(
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  fontSize: number,
  color: string,
): number {
  const lines = wrapText(text, maxWidth, fontSize);
  drawTextLines(lines, x, y, lineHeight, fontSize, color);
  return lines.length * lineHeight;
}

export function drawButton(
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  primary = true,
): Rect {
  const radius = Math.min(12, h / 2);
  ctx.beginPath();
  roundRectPath(x, y, w, h, radius);
  if (primary) {
    ctx.fillStyle = "#3478f6";
    ctx.fill();
  } else {
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#cccccc";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  drawText(label, x + w / 2, y + h / 2, 18, primary ? "#ffffff" : "#333333");
  return { x, y, w, h };
}

export function pointInRect(x: number, y: number, rect: Rect): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

function roundRectPath(x: number, y: number, w: number, h: number, r: number): void {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}
