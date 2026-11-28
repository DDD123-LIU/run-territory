import { describe, expect, it } from "vitest";

import {
  checkText,
  code2session,
  resetTokenCacheForTest,
} from "../src/douyin.js";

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

/** 假 fetch：token 接口成功返回，检测接口返回给定响应体 */
function checkFetchFor(detectBody: unknown): typeof fetch {
  return (async (url: string | URL | Request) => {
    const target = String(url);
    if (target.includes("/apps/v2/token")) {
      return jsonResponse({
        err_no: 0,
        err_tips: "success",
        data: { access_token: "tok", expires_in: 7200 },
      });
    }
    return jsonResponse(detectBody);
  }) as typeof fetch;
}

describe("checkText", () => {
  it("首次先取 token 再检测；有效期内复用；过期前 4 分钟重取", async () => {
    resetTokenCacheForTest();

    let tokenCalls = 0;
    let detectCalls = 0;
    let now = 0;

    const fetchImpl = (async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("/apps/v2/token")) {
        tokenCalls += 1;
        return jsonResponse({
          err_no: 0,
          err_tips: "success",
          data: { access_token: "tok", expires_in: 7200 },
        });
      }
      detectCalls += 1;
      return jsonResponse({ data: [{ predicts: [{ prob: 0 }] }] });
    }) as typeof fetch;

    const options = () => ({
      appid: APPID,
      secret: SECRET,
      fetchImpl,
      now: () => now,
    });

    expect(await checkText("名字", options())).toBe("pass");
    expect(tokenCalls).toBe(1);
    expect(detectCalls).toBe(1);

    expect(await checkText("名字", options())).toBe("pass");
    expect(tokenCalls).toBe(1);
    expect(detectCalls).toBe(2);

    // 推进到过期前 4 分钟：仍在缓存内
    now = (7200 - 300 - 1) * 1000;
    expect(await checkText("名字", options())).toBe("pass");
    expect(tokenCalls).toBe(1);

    // 到达过期前 4 分钟：重取
    now = (7200 - 300) * 1000;
    expect(await checkText("名字", options())).toBe("pass");
    expect(tokenCalls).toBe(2);
  });

  it("predicts [{prob:0}] pass；[{prob:1}]、[{prob:0,hit:true}] reject", async () => {
    resetTokenCacheForTest();
    expect(
      await checkText("名字", {
        appid: APPID,
        secret: SECRET,
        fetchImpl: checkFetchFor({ data: [{ predicts: [{ prob: 0 }] }] }),
        now: () => 0,
      }),
    ).toBe("pass");

    resetTokenCacheForTest();
    expect(
      await checkText("名字", {
        appid: APPID,
        secret: SECRET,
        fetchImpl: checkFetchFor({ data: [{ predicts: [{ prob: 1 }] }] }),
        now: () => 0,
      }),
    ).toBe("reject");

    resetTokenCacheForTest();
    expect(
      await checkText("名字", {
        appid: APPID,
        secret: SECRET,
        fetchImpl: checkFetchFor({
          data: [{ predicts: [{ prob: 0, hit: true }] }],
        }),
        now: () => 0,
      }),
    ).toBe("reject");
  });

  it("检测返回 { code: 401 } 重取 token 重试一次；连续两次 401 抛错", async () => {
    // 第一次检测 401，重试后成功
    resetTokenCacheForTest();
    let tokenCalls = 0;
    let detectCalls = 0;
    const fetchImpl = (async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("/apps/v2/token")) {
        tokenCalls += 1;
        return jsonResponse({
          err_no: 0,
          err_tips: "success",
          data: { access_token: `tok-${tokenCalls}`, expires_in: 7200 },
        });
      }
      detectCalls += 1;
      if (detectCalls === 1) {
        return jsonResponse({ code: 401 });
      }
      return jsonResponse({ data: [{ predicts: [{ prob: 0 }] }] });
    }) as typeof fetch;

    expect(
      await checkText("名字", {
        appid: APPID,
        secret: SECRET,
        fetchImpl,
        now: () => 0,
      }),
    ).toBe("pass");
    expect(tokenCalls).toBe(2);
    expect(detectCalls).toBe(2);

    // 连续两次 401 抛错
    resetTokenCacheForTest();
    let always401TokenCalls = 0;
    const always401 = (async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("/apps/v2/token")) {
        always401TokenCalls += 1;
        return jsonResponse({
          err_no: 0,
          err_tips: "success",
          data: { access_token: "tok", expires_in: 7200 },
        });
      }
      return jsonResponse({ code: 401 });
    }) as typeof fetch;

    const error = await caught(
      checkText("名字", {
        appid: APPID,
        secret: SECRET,
        fetchImpl: always401,
        now: () => 0,
      }),
    );
    expect(error).toBeInstanceOf(Error);
    expect(always401TokenCalls).toBe(2);
  });

  it("网络错误、err_no 不为 0、data 缺失都抛错，错误信息不含 token/secret/文本", async () => {
    const secret = "SECRET_VALUE_XYZ";
    const text = "要检测的名字";

    // 网络错误（发生在取 token）
    resetTokenCacheForTest();
    const netError = await caught(
      checkText(text, {
        appid: APPID,
        secret,
        fetchImpl: (async () => {
          throw new Error(`fetch failed secret=${secret}`);
        }) as typeof fetch,
        now: () => 0,
      }),
    );
    expect(netError.message).not.toContain(secret);
    expect(netError.message).not.toContain(text);

    // err_no 不为 0
    resetTokenCacheForTest();
    const errNoError = await caught(
      checkText(text, {
        appid: APPID,
        secret,
        fetchImpl: (async () =>
          jsonResponse({ err_no: 1, err_tips: "fail" })) as typeof fetch,
        now: () => 0,
      }),
    );
    expect(errNoError.message).not.toContain(secret);
    expect(errNoError.message).not.toContain(text);

    // data 缺失
    resetTokenCacheForTest();
    const dataMissingError = await caught(
      checkText(text, {
        appid: APPID,
        secret,
        fetchImpl: checkFetchFor({}),
        now: () => 0,
      }),
    );
    expect(dataMissingError.message).not.toContain(secret);
    expect(dataMissingError.message).not.toContain(text);
  });
});
