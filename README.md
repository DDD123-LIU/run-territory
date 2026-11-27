# 项目说明

一款基于真实步行打点、在地图六边形格子上圈地的抖音小游戏（开发中）。

## 目录

- `server/`：服务端（Node.js + Fastify + SQLite）
- `client/`：客户端（抖音小游戏，Canvas 2D）

## 本地运行

### 服务端

1. 复制 `server/config/rules.example.json` 为 `server/config/rules.local.json`，并自行填写数值。
2. 复制 `server/.env.example` 为 `server/.env`，并填写所需配置。
3. 在 `server/` 目录执行：

```text
npm install
npm run dev
npm test
```

### 客户端

1. 在 `client/` 目录执行：

```text
npm install
npm run build
```

2. 用抖音开发者工具导入 `client/dist`。

## 隐私设计要点

- 打点坐标只保存在服务端，并定期删除。
- 其他玩家只能看到格子颜色和防御值。
- 日志会自动隐藏坐标。
- 分享图不含地图。
