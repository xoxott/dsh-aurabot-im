import { chatLabelForLog as formatChatLabel } from '../../../../src/core/bot/chat-label.ts'
import { roomOf } from '../../../../src/core/bot/room.ts'

type LabelOptions = {
  getConfig?: () => Record<string, any>
  load?: () => Record<string, any>
  hub?: { groupNames?: { get?: (id: string) => string | undefined } }
  /** 调用方已有的昵称 / 群名，优先于档案 */
  nickname?: string
}

/**
 * 记忆日志用的会话标签：从档案补名字和可搜微信号。
 * 例：Joker（wjl2273308280）私聊、主人私聊（wen_real88）、群 摸鱼（123）
 */
export function chatLabelForLog(chatId: unknown, opts: LabelOptions = {}): string {
  const raw = String(chatId || '').trim()
  const state = typeof opts.load === 'function' ? opts.load() || {} : {}
  const nick = String(opts.nickname || state.insightNames?.[raw] || '').trim()
  const room = roomOf(raw)
  const profile = room ? (state.profiles || {})[room.id] || {} : {}
  const groupName = room ? String(opts.hub?.groupNames?.get?.(room.id) || '').trim() : ''

  return formatChatLabel(raw, {
    getConfig: opts.getConfig,
    nickname: nick,
    name: String(profile.name || '').trim(),
    // 档案 alias = 适配器写入的可搜微信号；wxid_* 在 format 里单独回落
    alias: String(profile.alias || '').trim(),
    wxid: String(profile.wxid || '').trim(),
    groupName,
  })
}
