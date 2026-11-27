// 地图纯绘制：格子、玩家位置、比例尺、正北、图例。
// 不调用网络和定位，便于在局内画面复用。
import { cellToBoundary, cellToLatLng } from "h3-js";

/** 地球平均半径（米），与服务端 geo.ts 保持一致 */
const EARTH_RADIUS_METERS = 6371008.8;

const DEG_TO_RAD = Math.PI / 180;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MapCell {
  id: string;
  kind: "mine" | "other" | "wild";
  defense: number;
}

export interface DrawHexMapOptions {
  center: LatLng;
  cells: MapCell[];
  /** 像素 / 米 */
  scale: number;
  /** 地图视口宽度（逻辑像素） */
  width: number;
  /** 地图视口高度（逻辑像素） */
  height: number;
  /** 地图视口顶部 y */
  offsetY: number;
}

const CELL_COLORS: Record<MapCell["kind"], string> = {
  mine: "#2F80ED",
  other: "#EB5757",
  wild: "#27AE60",
};

/** 防御 1/2/3 对应的填充不透明度 */
const DEFENSE_ALPHA: Record<number, number> = {
  1: 0.35,
  2: 0.6,
  3: 0.85,
};

/**
 * 以 center 为原点的等距投影，返回相对米：x 向东、y 向北。
 * x = R·Δλ·cos φ0，y = R·Δφ（弧度）。
 */
export function projectMeters(center: LatLng, point: LatLng): { x: number; y: number } {
  const phi0 = center.lat * DEG_TO_RAD;
  const phi = point.lat * DEG_TO_RAD;
  const lambda0 = center.lng * DEG_TO_RAD;
  const lambda = point.lng * DEG_TO_RAD;
  return {
    x: EARTH_RADIUS_METERS * (lambda - lambda0) * Math.cos(phi0),
    y: EARTH_RADIUS_METERS * (phi - phi0),
  };
}

export function drawHexMap(ctx: CanvasRenderingContext2D, options: DrawHexMapOptions): void {
  const { center, cells, scale, width, height, offsetY } = options;
  const cx = width / 2;
  const cy = offsetY + height / 2;

  drawMapLegend(ctx, width);

  for (const cell of cells) {
    drawCell(ctx, cell, center, scale, cx, cy);
  }

  drawPlayer(ctx, cx, cy);
  drawScaleBar(ctx, scale, offsetY + height);
  drawNorth(ctx, width, offsetY);
}

/** 图例：顶部一行三个色块 + 文字 */
export function drawMapLegend(ctx: CanvasRenderingContext2D, width: number): void {
  const items = [
    { color: CELL_COLORS.mine, label: "我的" },
    { color: CELL_COLORS.other, label: "别人的" },
    { color: CELL_COLORS.wild, label: "野生" },
  ];

  const blockSize = 12;
  const gap = 6;
  const fontSize = 12;
  ctx.font = `${fontSize}px sans-serif`;

  const widths = items.map((it) => ctx.measureText(it.label).width);
  const total =
    items.reduce((sum, it, i) => sum + blockSize + gap + widths[i], 0) +
    (items.length - 1) * 14;

  let x = (width - total) / 2;
  const y = 14;
  ctx.textBaseline = "middle";

  for (let i = 0; i < items.length; i++) {
    ctx.fillStyle = items[i].color;
    ctx.fillRect(x, y, blockSize, blockSize);

    ctx.fillStyle = "#333333";
    ctx.textAlign = "left";
    ctx.fillText(items[i].label, x + blockSize + gap, y + blockSize / 2);

    x += blockSize + gap + widths[i] + 14;
  }
}

function drawCell(
  ctx: CanvasRenderingContext2D,
  cell: MapCell,
  center: LatLng,
  scale: number,
  cx: number,
  cy: number,
): void {
  const vertices = cellToBoundary(cell.id).map(([lat, lng]) => {
    const m = projectMeters(center, { lat, lng });
    return { x: cx + m.x * scale, y: cy - m.y * scale };
  });

  const color = CELL_COLORS[cell.kind];
  const alpha = DEFENSE_ALPHA[cell.defense] ?? 0.6;

  ctx.beginPath();
  ctx.moveTo(vertices[0].x, vertices[0].y);
  for (let i = 1; i < vertices.length; i++) {
    ctx.lineTo(vertices[i].x, vertices[i].y);
  }
  ctx.closePath();

  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();

  if (cell.kind === "wild") {
    const xs = vertices.map((v) => v.x);
    const cellWidthPx = Math.max(...xs) - Math.min(...xs);
    if (cellWidthPx >= 14) {
      const [lat, lng] = cellToLatLng(cell.id);
      const m = projectMeters(center, { lat, lng });
      ctx.fillStyle = "#ffffff";
      ctx.font = "12px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("野", cx + m.x * scale, cy - m.y * scale);
    }
  }
}

function drawPlayer(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, 8, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, 6, 0, Math.PI * 2);
  ctx.fillStyle = "#000000";
  ctx.fill();
}

function drawScaleBar(
  ctx: CanvasRenderingContext2D,
  scale: number,
  bottomY: number,
): void {
  const barLength = 100 * scale;
  const y = bottomY - 24;
  const x = 16;

  ctx.strokeStyle = "#333333";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + barLength, y);
  ctx.stroke();

  ctx.fillStyle = "#666666";
  ctx.font = "12px sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("100 米", x, y - 10);
}

function drawNorth(ctx: CanvasRenderingContext2D, width: number, offsetY: number): void {
  const x = width - 20;
  const y = offsetY + 24;

  ctx.strokeStyle = "#333333";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, y + 8);
  ctx.lineTo(x, y - 8);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x - 4, y - 2);
  ctx.lineTo(x, y - 8);
  ctx.lineTo(x + 4, y - 2);
  ctx.stroke();

  ctx.fillStyle = "#666666";
  ctx.font = "12px sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("北", x - 18, y);
}
