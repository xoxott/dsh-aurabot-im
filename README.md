# Aurabot IM

DeepSeek Harness 的**多平台** AI 伙伴插件。通道可插拔，核心与平台无关——
接微信、QQ、Telegram、Discord 都走同一套适配器契约。

```
dsh-aurabot-im
├── src/                     核心：会话、人格、记忆、工具、插件市场
└── packages/adapters/       平台适配器（每个平台一个独立包）
    ├── onebot/             OneBot 11  ← 微信走这条
    ├── qq/                 QQ 官方 Bot
    ├── satori/             Satori 协议
    ├── telegram/           Telegram
    ├── bilibili/           哔哩哔哩
    ├── iirose/             蔷薇花园
    ├── yunhu/              云湖
    └── sandbox/            本地调试
```

## 接入微信

不需要写新适配器。微信协议侧用 [wxbot](../../wxbot) 提供 OneBot 11 接口，
这里直接用内置的 `onebot` 适配器连过去：

```
微信 ←→ wxbot（协议层，OneBot 11）←→ adapter-onebot ←→ Aurabot IM
```

配置示例（DSH 面板 → Aurabot → 添加机器人 → OneBot V11）：

| 字段 | 值 |
|---|---|
| 接入方式 | 外置 OneBot V11 服务 |
| WebSocket 地址 | `ws://<wxbot 主机>:8090/onebot/ws` |
| 访问令牌 | wxbot 的 `server.authToken` |
| 机器人 ID | 留空（wxbot 的 `get_login_info` 会返回） |

对应 wxbot 侧：`/onebot/ws` 是 OneBot 11 的**正向 WebSocket**
（实现端作服务端，应用端连过来）。wxbot 另有反向 WS（主动连应用端）
和 HTTP API 两种方式，见其 `docs/33-onebot.md`。

> wxbot 的 `user_id` / `group_id` 是 wxid 的稳定哈希，`sender.wxid`
> 里保留原始 wxid，需要精确值时用它。

## 写新平台的适配器

平台相关内容**只能**放在 `packages/adapters/<平台>/`，核心层不允许出现平台名
（CI 有门禁检查）。一个适配器需要：

```ts
// packages/adapters/<platform>/src/plugin.ts
export const name = 'adapter-<platform>'   // 全局唯一
export const kind = 'adapter'
export const reusable = true
export const config = Schema.object({ /* 平台凭据 */ })

export function apply(ctx: PluginContext, config: Config) {
  ctx.bots.register({
    platform: '<platform>',
    // 收消息 → ctx 的 inbound 管线
    // 发消息 → 实现 ConnectedBot.sendMessage
  })
}
```

契约定义在 `src/types/adapter/adapter.ts`（`AdapterSpec` / `AdapterHandle` /
`InboundMessage`）和 `src/types/adapter/protocol.ts`（`ConnectedBot`）。
现成的参考实现按复杂度排序：`sandbox` < `telegram` < `onebot` < `qq`。

如果平台媒体 CDN 只支持 TLS 1.2，在 `apply()` 里注册：

```ts
import { registerLegacyTlsHosts } from '../../../../src/core/net/index.ts'
registerLegacyTlsHosts(['cdn.example.com'])
```

## 开发

```bash
pnpm install --frozen-lockfile
pnpm run check     # 类型检查
pnpm run build
pnpm test
```

`pnpm run build` 会产出运行时需要的 `lib/`（`tsc`）和面板 `dist/client.js`。
这两项在 `.gitignore` 里：用 `link:` / 本地目录装到 DSH 时，**每次改完服务端或面板都要重新 build**，
再重启 DSH，否则面板仍是旧包、类型声明也对不上。

CI（`.github/workflows/ci.yml`）跑这三步，另加一道**核心纯度门禁**：
`src/core`、`src/types` 里出现具体平台名会让 CI 失败，防止平台代码渗回核心。

## 来源与许可

派生自 [aureth-labs/dsh-aurabot-qq-v2](https://github.com/aureth-labs/dsh-aurabot-qq-v2)，
保留 MIT 许可证与上游版权声明。本仓库的改动：

- 核心层去平台化（网络 TLS 主机表、市场地址、工具文案、文档链接）
- 新建插件模板与包名指向本仓库，不再依赖 QQ 上游
- 环境变量可覆盖市场来源（`AURABOT_MARKET_URL` / `AURABOT_MARKET_PAGES_URL`）
- 新增核心纯度 CI 门禁

原项目的平台协议说明见 `packages/adapters/PROTOCOLS.md`。
