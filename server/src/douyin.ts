/** 抖音小游戏 jscode2session 接口 */
const CODE2SESSION_URL =
  "https://minigame.zijieapi.com/mgplatform/api/apps/jscode2session";

/** 超时 5 秒 */
const TIMEOUT_MS = 5000;

/** 登录失败时对外统一使用的错误信息，绝不拼接请求 URL（URL 里有 secret） */
const LOGIN_FAILED = "Douyin登录失败";

/** 抖音文本内容安全检测相关地址 */
const TOKEN_URL =
  "https://minigame.zijieapi.com/mgplatform/api/apps/v2/token";
const ANTIDIRT_URL =
  "https://developer.toutiao.com/api/v2/tags/text/antidirt";

/** 检测失败时对外统一使用的错误信息，不含 token、secret 或用户文本 */
const TEXT_CHECK_FAILED = "文本检测失败";
const TEXT_CHECK_TOKEN_FAILED = "文本检测凭证获取失败";

export interface Code2SessionOptions {
  appid: string;
  secret: string;
  fetchImpl?: typeof fetch;
}

/** 文本检测依赖：now 用于缓存时间判断，测试注入可控时钟 */
export interface CheckTextOptions {
  appid: string;
  secret: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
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
  checkText(
    text: string,
    options: CheckTextOptions,
  ): Promise<"pass" | "reject">;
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

interface TokenResponse {
  err_no?: number;
  err_tips?: string;
  data?: {
    access_token?: string;
    expires_in?: number;
  };
}

interface AntidirtResponse {
  code?: number;
  data?: Array<{ predicts?: Array<{ prob?: number; hit?: boolean }> }>;
}

interface TokenCache {
  token: string;
  /** 到期时间（单调时钟毫秒）；到期前 5 分钟即视为过期 */
  expiresAt: number;
}

let tokenCache: TokenCache | null = null;

/** 检测接口返回 401 时抛出，供 checkText 清缓存并重试一次 */
class TokenExpiredError extends Error {}

/** 单调时钟只用来计算 token 缓存相对时长；测试注入 options.now */
const defaultNow = (): number => performance.now();

/** 测试专用：清空 token 缓存 */
export function resetTokenCacheForTest(): void {
  tokenCache = null;
}

async function getAccessToken(options: CheckTextOptions): Promise<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? defaultNow;

  if (tokenCache !== null && now() < tokenCache.expiresAt) {
    return tokenCache.token;
  }

  let body: TokenResponse;
  try {
    const response = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        appid: options.appid,
        secret: options.secret,
        grant_type: "client_credential",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = (await response.json()) as TokenResponse;
  } catch {
    throw new Error(TEXT_CHECK_TOKEN_FAILED);
  }

  const accessToken = body.data?.access_token;
  if (body.err_no !== 0 || typeof accessToken !== "string" || accessToken === "") {
    throw new Error(TEXT_CHECK_TOKEN_FAILED);
  }

  const expiresIn =
    typeof body.data?.expires_in === "number" ? body.data.expires_in : 7200;
  tokenCache = {
    token: accessToken,
    expiresAt: now() + Math.max(0, expiresIn - 300) * 1000,
  };

  return accessToken;
}

async function detect(
  text: string,
  token: string,
  options: CheckTextOptions,
): Promise<"pass" | "reject"> {
  const fetchImpl = options.fetchImpl ?? fetch;

  let body: AntidirtResponse;
  try {
    const response = await fetchImpl(ANTIDIRT_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Token": token,
      },
      body: JSON.stringify({ tasks: [{ content: text }] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = (await response.json()) as AntidirtResponse;
  } catch {
    throw new Error(TEXT_CHECK_FAILED);
  }

  if (typeof body.code === "number") {
    if (body.code === 401) {
      throw new TokenExpiredError();
    }
    if (body.code !== 0) {
      throw new Error(TEXT_CHECK_FAILED);
    }
  }

  const predicts = body.data?.[0]?.predicts;
  if (!Array.isArray(predicts)) {
    throw new Error(TEXT_CHECK_FAILED);
  }

  for (const item of predicts) {
    if (item.prob === 1 || item.hit === true) {
      return "reject";
    }
  }

  return "pass";
}

/**
 * 抖音文本内容安全检测：先取 access_token（带缓存），再检测。
 * 检测返回 code 401 时清缓存重取一次 token 再重试；仍失败抛错。
 */
export async function checkText(
  text: string,
  options: CheckTextOptions,
): Promise<"pass" | "reject"> {
  const token = await getAccessToken(options);

  try {
    return await detect(text, token, options);
  } catch (error) {
    if (error instanceof TokenExpiredError) {
      resetTokenCacheForTest();
      const retryToken = await getAccessToken(options);
      return await detect(text, retryToken, options);
    }
    throw error;
  }
}
