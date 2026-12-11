export interface LoginInfo {
  user_id?: string | number
  nickname?: string
  wxid?: unknown
}

/** 配置里填的可能是数字 user_id，也可能是更好认的微信号 / 昵称，三种都认 */
export function matchesAccount(expected: string, info: LoginInfo | undefined) {
  const value = String(expected ?? '')
  const uin = String(info?.user_id ?? '')
  const wxid = String(info?.wxid ?? '')
  const nick = String(info?.nickname ?? '')
  return (
    (Boolean(uin) && value === uin) ||
    (Boolean(wxid) && value === wxid) ||
    (Boolean(nick) && value === nick)
  )
}
