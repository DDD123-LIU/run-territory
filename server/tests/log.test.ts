import { describe, expect, it } from "vitest";
import pino, { type LoggerOptions } from "pino";

import { createLogger, redact } from "../src/log.js";

const HIDDEN = "[已隐藏]";

describe("redact", () => {
  it("嵌套对象里的坐标被隐藏", () => {
    const input = {
      run: { origin: { lat: 39.9, lng: 116.4 }, note: "ok" },
    };

    const out = redact(input);

    expect(out.run.origin).toEqual({ lat: HIDDEN, lng: HIDDEN });
    expect(out.run.note).toBe("ok");
  });

  it("数组里的坐标被隐藏", () => {
    const input = {
      track: [{ latitude: 39.9, longitude: 116.4 }, { lat: 39.91, lng: 116.41 }],
    };

    const out = redact(input);

    expect(out.track).toEqual([
      { latitude: HIDDEN, longitude: HIDDEN },
      { lat: HIDDEN, lng: HIDDEN },
    ]);
  });

  it("points 整段被隐藏", () => {
    const input = { points: [{ lat: 39.9, lng: 116.4 }] };

    expect(redact(input).points).toBe(HIDDEN);
  });

  it("大写键名（Authorization）也被隐藏", () => {
    const input = { Authorization: "Bearer abc", Token: "t", SECRET: "s" };

    const out = redact(input);

    expect(out.Authorization).toBe(HIDDEN);
    expect(out.Token).toBe(HIDDEN);
    expect(out.SECRET).toBe(HIDDEN);
  });

  it("不修改原对象", () => {
    const input = {
      origin_lat: 39.9,
      origin_lng: 116.4,
      nested: { lat: 39.9 },
      list: [{ lng: 116.4 }],
    };
    const snapshot = JSON.parse(JSON.stringify(input)) as typeof input;

    const out = redact(input);

    expect(input).toEqual(snapshot);
    expect(out).not.toBe(input);
    expect(out.nested).not.toBe(input.nested);
  });
});

describe("createLogger", () => {
  it("每条日志输出前自动 redact", () => {
    let output = "";
    const logger = pino(
      createLogger() as unknown as LoggerOptions,
      {
        write(message: string) {
          output += message;
        },
      },
    );

    logger.info({ lat: 1, lng: 2 }, "x");

    expect(output).not.toContain('"lat":1');
    expect(output).not.toContain('"lng":2');
    expect(output).toContain(HIDDEN);
  });
});
