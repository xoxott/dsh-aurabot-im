/** 从 OneBot sender / 联系人信息拼展示名：备注优先，并附微信号或 wxid。 */

type ContactFields = {
  card?: unknown
  nickname?: unknown
  remark?: unknown
  alias?: unknown
  wxid?: unknown
}

const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''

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

/** 聊天/历史用的展示名：主名 + 微信号（或 wxid），方便一眼认出是谁。 */
export function contactDisplayName(contact: ContactFields | undefined, fallbackId = ''): string {
  const name = contactPrimaryName(contact, '')
  const account = text(contact?.alias) || text(contact?.wxid)
  if (name && account && name !== account) return `${name} · ${account}`
  return name || account || text(fallbackId)
}
