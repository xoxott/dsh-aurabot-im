/**
 * 联系人的显示名。
 *
 * 规则：备注优先，其次昵称，最后 ID。
 *
 * 曾经的误解：以为备注里的问号是 emoji 被服务端替换。
 * 实际是字段映射错了——字段 3/4 是昵称的拼音首字母与全拼，
 * 真正的备注在字段 10。字段修正后备注就是原始内容，不需要任何猜测。
 */
export function displayName(
  remark: string | undefined,
  nick: string | undefined,
  id: string,
): string {
  const r = String(remark || '').trim()
  const n = String(nick || '').trim()
  return r || n || id
}
