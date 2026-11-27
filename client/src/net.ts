// 网络请求封装：POST、超时、令牌、错误类型。
import { API_BASE } from "./config";

export class NetError extends Error {
  constructor() {
    super("网络不太好，请稍后重试");
    this.name = "NetError";
  }
}

export class ApiError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
  }
}

export function getToken(): string {
  const token = tt.getStorageSync("token");
  return typeof token === "string" ? token : "";
}

export function setToken(token: string): void {
  tt.setStorageSync("token", token);
}

export function clearToken(): void {
  tt.removeStorageSync("token");
}

export function request<T = unknown>(
  path: string,
  body?: unknown,
  method: "GET" | "POST" = "POST",
): Promise<T> {
  const token = getToken();
  const header: Record<string, string> = { "content-type": "application/json" };
  if (token !== "") {
    header.Authorization = `Bearer ${token}`;
  }
  return new Promise<T>((resolve, reject) => {
    tt.request({
      url: API_BASE + path,
      method,
      data: method === "GET" ? undefined : body,
      header,
      timeout: 10000,
      success: (res) => {
        const statusCode = res.statusCode;
        const data = res.data as { error?: { code: string; message: string } } | null;
        if (statusCode >= 400) {
          if (data !== null && typeof data === "object" && data.error) {
            reject(new ApiError(data.error.code, data.error.message));
          } else {
            reject(new ApiError("server_error", "服务暂时不可用，请稍后再试"));
          }
          return;
        }
        if (statusCode >= 200 && statusCode < 300) {
          resolve(data as T);
          return;
        }
        reject(new ApiError("server_error", "服务暂时不可用，请稍后再试"));
      },
      fail: () => {
        reject(new NetError());
      },
    });
  });
}
