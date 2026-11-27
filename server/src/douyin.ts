/** 抖音小游戏 jscode2session 接口 */
const CODE2SESSION_URL =
  "https://minigame.zijieapi.com/mgplatform/api/apps/jscode2session";

/** 超时 5 秒 */
const TIMEOUT_MS = 5000;

/** 登录失败时对外统一使用的错误信息，绝不拼接请求 URL（URL 里有 secret） */
const LOGIN_FAILED = "Douyin登录失败";

export interface Code2SessionOptions {
  appid: string;
  secret: string;
  fetchImpl?: typeof fetch;
}

export interface DouyinIdentity {
  openid: string;
}

/** 抖音登录依赖的接口形状，便于测试注入假实现 */
export interface DouyinClient {
  code2session(
    code: string,
    options: Code2SessionOptions,
  ): Promise<DouyinIdentity>;
}

interface Code2SessionResponse {
  error?: number;
  openid?: string;
  errcode?: number;
  errmsg?: string;
}

/**
 * 用 tt.login 返回的 code 换取玩家 openid。
 * 只返回 { openid }；响应里的 session_key 直接丢弃，不保存、不返回、不记录。
 */
export async function code2session(
  code: string,
  { appid, secret, fetchImpl = fetch }: Code2SessionOptions,
): Promise<DouyinIdentity> {
  const url = new URL(CODE2SESSION_URL);
  url.searchParams.set("appid", appid);
  url.searchParams.set("secret", secret);
  url.searchParams.set("code", code);

  let body: Code2SessionResponse;

  try {
    const response = await fetchImpl(url.toString(), {
      method: "GET",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = (await response.json()) as Code2SessionResponse;
  } catch {
    // 网络错误/超时：不把 URL、secret 或原始错误带出去
    throw new Error(LOGIN_FAILED);
  }

  // 响应是扁平结构：error 为 0 表示成功；失败时只允许记录 errcode
  if (body.error !== 0) {
    throw new Error(`${LOGIN_FAILED}（errcode=${body.errcode ?? body.error ?? "unknown"}）`);
  }

  if (typeof body.openid !== "string" || body.openid === "") {
    throw new Error(LOGIN_FAILED);
  }

  return { openid: body.openid };
}
