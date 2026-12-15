import { displayName } from '../../../../src/core/config/display-name.ts'
import {
  isAutoFilledWechatId,
  isWechatServiceAccount,
} from '../../../../src/core/config/wechat-service-account.ts'
import type { Guild, User } from '../../../../src/types/adapter/bot.ts'

export { isWechatServiceAccount }

export interface NormalizedContact {
  id: string
  wxid: string
  alias: string
  account: string
  name: string
  remark: string
  nick: string
  resolved: boolean
}

export interface NormalizedGroup {
  id: string
  wxid: string
  name: string
  remark: string
  nick: string
  resolved: boolean
}

/** 名字是否还只是裸 ID（早期 OneBot 把哈希写进了 name） */
export function bareIdName(name: string | undefined, id: string): boolean {
  const clean = String(name || '').trim()
  return !clean || clean === String(id)
}

/**
 * 统一解析适配器返回的好友/用户对象：
 * - 备注与昵称优先取 raw，避免把适配器回退成的数字 ID 误判成「已解析名字」；
 * - 同时暴露 wxid / alias / account，供白名单、私聊权限、身份目录共用，避免三处逻辑漂移。
 */
export function normalizeContactUser(u: User): NormalizedContact {
  const id = String(u.id ?? '')
  const raw = (u.raw || {}) as {
    wxid?: unknown
    alias?: unknown
    remark?: unknown
    nickname?: unknown
  }
  const wxid = String(raw.wxid ?? '').trim()
  const alias = String(raw.alias ?? '').trim()
  const account = alias || wxid || String(u.account ?? '').trim()
  const remark = String(raw.remark ?? '').trim()
  const rawNick = String(raw.nickname ?? u.nick ?? '').trim()
  // 兼容非 OneBot 适配器：raw 里可能没有 remark/nickname，仅 u.name 带真实名（不等于 id）
  const fallbackName = !remark && !rawNick && !bareIdName(u.name, id) ? String(u.name).trim() : ''
  const nick = rawNick || fallbackName
  const resolved = Boolean(remark || nick)
  // 未解析时：可搜微信号 > wxid_* > 数字 id；绝不用 wxid 冒充「已解析名字」
  const searchable = alias && !isAutoFilledWechatId(alias) ? alias : ''
  const unresolvedLabel = searchable || (wxid && isAutoFilledWechatId(wxid) ? wxid : '') || id
  return {
    id,
    wxid,
    alias,
    account,
    name: resolved ? displayName(remark, nick, id) : unresolvedLabel,
    remark: remark && remark !== nick ? remark : '',
    nick,
    resolved,
  }
}

/** 统一解析群/频道对象，过滤未解析的裸 ID 与 @chatroom 占位名 */
export function normalizeGuild(g: Guild): NormalizedGroup {
  const id = String(g.id ?? '')
  const raw = (g.raw || {}) as { wxid?: unknown }
  const rawName = String(g.name ?? '').trim()
  const resolved = Boolean(rawName && rawName !== id && !rawName.includes('@chatroom'))
  return {
    id,
    wxid: String(raw.wxid ?? '').trim(),
    name: resolved ? rawName : id,
    remark: '',
    nick: resolved ? rawName : '',
    resolved,
  }
}
