// 一局流程的提示文案（与 T-007 第 3.2 节保持一致）。
export const SAFETY_NOTICE =
  "出门打点请注意交通安全，在路口停下来再看手机，不要进入禁止通行的区域";

export const FINISH_CONFIRM = "现在结束只算每个点所在的格，确定吗？";

export const TIMEOUT_COPY = "这一局超过时间了，已按打到的点结算";

export const VOID_COPY = "这一段太快了，像是坐车，本局作废";

export const TOO_SMALL_COPY = "圈太小了，没有圈住格子，下次走大一点";

const REJECT_COPY: Record<string, string> = {
  accuracy: "信号不好，走到开阔处再试",
  instant_speed: "现在移动太快了，停下来再打",
  too_close: "离上一个点太近了，再往前走一段",
  too_far: "离上一个点太远了，往回走近一点再打",
  max_points: '点数已满：回到起点附近成圈，或点"结束"',
};

/** 把服务端打点拒绝原因翻译成可显示文案；未知原因给通用提示。 */
export function rejectCopy(reason: string | null): string {
  if (reason === null) return "这一点打不了，请稍后再试";
  return REJECT_COPY[reason] ?? "这一点打不了，请稍后再试";
}
