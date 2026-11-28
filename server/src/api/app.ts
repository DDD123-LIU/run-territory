import type { DatabaseSync } from "node:sqlite";

import Fastify, { type FastifyError, type FastifyInstance } from "fastify";

import type { EnvConfig, RulesConfig } from "../config.js";
import type { DouyinClient } from "../douyin.js";
import { createLogger, redact } from "../log.js";
import { registerAccountRoutes } from "./account.js";
import { registerAdminRoutes } from "./admin.js";
import { registerAuthRoutes } from "./auth.js";
import { registerConsentRoutes } from "./consent.js";
import { registerMapRoutes } from "./map.js";
import { registerMeRoutes } from "./me.js";
import { registerRoomRoutes } from "./rooms.js";
import { registerRunRoutes } from "./runs.js";

/** 对外错误代码 */
export type ErrorCode =
  | "invalid_input"
  | "unauthorized"
  | "consent_required"
  | "account_deleted"
  | "run_active"
  | "no_active_run"
  | "server_error"
  | "name_rejected"
  | "name_check_unavailable"
  | "room_limit"
  | "room_full"
  | "invite_invalid"
  | "not_member"
  | "not_owner"
  | "ai_limit";

/** 错误代码 → HTTP 状态与给玩家看的中文 */
const ERRORS: Record<ErrorCode, { status: number; message: string }> = {
  invalid_input: { status: 400, message: "请求参数有误" },
  unauthorized: { status: 401, message: "请重新登录" },
  consent_required: { status: 403, message: "需要先同意位置信息使用说明" },
  account_deleted: { status: 403, message: "账号已注销" },
  run_active: { status: 409, message: "已有进行中的一局" },
  no_active_run: { status: 404, message: "没有进行中的一局" },
  server_error: { status: 500, message: "服务暂时不可用，请稍后再试" },
  name_rejected: { status: 400, message: "这个名字不能用，换一个吧" },
  name_check_unavailable: { status: 503, message: "暂时无法检查名字，请稍后再试" },
  room_limit: { status: 409, message: "加入的房间已达上限" },
  room_full: { status: 409, message: "房间已满" },
  invite_invalid: { status: 404, message: "链接已失效" },
  not_member: { status: 404, message: "你不在这个房间" },
  not_owner: { status: 403, message: "只有房主能这样做" },
  ai_limit: { status: 409, message: "AI 陪跑已达上限" },
};

/** 业务错误：路由里 throw new AppError("unauthorized") 即返回统一格式 */
export class AppError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode) {
    super(ERRORS[code].message);
    this.name = "AppError";
    this.code = code;
  }
}

/** 依赖全部从参数注入，便于测试 */
export interface AppDeps {
  db: DatabaseSync;
  rules: RulesConfig;
  env: EnvConfig;
  douyin: DouyinClient;
  /** 服务端当前时间（毫秒）；测试注入可控假时钟 */
  now: () => number;
  /** 测试专用：把日志写到内存流；缺省时行为与现在完全相同 */
  logStream?: { write(line: string): void };
}

/** 请求体上限 16 KB */
const BODY_LIMIT_BYTES = 16 * 1024;

export function buildApp(deps: AppDeps): FastifyInstance {
  const logger = createLogger();

  // 测试专用：把日志写到注入的内存流；配置仍来自 createLogger()，去敏不变
  if (deps.logStream !== undefined) {
    (logger as { stream?: { write(line: string): void } }).stream =
      deps.logStream;
  }

  const app = Fastify({
    logger,
    bodyLimit: BODY_LIMIT_BYTES,
  });

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof AppError) {
      const mapped = ERRORS[error.code];
      return reply
        .code(mapped.status)
        .send({ error: { code: error.code, message: mapped.message } });
    }

    // 客户端侧错误（非法 JSON、请求体超过上限 413、内容类型不对 415 等）
    // 统一按参数错误返回，且不写 error 级日志
    if (
      error.statusCode !== undefined &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    ) {
      return reply.code(400).send({
        error: { code: "invalid_input", message: ERRORS.invalid_input.message },
      });
    }

    // 未预期错误：只记错误名与消息（经 redact 再落日志），不向客户端暴露堆栈
    request.log.error(
      redact({ name: error.name, message: error.message }),
      "未预期错误",
    );

    return reply.code(500).send({
      error: { code: "server_error", message: ERRORS.server_error.message },
    });
  });

  app.get("/health", async () => ({ ok: true }));

  registerAuthRoutes(app, deps);
  registerConsentRoutes(app, deps);
  registerMapRoutes(app, deps);
  registerRunRoutes(app, deps);
  registerMeRoutes(app, deps);
  registerRoomRoutes(app, deps);
  registerAdminRoutes(app, deps);
  registerAccountRoutes(app, deps);

  return app;
}
