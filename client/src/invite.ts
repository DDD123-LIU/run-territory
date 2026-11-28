// 邀请码：从分享卡 query 读取并暂存，同一次运行每个码只处理一次。
const INVITE_PATTERN = /^[A-Za-z0-9]{16}$/;

let pendingInvite: string | null = null;
const handledInvites = new Set<string>();

/** 从 query 中读取 room 邀请码；不是 16 位字母数字则返回 null。 */
export function readInviteFromQuery(query: unknown): string | null {
  if (typeof query !== "object" || query === null) return null;
  const room = (query as Record<string, unknown>).room;
  if (typeof room !== "string") return null;
  if (!INVITE_PATTERN.test(room)) return null;
  return room;
}

/** 读到有效且未处理过的码就存入待处理。 */
export function capturePendingInvite(query: unknown): void {
  const code = readInviteFromQuery(query);
  if (code !== null && !handledInvites.has(code)) {
    pendingInvite = code;
  }
}

/** 是否有待处理的邀请码（不取出）。 */
export function hasPendingInvite(): boolean {
  return pendingInvite !== null;
}

/** 取出并清空待处理码，同时记入已处理，防止每次 onShow 重复加入。 */
export function takePendingInvite(): string | null {
  if (pendingInvite === null) return null;
  const code = pendingInvite;
  pendingInvite = null;
  handledInvites.add(code);
  return code;
}
