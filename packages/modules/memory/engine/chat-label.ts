import { isOwnerRoom } from '../../../../src/core/config/owners.ts'
import { roomOf } from '../../../../src/core/bot/room.ts'

type LabelOptions = {
  getConfig?: () => Record<string, any>
  load?: () => Record<string, any>
  hub?: { groupNames?: { get?: (id: string) => string | undefined } }
  /** 调用方已有的昵称 / 群名，优先于档案 */
  nickname?: string
}

/**
 * 记忆日志用的会话标签：别把整段 private:uid#platform/bot 甩给排障的人。
 * 例：Joker（3336893712）私聊、主人私聊（787192042）、群 摸鱼（123）
 */
export function chatLabelForLog(chatId: unknown, opts: LabelOptions = {}): string {
  const raw = String(chatId || '').trim()
  if (!raw) return '未知会话'
  const room = roomOf(raw)
  if (!room) return raw.length > 48 ? raw.slice(0, 45) + '…' : raw

  const id = room.id
  const state = typeof opts.load === 'function' ? opts.load() || {} : {}
  const nick = String(opts.nickname || state.insightNames?.[raw] || '').trim()

  if (room.kind === 'private') {
    if (opts.getConfig && isOwnerRoom(opts.getConfig(), raw)) {
      const owner = String(opts.getConfig().ownerName || '主人').trim() || '主人'
      return `${owner}私聊（${id}）`
    }
    const profile = (state.profiles || {})[id] || {}
    const name = String(nick || profile.alias || profile.name || '').trim()
    return name ? `${name}（${id}）私聊` : `私聊 ${id}`
  }

  if (room.kind === 'group' || room.kind === 'channel') {
    const kind = room.kind === 'group' ? '群' : '频道'
    const groupName = String(opts.hub?.groupNames?.get?.(id) || nick || '').trim()
    return groupName ? `${kind} ${groupName}（${id}）` : `${kind} ${id}`
  }

  return `${room.kind} ${id}`
}
