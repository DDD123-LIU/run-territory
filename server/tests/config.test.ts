import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  loadRules,
  MISSING_RULES_MESSAGE,
  RULES_NUMBER_KEYS,
  type RulesConfig,
} from "../src/config.js";

const RULES_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/rules.test.json",
);

/** 读 fixture 原始值，测试里不写死阈值数字 */
function readFixture(): Record<string, unknown> {
  return JSON.parse(readFileSync(RULES_FIXTURE, "utf8")) as Record<
    string,
    unknown
  >;
}

/** 把对象写成临时配置文件，返回路径 */
function writeTempRules(value: Record<string, unknown>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "rules-"));
  const file = path.join(dir, "rules.json");
  writeFileSync(file, JSON.stringify(value), "utf8");
  return file;
}

describe("loadRules", () => {
  it("能加载 fixture，且每个键都是大于 0 的数字", () => {
    const loaded = loadRules(RULES_FIXTURE);
    const raw = readFixture();

    for (const key of RULES_NUMBER_KEYS) {
      const value: number = (loaded as RulesConfig)[key];
      expect(typeof value).toBe("number");
      expect(value).toBeGreaterThan(0);
      expect(value).toBe(raw[key]);
    }
  });

  it("忽略 _说明 这类注释键", () => {
    const raw = { ...readFixture(), _说明: "仅注释，不参与校验" };

    expect(() => loadRules(writeTempRules(raw))).not.toThrow();
  });

  it("缺少键时报错并点名该键", () => {
    const raw = readFixture();
    const missingKey = RULES_NUMBER_KEYS[0];
    delete raw[missingKey];

    expect(() => loadRules(writeTempRules(raw))).toThrow(new RegExp(missingKey));
  });

  it("值为 0 时报错并点名该键", () => {
    const raw = readFixture();
    const key = RULES_NUMBER_KEYS[1];
    raw[key] = 0;

    expect(() => loadRules(writeTempRules(raw))).toThrow(new RegExp(key));
  });

  it("值为字符串时报错并点名该键", () => {
    const raw = readFixture();
    const key = RULES_NUMBER_KEYS[2];
    raw[key] = String(raw[key]);

    expect(() => loadRules(writeTempRules(raw))).toThrow(new RegExp(key));
  });

  it("文件不存在时给出明确提示", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "rules-")), "nope.json");

    expect(() => loadRules(file)).toThrow(MISSING_RULES_MESSAGE);
  });
});
