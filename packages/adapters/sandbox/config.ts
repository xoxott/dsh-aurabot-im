import { Schema } from '../../../src/core/config/shape/schema.ts'

export const Config = Schema.object({
  token: Schema.string().role('secret').default('').description('访问令牌（留空则不校验）'),
  selfId: Schema.string().default('sandbox-bot').hidden(),
  selfName: Schema.string().default('沙盒机器人').description('机器人昵称'),
  autoConnect: Schema.boolean().default(true).description('自动用 Satori 适配器连上自己'),
  port: Schema.number()
    .default(0)
    .min(0)
    .max(65535)
    .description(
      '固定监听端口（默认 0=随机）。填了就不再注册成面板内页，' +
        '改为固定端口供反向代理访问，例如远程部署时由 Caddy 转发 /sandbox。',
    ),
})
