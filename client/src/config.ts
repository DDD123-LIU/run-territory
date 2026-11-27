// 接口地址：打包时由 esbuild 的 define 注入（读取环境变量 API_BASE），默认本地地址。
declare const __API_BASE__: string;

export const API_BASE: string = __API_BASE__;
