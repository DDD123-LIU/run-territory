import { randomInt } from "node:crypto";

/** 默认名随机字符集（不含易混淆的 0/1/I/O） */
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/**
 * 校验显示名：先 NFKC 规范化（全角字母/兼容字符归一，如 ＡＩ → AI），
 * 再去首尾空白，按 Unicode 码点长度 1–12；
 * 拒绝控制字符与格式字符（含零宽空格、方向控制符等）、
 * 拒绝 "ai"（不分大小写）或 "机器人"。
 * 通过返回规范化并去空白后的字符串，否则返回 null。
 */
export function validateDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }

  const normalized = raw.normalize("NFKC");
  const trimmed = normalized.trim();
  const length = [...trimmed].length;

  if (length < 1 || length > 12) {
    return null;
  }
  if (/[\p{Cc}\p{Cf}]/u.test(trimmed)) {
    return null;
  }
  if (/ai/i.test(trimmed) || trimmed.includes("机器人")) {
    return null;
  }

  return trimmed;
}

/** 生成默认显示名 "跑者·" + 4 个随机字符，若含 "AI" 则重新生成 */
export function generateDefaultName(): string {
  for (;;) {
    let name = "跑者·";
    for (let i = 0; i < 4; i++) {
      name += ALPHABET[randomInt(ALPHABET.length)];
    }

    if (validateDisplayName(name) !== null) {
      return name;
    }
  }
}

/** AI 陪跑显示名；ordinal ≥ 2 时追加序号 */
export function aiDisplayName(
  level: "easy" | "normal" | "hard",
  ordinal: number,
): string {
  const label = level === "easy" ? "简单" : level === "normal" ? "普通" : "困难";
  return `AI 陪跑·${label}${ordinal >= 2 ? ` ${ordinal}` : ""}`;
}

/** 房间标题；ordinal ≥ 2 时追加序号 */
export function roomTitle(ownerName: string, ordinal: number): string {
  return `${ownerName}的周赛${ordinal >= 2 ? ` ${ordinal}` : ""}`;
}
