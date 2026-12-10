import type { PluginContext } from '../../../../src/types/plugin/ctx.ts'
import { oneBotAccountId } from '../../../../src/core/config/state/onebot.ts'
import type { AdapterSpec } from '../../../../src/types/adapter/adapter.ts'
import { createOneBotConnection } from './connection.ts'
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
  expandForwards?: boolean
  imageTransport?: 'auto' | 'path' | 'upload'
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
export const name = 'adapter-onebot'
export const usage =
  '手动添加时，填写机器人在该网关上的账号标识和网关的**正向 WebSocket 地址**。网关设置了访问令牌时，请填写相同的令牌。OneBot 11 是通用协议，接 QQ、微信等任何提供该协议的服务端都能用这个适配器。'
export const config = Schema.object({
  selfId: Schema.string().title('机器人账号').description('填写后会核对网关当前登录的账号。'),
  wsUrl: Schema.string()
    .default('ws://127.0.0.1:3001')
    .description('OneBot WebSocket 地址（正向）'),
  wsToken: Schema.string().role('secret').description('WebSocket 访问令牌'),
  httpEnabled: Schema.boolean().default(false).description('使用 HTTP 接口'),
  httpUrl: Schema.string()
    .default('http://127.0.0.1:3000')
    .visibleWhen('httpEnabled')
    .description('HTTP 接口地址（可选）'),
  httpToken: Schema.string().visibleWhen('httpEnabled').role('secret').description('HTTP 访问令牌'),
  expandForwards: Schema.boolean().default(true).description('展开接收到的合并转发'),
  imageTransport: Schema.union([
    Schema.const('auto').title('自动'),
    Schema.const('path').title('优先发送路径'),
    Schema.const('upload').title('直接上传'),
  ])
    .default('auto')
    .title('本机图片投递方式')
    .description('自动沿用已有设置，默认先发送路径。网关无法读取本机目录时可选择直接上传。'),
})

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
  const warmup = createWarmup(() => activeConfig.wsUrl, ctx.logger)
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
    enabled: () => Boolean(connection),
    call: (action, params) => {
      const bot = connection?.bot
      if (!bot) throw new Error('OneBot 网关还没连上，暂时读不了朋友圈')
      return Promise.resolve(bot.internal(action, params, { timeoutMs: 30000 }))
    },
    log: ctx.logger,
  })
  if (!config.wsUrl) return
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
        enabled: () => true,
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
          }
          else {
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
      ctx.provide(faceService('onebot', botId), createFaces({ bot: () => conn.bot, log: ctx.logger }))
      ctx.provide('voice-source/' + JSON.stringify(['onebot', botId]), { open: voiceSource(conn.bot) })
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
