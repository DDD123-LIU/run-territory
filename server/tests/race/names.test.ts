import { describe, expect, it } from "vitest";

import {
  aiDisplayName,
  generateDefaultName,
  roomTitle,
  validateDisplayName,
} from "../../src/race/names.js";

describe("validateDisplayName", () => {
  it("1 个码点、12 个码点通过；0 个、13 个拒绝（emoji 按码点计数）", () => {
    expect(validateDisplayName("跑")).toBe("跑");
    expect(validateDisplayName("跑".repeat(12))).toBe("跑".repeat(12));
    expect(validateDisplayName("😀")).toBe("😀");

    expect(validateDisplayName("")).toBeNull();
    expect(validateDisplayName("跑".repeat(13))).toBeNull();
    expect(validateDisplayName("😀".repeat(13))).toBeNull();
  });

  it("去首尾空白；含 AI/机器人/控制字符/非字符串都拒绝", () => {
    expect(validateDisplayName("  小明  ")).toBe("小明");
    expect(validateDisplayName("Ai跑者")).toBeNull();
    expect(validateDisplayName("x ai")).toBeNull();
    expect(validateDisplayName("我是机器人")).toBeNull();
    expect(validateDisplayName("含\n换行")).toBeNull();
    expect(validateDisplayName(123)).toBeNull();
  });

  it("全角字母先规范化，零宽/方向控制符等格式字符被拒绝", () => {
    expect(validateDisplayName("ＡＩ 陪跑·普通")).toBeNull();
    expect(validateDisplayName("Ａｉ")).toBeNull();
    expect(validateDisplayName("A\u200bI")).toBeNull();
    expect(validateDisplayName("\u202eIA")).toBeNull();
    expect(validateDisplayName("小明\u2066")).toBeNull();
    expect(validateDisplayName("ＴＯＭ")).toBe("TOM");
  });
});

describe("generateDefaultName", () => {
  it("200 次都以跑者·开头、长度 7 个码点、都通过校验", () => {
    for (let i = 0; i < 200; i++) {
      const name = generateDefaultName();
      expect(name.startsWith("跑者·")).toBe(true);
      expect([...name].length).toBe(7);
      expect(validateDisplayName(name)).toBe(name);
    }
  });
});

describe("aiDisplayName / roomTitle", () => {
  it("AI 陪跑与房间标题按难度与 ordinal 生成", () => {
    expect(aiDisplayName("normal", 1)).toBe("AI 陪跑·普通");
    expect(aiDisplayName("normal", 2)).toBe("AI 陪跑·普通 2");

    expect(roomTitle("小明", 1)).toBe("小明的周赛");
    expect(roomTitle("小明", 2)).toBe("小明的周赛 2");
  });
});
