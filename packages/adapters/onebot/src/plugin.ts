import type { PluginContext } from '../../../../src/types/plugin/ctx.ts'
import { oneBotAccountId } from '../../../../src/core/config/state/onebot.ts'
import type { AdapterSpec } from '../../../../src/types/adapter/adapter.ts'
import { createOneBotConnection } from './connection.ts'
import {
  DEFAULT_REVERSE_HOST,
  DEFAULT_REVERSE_PATH,
  DEFAULT_REVERSE_PORT,
  isReverse,
} from './client.ts'
import { faceService, stickerService } from '../../../../src/core/message/media/sticker.ts'
import { createFaces } from './face/index.ts'
import { stickerSource } from './stickers.ts'
import { voiceSource } from './voice.ts'
import { qqVoiceData } from '../../qq/voice.ts'
import { isAbsolute } from 'node:path'
import { chatNotice, oneBotNotice } from './notices.ts'
import { inboundOf, isMessageEvent } from './inbound.ts'
import type { OneBotBot } from './bot.ts'
import { createWarmup } from './warmup.ts'
import { registerOneBotPanel } from './panel.ts'
import { registerMomentsTools } from './moments-tools.ts'

import { Schema } from '../../../../src/core/config/shape/schema.ts'
import { registerLegacyTlsHosts } from '../../../../src/core/net/index.ts'

export interface Config {
  gateway?: 'auto' | 'qq' | 'wechat'
  expandForwards?: boolean
  imageTransport?: 'auto' | 'path' | 'upload'
  mode?: 'forward' | 'reverse'
  reverseHost?: string
  reversePort?: number
  reversePath?: string
  wsUrl: string
  httpEnabled?: boolean
  httpUrl: string
  wsToken: string
  httpToken: string
  selfId: string
}

export const kind = 'adapter'
export const reusable = true
export const reloadOnConfig = true
// 账号字段可填数字号、wxid 或昵称，由 connection 的 verify 核对，面板不做比对
export const connect = {
  label: 'OneBot v11',
  verifiesAccount: true,
  account: 'selfId',
  networks: {
    field: 'gateway',
    options: [
      {
        value: 'qq',
        label: 'QQ',
        hint: '通过 NapCat / LLOneBot / Lagrange 等 QQ 网关接入，账号填机器人的 QQ 号。',
      },
      {
        value: 'wechat',
        label: '微信',
        hint: '通过 wxbot 接入：正向地址填 wxbot 的 /onebot/ws，令牌填 wxbot 的 authToken。一个 wxbot 登录了多个微信号时，每个号各添加一个机器人，账号填各自的 wxid。',
        preset: { mode: 'forward', wsUrl: 'ws://127.0.0.1:8080/onebot/ws' },
      },
    ],
  },
}
export const name = 'adapter-onebot'
export const usage =
  '手动添加时，填写机器人在该网关上的账号标识，再选连接方式：**正向**填网关的 WebSocket 地址（DSH 主动去连）；**反向**由 DSH 监听一个端口，在网关里把反向 WebSocket（Universal）地址填成 `ws://DSH地址:端口/onebot/v11/ws`。网关设置了访问令牌时，请填写相同的令牌。OneBot 11 是通用协议，接 QQ（NapCat / LLOneBot / Lagrange / go-cqhttp）、微信（wxbot）等任何提供该协议的服务端都能用这个适配器。'
// 正向 / 反向各自的字段放在 union 分支里，设置面板按 mode 的值显示（visibleWhen 只支持布尔开关）。
// 旧配置没有 mode：第一个分支的 Schema.const('forward') 对 undefined 也能通过，按正向处理。
export const config = Schema.intersect([
  Schema.object({
    gateway: Schema.union([
      Schema.const('auto').title('自动识别'),
      Schema.const('qq').title('QQ'),
      Schema.const('wechat').title('微信'),
    ])
      .default('auto')
      .title('聊天网络')
      .description(
        '网关背后接的是哪个聊天软件，决定表情表等平台差异；自动识别按网关自报的名称判断。',
      ),
    selfId: Schema.string()
      .title('机器人账号')
      .description(
        '填写后会核对网关当前登录的账号。同一个网关登录了多个账号时必填，用来区分连的是哪个号。',
      ),
    mode: Schema.union([
      Schema.const('forward').title('正向（DSH 去连网关）'),
      Schema.const('reverse').title('反向（网关连 DSH）'),
    ])
      .default('forward')
      .title('连接方式')
      .description('网关只支持反向 WebSocket，或网关在 DSH 访问不到的网络里时选反向。'),
  }),
  Schema.union([
    Schema.object({
      mode: Schema.const('forward'),
      wsUrl: Schema.string()
        .default('ws://127.0.0.1:3001')
        .description('OneBot WebSocket 地址（正向）'),
    }),
    Schema.object({
      mode: Schema.const('reverse').required(),
      reverseHost: Schema.string()
        .default(DEFAULT_REVERSE_HOST)
        .title('监听地址')
        .description('只让本机网关连就用 127.0.0.1；网关在 Docker / 其他机器上时填 0.0.0.0。'),
      reversePort: Schema.natural()
        .min(1)
        .max(65535)
        .default(DEFAULT_REVERSE_PORT)
        .title('监听端口'),
      reversePath: Schema.string()
        .default(DEFAULT_REVERSE_PATH)
        .title('监听路径')
        .description('网关里的反向 WebSocket 地址要填到这个路径。'),
    }),
  ]),
  Schema.object({
    wsToken: Schema.string()
      .role('secret')
      .description('WebSocket 访问令牌。修改后机器人会自动重连；令牌错误会离线，请与网关保持一致'),
    httpEnabled: Schema.boolean().default(false).description('使用 HTTP 接口'),
    httpUrl: Schema.string()
      .default('http://127.0.0.1:3000')
      .visibleWhen('httpEnabled')
      .description('HTTP 接口地址（可选）'),
    httpToken: Schema.string()
      .visibleWhen('httpEnabled')
      .role('secret')
      .description('HTTP 访问令牌'),
    expandForwards: Schema.boolean().default(true).description('展开接收到的合并转发'),
    imageTransport: Schema.union([
      Schema.const('auto').title('自动'),
      Schema.const('path').title('优先发送路径'),
      Schema.const('upload').title('直接上传'),
    ])
      .default('auto')
      .title('本机图片投递方式')
      .description('自动沿用已有设置，默认先发送路径。网关无法读取本机目录时可选择直接上传。'),
  }),
])

/**
 * QQ 的图片/文件 CDN 只接受 TLS 1.2，用默认（TLS 1.3 优先）Agent 握手会失败。
 * 这些主机由适配器自己登记进核心的 legacy TLS 表——核心不认识任何具体平台。
 */
const LEGACY_TLS_HOSTS = ['qpic.cn', 'nt.qq.com.cn', 'qq.com'] as const

export function apply(ctx: PluginContext, config: Config) {
  registerLegacyTlsHosts(LEGACY_TLS_HOSTS)

  let connection: ReturnType<typeof createOneBotConnection> | undefined
  let activeConfig: Config = config.httpEnabled ? config : { ...config, httpUrl: '', httpToken: '' }
  if (!config.httpEnabled) config = { ...config, httpUrl: '', httpToken: '' }
  const botId = oneBotAccountId(
    ctx.instanceId,
    ctx.root.config.modules?.[name]?.legacyOneBotInstances,
  )
  const warmup = createWarmup(
    () => activeConfig.wsUrl,
    ctx.logger,
    () => isReverse(activeConfig),
  )
  registerOneBotPanel(
    ctx,
    () => activeConfig,
    () => connection,
    warmup,
    () => ({ mode: 'external' as const, qr: '' }),
  )
  // 朋友圈工具：目标只对本适配器的机器人开放。call 走 connection 的 internal，
  // 连接还没建立时返回空数组也能让模型知道"暂时不能用"。
  registerMomentsTools(ctx, {
    botIds: () => [botId],
    enabled: () => connection?.bot?.status === 'online',
    supportsAction: (action) => {
      const actions = connection?.bot?.nativeActions
      return Array.isArray(actions) && actions.length > 0 && actions.includes(action)
    },
    call: (action, params) => {
      const bot = connection?.bot
      if (!bot) throw new Error('OneBot 网关还没连上，暂时读不了朋友圈')
      return Promise.resolve(bot.internal(action, params, { timeoutMs: 30000 }))
    },
    log: ctx.logger,
  })
  if (!isReverse(config) && !config.wsUrl) return
  // 反向模式占着端口：插件卸载 / 重载时一定要关掉，不能只靠 disconnect
  ctx.effect(() => () => connection?.client.stop())
  ctx.setInterval(() => warmup.probe().catch(() => {}), 2000)
  const spec: AdapterSpec = {
    platform: 'onebot',
    events: [
      'message-created',
      'message-deleted',
      'poke',
      'guild-added',
      'guild-removed',
      'guild-member-added',
      'guild-member-removed',
      'guild-member-updated',
      'guild-request',
      'guild-member-request',
      'friend-request',
      'friend-added',
    ],
    name,
    async connect(_, runtime) {
      let sn = 0
      activeConfig = config
      const ready = Promise.withResolvers<OneBotBot>()
      const conn = createOneBotConnection({
        id: botId,
        expandForwards: activeConfig.expandForwards,
        imageByPath:
          activeConfig.imageTransport === 'upload'
            ? false
            : activeConfig.imageTransport === 'path' ||
              ctx.root.config.files?.imageByPath !== false,
        recordFile: async (source) =>
          ctx.silk &&
          (isAbsolute(source) || /^(?:file:|https?:\/\/|base64:\/\/|data:)/i.test(source))
            ? 'base64://' + (await qqVoiceData(ctx, source))
            : source,
        endpoint: () => activeConfig,
        expectedAccount: () => activeConfig.selfId || undefined,
        log: ctx.logger,
        onOnline(bot) {
          runtime.statusChanged?.()
          ready.resolve(bot)
        },
        onOffline: (_, reason) => runtime.statusChanged?.(reason),
        onReady: async () => ctx.emit('onebot/ready', ctx.instanceId),
        onState(state, detail) {
          warmup.state(state, detail)
          ctx.emit('onebot/connection', ctx.instanceId, state, detail)
          if (state === 'stopped')
            ready.reject(new Error(conn.wrongAccount ? '网关登录账号不匹配' : 'OneBot 连接已停止'))
        },
        onEvent(event) {
          if (isMessageEvent(event)) {
            // 收到消息先留一条 debug：排查"网关推了但没进对话引擎"时，
            // 能直接看出事件到没到适配器这一层。
            const inbound = inboundOf(event)
            const raw = inbound as unknown as Record<string, unknown>
            ctx.logger.debug(
              `收到消息 type=${event.message_type ?? ''} ` +
                `user=${String(raw.userId ?? '')} group=${String(raw.groupId ?? '')} ` +
                `text=${String(raw.content ?? '').slice(0, 40)}`,
            )
            runtime.emitMessage({ ...inbound, sn: ++sn })
          } else {
            const raw = event as {
              post_type?: string
              notice_type?: string
              tag?: string
              message?: string
            }
            if (raw.post_type === 'notice' && raw.notice_type === 'bot_offline')
              ctx.logger.warn(
                `账号离线${raw.tag ? '（' + String(raw.tag).slice(0, 100) + '）' : ''}${raw.message ? '：' + String(raw.message).slice(0, 300) : ''}`,
              )
            const notice = oneBotNotice(event, ++sn)
            if (notice) runtime.emitEvent?.(notice.type, notice)
            const chat = chatNotice(event)
            if (chat)
              runtime.emitEvent?.(
                'chat-notice',
                chat.action === 'poke'
                  ? {
                      ...chat,
                      resourceEvent: {
                        name: 'poke',
                        data: {
                          ...chat,
                          user: { id: chat.userId },
                          channel: { id: chat.channelId, type: chat.type === 'private' ? 1 : 0 },
                        },
                      },
                    }
                  : chat,
              )
            runtime.emitEvent?.('onebot', event)
          }
        },
      })
      connection = conn
      const expand = conn.bot.expandForwards
      if (config.expandForwards !== false)
        ctx.on('before-parse', async (draft) => {
          if (
            draft.platform !== 'onebot' ||
            draft.botId !== botId ||
            !ctx.root.config.enabled ||
            ctx.root.config.debug ||
            !ctx.chat.canReadMedia(ctx.bots.get(botId, 'onebot'), draft)
          )
            return
          draft.elements = await expand(draft.elements, draft.messageId)
        })
      ctx.provide(stickerService('onebot', botId), stickerSource(conn))
      ctx.provide(
        faceService('onebot', botId),
        createFaces({
          bot: () => conn.bot,
          log: ctx.logger,
          builtin: activeConfig.gateway !== 'wechat',
        }),
      )
      ctx.provide('voice-source/' + JSON.stringify(['onebot', botId]), {
        open: voiceSource(conn.bot),
      })
      const cancel = () => {
        conn.client.stop()
        ready.reject(new Error('OneBot 连接已停止'))
      }
      runtime.signal?.throwIfAborted()
      runtime.signal?.addEventListener('abort', cancel, { once: true })
      try {
        conn.client.start()
        return await ready.promise
      } catch (error) {
        cancel()
        throw error
      } finally {
        runtime.signal?.removeEventListener('abort', cancel)
      }
    },
    async disconnect() {
      connection?.client.stop()
    },
  }
  const ready = ctx.adapter(spec, config).catch((error) => {
    if (error?.name !== 'AbortError') ctx.logger.warn('OneBot 连接结束', error.message)
  })
  return { ready }
}
