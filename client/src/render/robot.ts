// 机器人图标：灰色圆角方形头 + 两个圆眼 + 头顶天线与小圆点。周赛榜所有 AI 行共用，便于和真人区分。
export function drawRobotIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
): void {
  const half = size / 2;
  const headRadius = size * 0.2;

  // 天线（控制在头高范围内，避免首行被裁切）
  ctx.strokeStyle = "#b0b6c0";
  ctx.lineWidth = Math.max(1, size * 0.06);
  ctx.beginPath();
  ctx.moveTo(x, y - half);
  ctx.lineTo(x, y - half - size * 0.12);
  ctx.stroke();

  // 天线顶部小圆点
  ctx.fillStyle = "#b0b6c0";
  ctx.beginPath();
  ctx.arc(x, y - half - size * 0.15, size * 0.05, 0, Math.PI * 2);
  ctx.fill();

  // 圆角方形头
  ctx.fillStyle = "#b0b6c0";
  ctx.beginPath();
  roundRectPath(ctx, x - half, y - half, size, size, headRadius);
  ctx.fill();

  // 两个圆眼（白底 + 深色眼珠）
  const eyeX = size * 0.2;
  const eyeY = -size * 0.06;
  const eyeR = size * 0.12;
  const pupilR = size * 0.05;
  for (const sign of [-1, 1]) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x + sign * eyeX, y + eyeY, eyeR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#333333";
    ctx.beginPath();
    ctx.arc(x + sign * eyeX, y + eyeY, pupilR, 0, Math.PI * 2);
    ctx.fill();
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}
