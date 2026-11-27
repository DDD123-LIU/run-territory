# 全量检查报告（QUICKSTART-RESULT）

以下按 T-010 第 2.4 节逐项运行并记录命令、结果摘要与是否通过。

## 1. 服务端测试

命令：

```text
cd server && npm test
```

结果摘要：27 个测试文件、135 个用例全部通过（原 134 个 + 本卡新增 1 个 `tests/privacy/log-leak.test.ts`）。

是否通过：通过

## 2. 服务端构建

命令：

```text
cd server && npm run build
```

结果摘要：`tsc` 编译无报错。

是否通过：通过

## 3. 客户端类型检查与构建

命令：

```text
cd client && npx tsc --noEmit && npm run build
```

结果摘要：类型检查通过；`npm run build` 成功，仅输出提示「缺少 project.config.json，已跳过复制」（不影响产物）。

是否通过：通过

## 4. 压测（300 秒 / 50 人）

命令：

```text
cd server && npm run load-test -- --seconds 300 --players 50
```

结果摘要：见 `server/LOAD-RESULT.md`，关键结论如下。

- 运行时长：311 秒
- 总请求数：9096
- 每类接口请求数：start 1516 / points 6064 / map 1516
- 打点接口 p95：14.36 毫秒
- 非 2xx 比例：0.00%（0 / 9096）
- 成圈次数：1516

结论：达标（打点接口 p95 < 300 毫秒、非 2xx 比例 < 1%）。

是否通过：通过

## 5. 隐私检索

1. `grep -rnE "console\." server/src client/src`
   - 输出行数：0
   - 是否通过：通过

2. `grep -rnE "setStorage" client/src`
   - 输出行数：4（`token`、`ageShown`、`onboardingShown` 三处，以及 `tt.d.ts` 中的类型声明一处）
   - 是否通过：通过

3. `grep -rnE "Date\.now" server/src`
   - 输出行数：6（全部在 `src/index.ts`）
   - 是否通过：通过

4. `grep -rn "ownerId\|owner_id" server/src/api/map.ts`
   - 输出行数：3（第 29 行内部类型声明、第 79 行查询映射、第 88 行判断归属；响应中不返回 owner）
   - 是否通过：通过

5. `git ls-files | grep -iE "\.env$|rules\.local|\.db$"`
   - 输出行数：0
   - 是否通过：通过

## 6. 需用户手动验证的项目

以下条目来自 `client/SMOKE.md`，结果尚未填写，需用户在开发者工具 / 真机环境中手动验证，本报告不代填结果。

- T-003 第 5 节第 6 条：1–7 项（首次打开流程、不同意进入只看玩法、同意流程、测试定位、断网提示、真机定位 3 次、重开后测试定位）。
- T-006 第 5 节第 6 条：1–4 项（地图页要素、seed:demo 三色格子、更多功能、断网重试）。
- T-007 第 5 节第 5 条：1–7 项（开局信息行、三处打点连线、成圈、断线恢复、太近文案、结束结算、段均速作废）。
- T-009 第 5 节第 6 条：1–4 项（分享图、设置三功能、注销流程、注销取消）。
