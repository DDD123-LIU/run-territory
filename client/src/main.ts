import { cellToBoundary, latLngToCell } from "h3-js";

const CELL_SIZE = 200;

const canvas = tt.createCanvas();
const ctx = canvas.getContext("2d");

const cell = latLngToCell(39.9, 116.4, 10);
const boundary = cellToBoundary(cell);

const lats = boundary.map((point) => point[0]);
const lngs = boundary.map((point) => point[1]);
const minLat = Math.min(...lats);
const maxLat = Math.max(...lats);
const minLng = Math.min(...lngs);
const maxLng = Math.max(...lngs);
const spanLat = maxLat - minLat || 1e-12;
const spanLng = maxLng - minLng || 1e-12;

const centerX = canvas.width / 2;
const centerY = canvas.height / 2;

const screenPoints = boundary.map(([lat, lng]) => ({
  x: centerX + ((lng - (minLng + maxLng) / 2) / spanLng) * CELL_SIZE,
  y: centerY - ((lat - (minLat + maxLat) / 2) / spanLat) * CELL_SIZE,
}));

ctx.clearRect(0, 0, canvas.width, canvas.height);

ctx.lineWidth = 3;
ctx.strokeStyle = "#00e5ff";
ctx.beginPath();
screenPoints.forEach((point, index) => {
  if (index === 0) {
    ctx.moveTo(point.x, point.y);
  } else {
    ctx.lineTo(point.x, point.y);
  }
});
ctx.closePath();
ctx.stroke();

ctx.fillStyle = "#ffffff";
ctx.font = "16px sans-serif";
ctx.textAlign = "center";
ctx.fillText(cell, centerX, 60);
