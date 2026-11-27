// 结算分享图：离屏画布生成标题、三个数字和抽象格子形状，不画地图、道路、地名、比例尺、正北、坐标、时间、昵称。
import { cellToBoundary, cellToLatLng } from "h3-js";
import type { ResultCell, RunResult } from "../scenes/result";
import { projectMeters } from "./hexmap";

const SHARE_WIDTH = 500;
const SHARE_HEIGHT = 400;
const SHAPE_TOP = 170;
const SHAPE_BOTTOM = 390;

/** 生成分享图并唤起分享；失败或用户取消时静默。 */
export async function shareResult(result: RunResult): Promise<void> {
  const drawable = result.cells.filter((c) => c.outcome !== "skipped_today");
  try {
    const canvas = tt.createCanvas();
    canvas.width = SHARE_WIDTH;
    canvas.height = SHARE_HEIGHT;
    const ctx = canvas.getContext("2d");

    // 白底
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, SHARE_WIDTH, SHARE_HEIGHT);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.font = "bold 32px sans-serif";
    ctx.fillStyle = "#222222";
    ctx.fillText("我出门走了一圈", SHARE_WIDTH / 2, 60);

    ctx.font = "24px sans-serif";
    ctx.fillStyle = "#2F80ED";
    ctx.fillText(
      `新占 ${result.captured} · 加固 ${result.reinforced} · 削弱 ${result.weakened}`,
      SHARE_WIDTH / 2,
      120,
    );

    if (drawable.length > 0) {
      drawAbstractCells(ctx, drawable);
    }

    const imageUrl = await toTempFilePath(canvas);
    tt.shareAppMessage({ title: "出门走一圈，圈到的地都归你", imageUrl });
  } catch {
    // 分享失败或用户取消：不提示。
  }
}

function toTempFilePath(canvas: DouyinCanvas): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    canvas.toTempFilePath({
      success: (res) => resolve(res.tempFilePath),
      fail: () => reject(new Error("toTempFilePath failed")),
    });
  });
}

/** 以格子中心平均位置为原点投影，整体随机旋转 60° 的整数倍，缩放到占满下半区，统一蓝色填充。 */
function drawAbstractCells(ctx: CanvasRenderingContext2D, cells: ResultCell[]): void {
  let latSum = 0;
  let lngSum = 0;
  for (const cell of cells) {
    const [lat, lng] = cellToLatLng(cell.id);
    latSum += lat;
    lngSum += lng;
  }
  const origin = { lat: latSum / cells.length, lng: lngSum / cells.length };

  const angle = ((Math.floor(Math.random() * 6) * 60) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const rotated: { x: number; y: number }[][] = [];
  for (const cell of cells) {
    const verts = cellToBoundary(cell.id).map(([lat, lng]) => {
      const m = projectMeters(origin, { lat, lng });
      return { x: cos * m.x - sin * m.y, y: sin * m.x + cos * m.y };
    });
    rotated.push(verts);
    for (const v of verts) {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
  }

  const boundsW = maxX - minX || 1;
  const boundsH = maxY - minY || 1;
  const availW = 420;
  const availH = SHAPE_BOTTOM - SHAPE_TOP;
  const scale = Math.min(availW / boundsW, availH / boundsH);
  const cx = SHARE_WIDTH / 2;
  const cy = (SHAPE_TOP + SHAPE_BOTTOM) / 2;

  ctx.fillStyle = "#2F80ED";
  ctx.strokeStyle = "#2F80ED";
  ctx.lineWidth = 1;
  for (const verts of rotated) {
    ctx.beginPath();
    ctx.moveTo(cx + verts[0].x * scale, cy + verts[0].y * scale);
    for (let i = 1; i < verts.length; i++) {
      ctx.lineTo(cx + verts[i].x * scale, cy + verts[i].y * scale);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
