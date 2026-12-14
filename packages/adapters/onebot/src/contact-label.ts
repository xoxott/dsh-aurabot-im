/** 从 OneBot sender / 联系人信息拼展示名：备注优先；仅附自定义微信号，不挂 wxid_*。 */

import { isAutoFilledWechatId } from '../../../../src/core/config/wechat-service-account.ts'

type ContactFields = {
  card?: unknown
  nickname?: unknown
  remark?: unknown
  alias?: unknown
  account?: unknown
  wxid?: unknown
}

const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''

/**
 * 可展示、可搜索的微信号。
 * 自定义 alias/account 优先；wxid_* 是微信内部号，搜不到，绝不当成微信号展示。
 */
export function contactAccountLabel(contact: ContactFields | undefined): string {
  for (const value of [contact?.alias, contact?.account, contact?.wxid]) {
    const account = text(value)
    if (account && !isAutoFilledWechatId(account)) return account
  }
  return ''
}

/** 备注 / 群名片 / 昵称是否已解析（不含仅有 wxid/数字 ID 的情况）。 */
export function contactResolved(contact: ContactFields | undefined): boolean {
  return Boolean(text(contact?.remark) || text(contact?.card) || text(contact?.nickname))
}

/**
 * 面板/目录用的主名：备注优先，其次群名片/昵称，最后回退 ID。
 * 不附带微信号，避免再被 displayName 二次拼接成「名 · wxid · wxid」。
 */
export function contactPrimaryName(contact: ContactFields | undefined, fallbackId = ''): string {
  const remark = text(contact?.remark)
  const nick = text(contact?.card) || text(contact?.nickname)
  return remark || nick || text(fallbackId)
}

/**
 * 聊天/历史用的展示名：主名 + 可搜微信号。
 * 没有自定义号时只留主名，绝不把 wxid_* 冒充成微信号。
 */
export function contactDisplayName(contact: ContactFields | undefined, fallbackId = ''): string {
  const name = contactPrimaryName(contact, '')
  const account = contactAccountLabel(contact)
  if (name && account && name !== account) return `${name} · ${account}`
  if (name) return name
  // 仅有内部 wxid、没有昵称时：仍露出 wxid，总比纯数字哈希好认（但不声称它是微信号）
  const auto = text(contact?.alias) || text(contact?.account) || text(contact?.wxid)
  return auto || text(fallbackId)
}
