/** 从 OneBot sender / 联系人信息拼展示名：备注优先，并附微信号或 wxid。 */

type ContactFields = {
  card?: unknown
  nickname?: unknown
  remark?: unknown
  alias?: unknown
  wxid?: unknown
}

const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '')

export function contactDisplayName(contact: ContactFields | undefined, fallbackId = ''): string {
  const remark = text(contact?.remark)
  const nick = text(contact?.card) || text(contact?.nickname)
  const name = remark || nick
  const wechatId = text(contact?.alias)
  const wxid = text(contact?.wxid)
  const account = wechatId || wxid
  if (name && account && name !== account) return `${name} · ${account}`
  return name || account || text(fallbackId)
}
