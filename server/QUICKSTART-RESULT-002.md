# 全量检查报告（QUICKSTART-RESULT-002）

本报告对应 T-015 第 5 节第 4 条，逐条记录检查项、结果与命令输出摘要。本卡只改客户端，服务端命令用于全量回归。

## 1. 服务端测试总数与通过数

命令：

```text
cd server && npm test
```

结果摘要：36 个测试文件、197 个用例全部通过（`36 passed (36)`、`197 passed (197)`）。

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

（PowerShell 5 下分步执行）

结果摘要：类型检查无报错；`npm run build` 成功，仅输出提示「缺少 project.config.json，已跳过复制」（不影响产物）。

是否通过：通过

## 4. Date.now 检索

命令：

```text
grep -rnE "Date\.now" server/src --include=*.ts
```

结果摘要：7 处命中，全部在 `server/src/index.ts`（第 32、41、60、77、99、100、117 行）。

是否通过：通过

## 5. console. 检索

命令：

```text
grep -rnE "console\." server/src
```

结果摘要：无结果（0 处）。

是否通过：通过

## 6. rules.example.json 周赛键

`server/config/rules.example.json` 中周赛 6 键均为 0：

- `maxRoomsPerPlayer` = 0
- `maxRoomMembers` = 0
- `maxAisPerRoom` = 0
- `aiTargetEasy` = 0
- `aiTargetNormal` = 0
- `aiTargetHard` = 0

是否通过：通过

## 7. git status 敏感文件检查

命令：

```text
git status --porcelain
```

结果摘要：仅包含本卡改动的客户端文件与新增文件，不包含 `rules.local.json`、`.env`、`server/data/`、`tasks/`。

是否通过：通过

## 8. 隐私测试

命令：

```text
cd server && npm test
```

结果摘要：`server/tests/privacy/race-leak.test.ts`（1 个用例）与 `server/tests/privacy/log-leak.test.ts`（1 个用例）均通过。

是否通过：通过

## 9. 需用户手动验证的项目

`client/SMOKE.md` 的「002 周赛」一节（T-015 第 5 节第 3 条）各步骤均标注「需用户验证」，本报告不代填结果：

- 房主加「普通」AI → 机器人图标与「AI 陪跑·普通」；第二个账号看不到「加 AI 陪跑」且点 AI 行无反应。
- 加满 `maxAis` 后按钮消失；房主点 AI 行可移除，榜上立即消失。
- 推到下周一（快照任务跑过）→ 打开房间弹「上周名次」，点「知道了」后不再弹。
- 全程无地图、无坐标、无格子位置出现在周赛页面。
