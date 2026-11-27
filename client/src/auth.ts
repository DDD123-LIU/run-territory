// 登录与令牌刷新：tt.login 换取 code，再用 code 向服务端换取 token。
import { ApiError, clearToken, request, setToken } from "./net";

export interface LoginResult {
  consented: boolean;
}

interface LoginResponse {
  token: string;
  consentVersion: string;
  consented: boolean;
}

export class TtLoginError extends Error {
  constructor() {
    super("请先登录抖音后再进入游戏");
    this.name = "TtLoginError";
  }
}

function ttLoginCode(): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    tt.login({
      success: (res) => {
        if (res.code) {
          resolve(res.code);
        } else {
          reject(new TtLoginError());
        }
      },
      fail: () => {
        reject(new TtLoginError());
      },
    });
  });
}

// 每次冷启动都重新登录一次，用服务端返回的最新 consented 判断是否要再弹定位说明。
export async function ensureLogin(): Promise<LoginResult> {
  const code = await ttLoginCode();
  const data = await request<LoginResponse>("/v1/auth/login", { code });
  setToken(data.token);
  return { consented: data.consented };
}

// 接口返回 unauthorized / account_deleted 时清除令牌并重新登录，再重试一次。
export async function withAuthRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.code === "unauthorized" || error.code === "account_deleted")
    ) {
      clearToken();
      await ensureLogin();
      return await fn();
    }
    throw error;
  }
}
