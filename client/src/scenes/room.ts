// 房间页：榜单、邀请分享、房主重置链接/移除成员、退出房间。所有格子数与名次以服务端为准。
import { withAuthRetry } from "../auth";
import { ApiError, request } from "../net";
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

interface Entry {
  key: string | null;
  name: string;
  isAi: boolean;
  aiLevel: "easy" | "normal" | "hard" | null;
  count: number;
  rank: number;
  isMe: boolean;
  isOwner: boolean;
}

interface RoomDetail {
  id: number;
  title: string;
  isOwner: boolean;
  inviteCode: string;
  week: string;
  maxMembers: number;
  maxAis: number;
  entries: Entry[];
  lastWeek: unknown | null;
}

const ROW_H = 48;
const ROW_GAP = 6;

function confirmDialog(
  title: string,
  content: string,
  confirmText = "确定",
  cancelText = "取消",
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    tt.showModal({
      title,
      content,
      confirmText,
      cancelText,
      success: (res) => {
        resolve(res.confirm === true);
      },
    });
  });
}

export class RoomScene implements Scene {
  private loading = true;
  private error = "";
  private busy = false;
  private detail: RoomDetail | null = null;
  private notMember = false;
  private scrollY = 0;
  private listTop = 0;
  private listBottom = 0;
  private rows: { rect: Rect; entry: Entry }[] = [];

  private backBtn: Rect = { x: 16, y: 24, w: 60, h: 40 };
  private inviteBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private resetBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private leaveBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private retryBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private notMemberBackBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(
    private readonly roomId: number,
    private readonly onBack: () => void,
  ) {
    void this.load();
  }

  /** tt.onShow 时刷新房间详情。 */
  refresh(): void {
    void this.load();
  }

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();

    drawText("返回", 46, 44, 16, "#3478f6");
    this.backBtn = { x: 16, y: 24, w: 60, h: 40 };

    if (this.notMember) {
      drawText("你已不在这个房间", w / 2, h / 2 - 40, 18, "#333333");
      this.notMemberBackBtn = drawButton(w / 2 - 100, h / 2, 200, 48, "返回", true);
      return;
    }

    if (this.loading) {
      drawText("正在加载…", w / 2, h / 2, 16, "#666666");
      return;
    }

    if (this.error !== "") {
      drawText(this.error, w / 2, h / 2 - 30, 16, "#e64340");
      this.retryBtn = drawButton(w / 2 - 90, h / 2, 180, 48, "重试", true);
      return;
    }

    const detail = this.detail;
    if (detail === null) return;

    drawText(detail.title, w / 2, 44, 22, "#333333");
    drawText(`本周（${detail.week} 起）`, w / 2, 70, 12, "#999999");

    this.listTop = 96;
    this.listBottom = h - 200;
    this.drawLeaderboard(w, detail);

    this.inviteBtn = drawButton(20, h - 184, w - 40, 48, "邀请好友", true);
    if (detail.isOwner) {
      this.resetBtn = drawButton(20, h - 126, w - 40, 40, "重置链接", false);
    }
    this.leaveBtn = drawButton(20, h - 76, w - 40, 40, "退出房间", false);
  }

  onTap(x: number, y: number): void {
    if (pointInRect(x, y, this.backBtn)) {
      this.onBack();
      return;
    }
    if (this.busy) return;

    if (this.notMember) {
      if (pointInRect(x, y, this.notMemberBackBtn)) {
        this.onBack();
      }
      return;
    }
    if (this.loading || this.error !== "" || this.detail === null) {
      if (this.error !== "" && pointInRect(x, y, this.retryBtn)) {
        void this.load();
      }
      return;
    }

    if (pointInRect(x, y, this.inviteBtn)) {
      this.doInvite();
    } else if (this.detail.isOwner && pointInRect(x, y, this.resetBtn)) {
      void this.doReset();
    } else if (pointInRect(x, y, this.leaveBtn)) {
      void this.doLeave();
    } else {
      this.tapRow(x, y);
    }
  }

  onScroll(dy: number): void {
    if (this.loading || this.error !== "" || this.detail === null || this.detail.entries.length === 0) {
      return;
    }
    const total = this.detail.entries.length * (ROW_H + ROW_GAP) - ROW_GAP;
    const maxScroll = Math.max(0, total - (this.listBottom - this.listTop));
    this.scrollY = Math.max(0, Math.min(maxScroll, this.scrollY - dy));
    this.render();
  }

  private drawLeaderboard(w: number, detail: RoomDetail): void {
    const ctx = getCtx();
    this.rows = [];
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, this.listTop, w, this.listBottom - this.listTop);
    ctx.clip();
    for (let i = 0; i < detail.entries.length; i++) {
      const entry = detail.entries[i];
      const rowY = this.listTop + i * (ROW_H + ROW_GAP) - this.scrollY;
      if (rowY + ROW_H < this.listTop || rowY > this.listBottom) continue;

      ctx.fillStyle = entry.isMe ? "#e8f1ff" : "#f5f6f8";
      ctx.fillRect(20, rowY, w - 40, ROW_H);

      drawText(String(entry.rank), 32, rowY + ROW_H / 2, 14, "#666666", "left");

      let nameX = 64;
      if (entry.isAi) {
        drawText("AI", nameX, rowY + ROW_H / 2, 13, "#999999", "left");
        nameX += 28;
      }
      drawText(entry.name, nameX, rowY + ROW_H / 2, 15, entry.isMe ? "#1a6ee0" : "#333333", "left");
      if (entry.isOwner) {
        ctx.font = "15px sans-serif";
        const nameW = ctx.measureText(entry.name).width;
        drawText("房主", nameX + nameW + 8, rowY + ROW_H / 2, 12, "#e6a23c", "left");
      }

      drawText(`${entry.count} 格`, w - 32, rowY + ROW_H / 2, 14, "#666666", "right");
      this.rows.push({ rect: { x: 20, y: rowY, w: w - 40, h: ROW_H }, entry });
    }
    ctx.restore();
  }

  private tapRow(x: number, y: number): void {
    const detail = this.detail;
    if (detail === null) return;
    if (y < this.listTop || y > this.listBottom) return;
    for (const row of this.rows) {
      if (pointInRect(x, y, row.rect)) {
        const entry = row.entry;
        if (detail.isOwner && !entry.isMe && entry.key !== null) {
          void this.doRemove(entry);
        }
        return;
      }
    }
  }

  private doInvite(): void {
    const detail = this.detail;
    if (detail === null) return;
    // 必须在点击回调里同步调用，否则平台会报 21102。
    tt.shareAppMessage({
      title: `${detail.title}，一起比比这周走过的格子`,
      query: `room=${detail.inviteCode}`,
    });
  }

  private async doReset(): Promise<void> {
    if (this.busy || this.detail === null) return;
    const ok = await confirmDialog("重置链接", "重置后，之前发出的邀请链接都会失效。");
    if (!ok) return;
    this.busy = true;
    try {
      const data = await withAuthRetry(() =>
        request<{ inviteCode: string }>(`/v1/rooms/${this.roomId}/reset-invite`),
      );
      if (this.detail !== null) {
        this.detail.inviteCode = data.inviteCode;
      }
      tt.showToast({ title: "链接已重置", icon: "none" });
    } catch (error) {
      tt.showToast({ title: error instanceof Error ? error.message : "操作失败", icon: "none" });
    }
    this.busy = false;
    this.render();
  }

  private async doRemove(entry: Entry): Promise<void> {
    if (this.busy || this.detail === null || !this.detail.isOwner) return;
    const ok = await confirmDialog("移出成员", `把 ${entry.name} 移出房间？`);
    if (!ok) return;
    this.busy = true;
    try {
      await withAuthRetry(() => request(`/v1/rooms/${this.roomId}/remove`, { key: entry.key }));
      tt.showToast({ title: "已移出", icon: "none" });
      this.busy = false;
      await this.load();
    } catch (error) {
      tt.showToast({ title: error instanceof Error ? error.message : "操作失败", icon: "none" });
      this.busy = false;
      this.render();
    }
  }

  private async doLeave(): Promise<void> {
    if (this.busy || this.detail === null) return;
    const content = this.detail.isOwner
      ? "你是房主，退出后房主会交给最早加入的成员；没有其他成员时房间解散。"
      : "确定要退出这个房间吗？";
    const ok = await confirmDialog("退出房间", content);
    if (!ok) return;
    this.busy = true;
    try {
      await withAuthRetry(() => request(`/v1/rooms/${this.roomId}/leave`));
      tt.showToast({ title: "已退出", icon: "none" });
      this.onBack();
    } catch (error) {
      tt.showToast({ title: error instanceof Error ? error.message : "操作失败", icon: "none" });
      this.busy = false;
      this.render();
    }
  }

  private async load(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    if (this.detail === null) {
      this.loading = true;
      this.error = "";
    }
    this.render();
    try {
      const detail = await withAuthRetry(() =>
        request<RoomDetail>(`/v1/rooms/${this.roomId}`, undefined, "GET"),
      );
      this.detail = detail;
      this.notMember = false;
      this.error = "";
    } catch (error) {
      if (error instanceof ApiError && error.code === "not_member") {
        this.notMember = true;
        this.detail = null;
      } else if (this.detail === null) {
        this.error = error instanceof Error ? error.message : "加载失败，请稍后重试";
      }
    }
    this.loading = false;
    this.busy = false;
    this.render();
  }
}
