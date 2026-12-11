import type { PluginContext } from '../../../../src/types/plugin/ctx.ts'
import { satoriAdapter, type SatoriAdapterConfig } from './index.ts'

import pkg from '../package.json' with { type: 'json' }
import { Schema } from '../../../../src/core/config/shape/schema.ts'

export const kind = 'adapter'
export const reusable = true

export const name = 'adapter-satori'
// Satori 服务端把经 OneBot 接入的 QQ 号报告成 onebot 平台
export const connect = {
  label: 'Satori 协议',
  accountPicker: {
    path: '/panel/satori/logins',
    fields: ['loginPlatform', 'selfId'],
    needs: ['endpoint'],
    platformAliases: { qq: ['qq', 'onebot'] },
  },
}
export const usage = '填写 Satori 服务地址和访问令牌，选择要接入的平台和登录账号。'
export const config = Schema.object({
  endpoint: Schema.string()
    .default('http://127.0.0.1:5140/satori/v1')
    .description('Satori 服务地址'),
  token: Schema.string().role('secret').description('访问令牌'),
  platform: Schema.union(pkg.aurabot.platforms).required().hidden().description('接入平台'),
  loginPlatform: Schema.string().hidden(),
  selfId: Schema.string().hidden(),
})

export async function apply(ctx: PluginContext, config: SatoriAdapterConfig) {
  if (config.endpoint && config.platform) await ctx.adapter(satoriAdapter(), config)
}
