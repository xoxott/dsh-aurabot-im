import { isAutoFilledWechatId } from '../../../src/core/config/wechat-service-account.ts'

/** 通讯录 / 白名单行展示用的字段。 */
export type ContactLabelFields = {
  name?: string
  remark?: string
  nick?: string
  alias?: string
  wxid?: string
  account?: string
  resolved?: boolean
}

const text = (value: unknown) => String(value ?? '').trim()

/** 可搜微信号；wxid_* 搜不到，不当成微信号。 */
export function searchableAccount(fields: ContactLabelFields | undefined): string {
  for (const value of [fields?.alias, fields?.account]) {
    const account = text(value)
    if (account && !isAutoFilledWechatId(account)) return account
  }
  return ''
}

/**
 * 主标题：备注 > 微信昵称 > 微信号 > 微信内部号(wxid) > 数字 id。
 * 绝不用 wxid_* / 纯数字哈希冒充「名字」。
 */
export function contactTitle(id: string, fields: ContactLabelFields | undefined = {}): string {
  const uid = text(id)
  const remark = text(fields.remark)
  const nick = text(fields.nick)
  const account = searchableAccount(fields)
  const wxid = text(fields.wxid)
  let name = text(fields.name)
  // 脏缓存 / 适配器把 wxid 或裸 id 写进了 name
  if (!name || name === uid || isAutoFilledWechatId(name) || name === wxid) name = ''
  if (name === account) name = ''
  return remark || nick || name || account || (isAutoFilledWechatId(wxid) ? wxid : '') || uid
}

/**
 * 副标题：补主标题没露出的下一档身份（昵称 / 微信号 / wxid / 数字 id）。
 */
export function contactDetail(id: string, fields: ContactLabelFields | undefined = {}): string {
  const uid = text(id)
  const title = contactTitle(uid, fields)
  const nick = text(fields.nick)
  const account = searchableAccount(fields)
  const wxid = text(fields.wxid)
  const parts: string[] = []
  if (nick && nick !== title) parts.push(nick)
  if (account && account !== title && !parts.includes(account)) parts.push(account)
  else if (wxid && wxid !== title && isAutoFilledWechatId(wxid) && !parts.includes(wxid))
    parts.push(wxid)
  // 上面都没有可认身份时，再露出数字哈希
  if (!parts.length && uid && uid !== title && !isAutoFilledWechatId(uid)) parts.push(uid)
  return parts.join(' · ')
}
