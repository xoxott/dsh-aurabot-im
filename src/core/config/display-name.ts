/**
 * 联系人的显示名。
 *
 * 规则：备注优先；但备注"坏了"就用昵称。
 *
 * 为什么需要这条：微信的备注字段不支持 emoji，服务端会把 emoji 换成 `?`
 * （实测原始字节就是 0x3f）。例如某联系人备注是 `?YQXMZ?`，
 * 而昵称是「༺氧气小盟主༻」——直接显示备注会变成一串看着像乱码的东西。
 */
export function displayName(
  remark: string | undefined,
  nick: string | undefined,
  id: string,
): string {
  const r = String(remark || '').trim()
  const n = String(nick || '').trim()
  if (r && !/[?\ufffd]/.test(r)) return r
  if (n) return n
  return r || id
}
