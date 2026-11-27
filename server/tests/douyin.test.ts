import { describe, expect, it } from "vitest";

import { code2session } from "../src/douyin.js";

const APPID = "test-appid";
const SECRET = "test-secret-value-should-never-leak";
const OPENID = "openid-for-test";
const SESSION_KEY = "session-key-value-should-never-leak";

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function caught(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error("预期抛错，但没有抛");
}

describe("code2session", () => {
  it("成功时只返回 openid，丢弃 session_key", async () => {
    let requestedUrl = "";

    const result = await code2session("code-1", {
      appid: APPID,
      secret: SECRET,
      fetchImpl: (async (url: string | URL | Request) => {
        requestedUrl = String(url);
        return jsonResponse({
          error: 0,
          openid: OPENID,
          session_key: SESSION_KEY,
        });
      }) as typeof fetch,
    });

    expect(result).toEqual({ openid: OPENID });
    expect("session_key" in result).toBe(false);
    expect(requestedUrl).toContain(`code=code-1`);
    expect(requestedUrl).toContain(`appid=${APPID}`);
  });

  it("error=40018 时抛错", async () => {
    const error = await caught(
      code2session("bad-code", {
        appid: APPID,
        secret: SECRET,
        fetchImpl: (async () =>
          jsonResponse({
            error: 40018,
            errcode: 40018,
            errmsg: "bad code",
          })) as typeof fetch,
      }),
    );

    expect(error.message).toContain("Douyin登录失败");
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain(SESSION_KEY);
  });

  it("网络错误时抛出的错误信息不含 secret", async () => {
    const error = await caught(
      code2session("code-1", {
        appid: APPID,
        secret: SECRET,
        // 模拟底层错误里带了完整请求 URL
        fetchImpl: (async () => {
          throw new Error(
            `request failed: https://minigame.zijieapi.com/x?secret=${SECRET}`,
          );
        }) as typeof fetch,
      }),
    );

    expect(error.message).toContain("Douyin登录失败");
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain("http");
  });

  it("缺少 openid 时抛错", async () => {
    const error = await caught(
      code2session("code-1", {
        appid: APPID,
        secret: SECRET,
        fetchImpl: (async () =>
          jsonResponse({ error: 0, session_key: SESSION_KEY })) as typeof fetch,
      }),
    );

    expect(error.message).toContain("Douyin登录失败");
    expect(error.message).not.toContain(SESSION_KEY);
  });
});
