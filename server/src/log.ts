import type { FastifyServerOptions } from "fastify";

/** 日志中必须隐藏的键名（不区分大小写） */
const SENSITIVE_KEY =
  /^(lat|lng|latitude|longitude|points|origin_lat|origin_lng|secret|token|authorization|session[_-]?key)$/i;

const HIDDEN = "[已隐藏]";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactValue);
  }

  if (!isPlainObject(value)) {
    return value;
  }

  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) ? HIDDEN : redactValue(item);
  }
  return out;
}

/**
 * 深度遍历对象/数组，把坐标、凭据类字段的值替换为 "[已隐藏]"。
 * 不修改原对象，返回新对象。
 */
export function redact<T>(value: T): T {
  return redactValue(value) as T;
}

/**
 * Fastify 日志配置：
 * - 请求日志只记录方法、路径（去掉查询字符串）、状态码与耗时；
 * - 不记录请求体与请求头（自定义 req 序列化只取与这两项无关的字段）；
 * - formatters.log 让每条日志输出前自动经过 redact，避免遗漏手动调用。
 */
export function createLogger(): FastifyServerOptions["logger"] {
  return {
    level: process.env.LOG_LEVEL ?? "info",
    formatters: {
      log(object) {
        return redact(object);
      },
    },
    serializers: {
      req(request: { method?: string; url?: string }) {
        return {
          method: request.method,
          // 去掉查询字符串，避免把筛选条件里的坐标带进日志
          path: (request.url ?? "").split("?")[0],
        };
      },
      res(reply: { statusCode?: number }) {
        // 耗时由 Fastify 自己以 responseTime 写入完成日志
        return { statusCode: reply.statusCode };
      },
    },
  };
}
