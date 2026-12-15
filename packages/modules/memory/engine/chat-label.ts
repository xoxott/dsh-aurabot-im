import {
  chatLabelForLog as formatChatLabel,
  peerFromNickname,
  searchableWechatId,
} from '../../../../src/core/bot/chat-label.ts'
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
  const id = room?.id || ''
  const profile = room ? (state.profiles || {})[id] || {} : {}
  const groupName = room ? String(opts.hub?.groupNames?.get?.(id) || '').trim() : ''
  const rawName = String(profile.name || '').trim()
  const rawAlias = String(profile.alias || '').trim()
  // 仅当档案名已是「昵称 · 微信号」时拆开；纯英文昵称不能被当成微信号
  const split = rawName.includes(' · ') ? peerFromNickname(rawName, id) : null
  const name =
    (split?.name || '') ||
    (rawName && rawName !== id && !/^\d+$/.test(rawName) ? rawName : '')
  const alias = searchableWechatId(rawAlias) || split?.account || rawAlias

  return formatChatLabel(raw, {
    getConfig: opts.getConfig,
    nickname: nick,
    name,
    alias,
    wxid: String(profile.wxid || '').trim(),
    groupName,
  })
}
