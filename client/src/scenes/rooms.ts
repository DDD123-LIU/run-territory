// 房间列表页：本周格子数、我的名字与改名、房间列表、建房。格子数与名次以服务端为准。
import { withAuthRetry } from "../auth";
import { promptText } from "../keyboard";
import { request } from "../net";
import {
  clearScreen,
  drawButton,
  drawText,
  drawWrapped,
  getCtx,
  getHeight,
  getWidth,
  pointInRect,
  showScene,
  type Rect,
  type Scene,
} from "../ui";
import { RoomScene } from "./room";

interface RoomSummary {
  id: number;
  title: string;
  memberCount: number;
  myRank: number;
  isOwner: boolean;
}

interface RoomsResponse {
  weekCount: number;
  maxRooms: number;
  rooms: RoomSummary[];
}

interface MeNameResponse {
  name: string;
}

interface RoomCreateResponse {
  room: { id: number };
}

const ROW_H = 56;
const ROW_GAP = 8;

export class RoomsScene implements Scene {
  private loading = true;
  private error = "";
  private busy = false;
  private weekCount = 0;
  private maxRooms = 0;
  private rooms: RoomSummary[] | null = null;
  private name = "";
  private scrollY = 0;
  private listTop = 0;
  private listBottom = 0;
  private rows: { rect: Rect; id: number }[] = [];

  private backBtn: Rect = { x: 16, y: 24, w: 60, h: 40 };
  private renameBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private createBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private retryBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(private readonly onBack: () => void) {
    void this.load();
  }

  /** tt.onShow 时刷新列表与名字。 */
  refresh(): void {
    void this.load();
  }

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();

    drawText("返回", 46, 44, 16, "#3478f6");
    drawText("周赛", w / 2, 44, 22, "#333333");
    this.backBtn = { x: 16, y: 24, w: 60, h: 40 };

    if (this.loading) {
      drawText("正在加载…", w / 2, h / 2, 16, "#666666");
      return;
    }

    if (this.error !== "") {
      drawText(this.error, w / 2, h / 2 - 30, 16, "#e64340");
      this.retryBtn = drawButton(w / 2 - 90, h / 2, 180, 48, "重试", true);
      return;
    }

    const rooms = this.rooms ?? [];

    drawText(`本周你去过 ${this.weekCount} 个不同格子`, w / 2, 110, 18, "#333333");
    drawText("北京时间周一 0:00 至周日 24:00 为一周", w / 2, 138, 12, "#999999");

    drawText(`我的名字：${this.name}`, 24, 174, 15, "#333333", "left");
    this.renameBtn = drawButton(w - 24 - 72, 158, 72, 32, "改名", false);

    this.listTop = 208;
    this.listBottom = h - 92;

    if (rooms.length === 0) {
      drawWrapped(
        "还没有房间。建一个房间，把邀请发给朋友，比比这周谁去过的格子多。",
        24,
        this.listTop + 20,
        w - 48,
        24,
        15,
        "#666666",
      );
    } else {
      this.drawRoomList(w, rooms);
    }

    const disabled = rooms.length >= this.maxRooms;
    if (disabled) {
      this.createBtn = drawDisabledButton(20, h - 76, w - 40, 56, "建一个房间");
      drawText(`最多同时在 ${this.maxRooms} 个房间`, w / 2, h - 16, 12, "#999999");
    } else {
      this.createBtn = drawButton(20, h - 76, w - 40, 56, "建一个房间", true);
    }
  }

  onTap(x: number, y: number): void {
    if (pointInRect(x, y, this.backBtn)) {
      this.onBack();
      return;
    }
    if (this.busy) return;

    if (this.loading) return;
    if (this.error !== "") {
      if (pointInRect(x, y, this.retryBtn)) {
        void this.load();
      }
      return;
    }

    if (pointInRect(x, y, this.renameBtn)) {
      void this.rename();
    } else if (pointInRect(x, y, this.createBtn)) {
      const rooms = this.rooms ?? [];
      if (rooms.length < this.maxRooms) {
        void this.createRoom();
      }
    } else {
      for (const row of this.rows) {
        if (pointInRect(x, y, row.rect)) {
          this.openRoom(row.id);
          return;
        }
      }
    }
  }

  onScroll(dy: number): void {
    if (this.loading || this.error !== "" || this.rooms === null || this.rooms.length === 0) {
      return;
    }
    const total = this.rooms.length * (ROW_H + ROW_GAP) - ROW_GAP;
    const maxScroll = Math.max(0, total - (this.listBottom - this.listTop));
    this.scrollY = Math.max(0, Math.min(maxScroll, this.scrollY - dy));
    this.render();
  }

  private drawRoomList(w: number, rooms: RoomSummary[]): void {
    const ctx = getCtx();
    this.rows = [];
    for (let i = 0; i < rooms.length; i++) {
      const room = rooms[i];
      const rowY = this.listTop + i * (ROW_H + ROW_GAP) - this.scrollY;
      if (rowY + ROW_H < this.listTop || rowY > this.listBottom) continue;

      ctx.fillStyle = "#f5f6f8";
      ctx.fillRect(20, rowY, w - 40, ROW_H);

      drawText(room.title, 32, rowY + 22, 16, "#333333", "left");
      drawText(`${room.memberCount} 人`, 32, rowY + 42, 12, "#999999", "left");
      drawText(`第 ${room.myRank} 名`, w - 32, rowY + ROW_H / 2, 14, "#333333", "right");
      if (room.isOwner) {
        drawText("房主", w - 32 - 70, rowY + 22, 12, "#e6a23c", "right");
      }

      this.rows.push({ rect: { x: 20, y: rowY, w: w - 40, h: ROW_H }, id: room.id });
    }
  }

  private openRoom(id: number): void {
    showScene(new RoomScene(id, () => showScene(new RoomsScene(this.onBack))));
  }

  private async rename(): Promise<void> {
    if (this.busy) return;
    const value = await promptText(this.name, 12);
    if (value === null) return;
    this.busy = true;
    try {
      const data = await withAuthRetry(() =>
        request<MeNameResponse>("/v1/me/name", { name: value }),
      );
      this.name = data.name;
      tt.showToast({ title: "已改名", icon: "none" });
    } catch (error) {
      tt.showToast({ title: error instanceof Error ? error.message : "改名失败", icon: "none" });
    }
    this.busy = false;
    this.render();
  }

  private async createRoom(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      const data = await withAuthRetry(() => request<RoomCreateResponse>("/v1/rooms"));
      this.busy = false;
      showScene(new RoomScene(data.room.id, () => showScene(new RoomsScene(this.onBack))));
    } catch (error) {
      tt.showToast({ title: error instanceof Error ? error.message : "建房失败", icon: "none" });
      this.busy = false;
      this.render();
    }
  }

  private async load(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    if (this.rooms === null) {
      this.loading = true;
      this.error = "";
    }
    this.render();
    try {
      const [roomsData, meData] = await Promise.all([
        withAuthRetry(() => request<RoomsResponse>("/v1/rooms", undefined, "GET")),
        withAuthRetry(() => request<MeNameResponse>("/v1/me/name", undefined, "GET")),
      ]);
      this.weekCount = roomsData.weekCount;
      this.maxRooms = roomsData.maxRooms;
      this.rooms = roomsData.rooms;
      this.name = meData.name;
      this.error = "";
    } catch (error) {
      if (this.rooms === null) {
        this.error = error instanceof Error ? error.message : "加载失败，请稍后重试";
      }
    }
    this.loading = false;
    this.busy = false;
    this.render();
  }
}

function drawDisabledButton(x: number, y: number, w: number, h: number, label: string): Rect {
  const ctx = getCtx();
  ctx.fillStyle = "#d8d8d8";
  ctx.fillRect(x, y, w, h);
  drawText(label, x + w / 2, y + h / 2, 18, "#888888");
  return { x, y, w, h };
}
