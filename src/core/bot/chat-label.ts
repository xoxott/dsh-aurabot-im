import { isAutoFilledWechatId } from '../config/wechat-service-account.ts'
import { isOwnerRoom } from '../config/owners.ts'
import { roomOf } from './room.ts'

export type ChatLabelOptions = {
  getConfig?: () => Record<string, any>
  /** 调用方已有的昵称 /「主名 · 微信号」展示串 */
  nickname?: string
  /** 档案主名（备注 / 昵称） */
  name?: string
  /** 可搜微信号（自定义 alias）；不要传 wxid_* */
  alias?: string
  /** 微信内部号 wxid_*；没有备注/昵称/微信号时再露 */
  wxid?: string
  /** 群名 / 频道名 */
  groupName?: string
}

/**
 * 可展示、可搜索的微信号。
 * wxid_* 搜不到；纯数字是内部/QQ 号；含汉字的是昵称——都不当微信号。
 */
export function searchableWechatId(value: unknown): string {
  const text = String(value ?? '').trim()
  if (!text || isAutoFilledWechatId(text)) return ''
  if (/^\d+$/.test(text)) return ''
  if (/[\u3400-\u9fff]/.test(text)) return ''
  return text
}

/**
 * 从「主名 · 微信号」展示串里拆出名字和可搜号。
 * 会话标题 / contactDisplayName 都是这个形状。
 */
export function peerFromNickname(
  nickname: unknown,
  userId = '',
): { name: string; account: string } {
  const id = String(userId || '').trim()
  const raw = String(nickname || '').trim()
  if (!raw || raw === id) return { name: '', account: '' }
  const cut = raw.indexOf(' · ')
  if (cut > 0) {
    const name = raw.slice(0, cut).trim()
    const account = searchableWechatId(raw.slice(cut + 3).trim())
    return { name: name === id ? '' : name, account }
  }
  // 整段就是可搜微信号时，只当账号
  const asAccount = searchableWechatId(raw)
  if (asAccount && asAccount === raw) return { name: '', account: asAccount }
  return { name: raw, account: '' }
}

/**
 * 日志用的会话标签：别把整段 private:uid#platform/bot 甩给排障的人。
 * 私聊优先「名字（微信号）」；没有可搜微信号才退回数字 id。
 * 例：Joker（wjl2273308280）私聊、主人私聊（wen_real88）、群 摸鱼（123）
 */
export function chatLabelForLog(chatId: unknown, opts: ChatLabelOptions = {}): string {
  const raw = String(chatId || '').trim()
  if (!raw) return '未知会话'
  const room = roomOf(raw)
  if (!room) return raw.length > 48 ? raw.slice(0, 45) + '…' : raw

  const id = room.id
  const fromNick = peerFromNickname(opts.nickname, id)
  const searchable = searchableWechatId(opts.alias) || fromNick.account
  const wxid = (() => {
    for (const value of [opts.wxid, opts.alias]) {
      const text = String(value || '').trim()
      if (text && isAutoFilledWechatId(text)) return text
    }
    return ''
  })()
  // 有名字时括号：可搜微信号 > 数字 id（不拿 wxid 冒充微信号）
  const account = searchable || id
  // 没名字时：备注/昵称已空 → 微信号 > 微信 id > 数字 id
  const barePeer = searchable || wxid || id
  const display = String(opts.name || fromNick.name || '').trim()

  if (room.kind === 'private') {
    if (opts.getConfig && isOwnerRoom(opts.getConfig(), raw)) {
      const owner = String(opts.getConfig().ownerName || '主人').trim() || '主人'
      return `${owner}私聊（${account}）`
    }
    if (display && display !== account) return `${display}（${account}）私聊`
    if (display) return `${display}私聊`
    return barePeer !== id ? `私聊 ${barePeer}` : `私聊 ${id}`
  }

  if (room.kind === 'group' || room.kind === 'channel') {
    const kind = room.kind === 'group' ? '群' : '频道'
    const groupName = String(opts.groupName || fromNick.name || '').trim()
    return groupName ? `${kind} ${groupName}（${id}）` : `${kind} ${id}`
  }

  return `${room.kind} ${id}`
}

/** 把日志正文里的 room key 换成可读标签（其余原文不动）。 */
export function rewriteRoomKeysInLog(
  text: string,
  resolve: (chatId: string) => string,
): string {
  return String(text || '').replace(
    /\b(?:private|group|channel):[^\s：,;）\]|"']+/g,
    (key) => {
      try {
        const label = resolve(key)
        return label && label !== key ? label : key
      } catch {
        return key
      }
    },
  )
}
