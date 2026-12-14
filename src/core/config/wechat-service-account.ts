/** 微信系统号 / 公众号：不应进入私聊会话与身份目录。 */
const SYSTEM = new Set([
  'weixin',
  'newsapp',
  'filehelper',
  'fmessage',
  'medianote',
  'floatbottle',
  'qmessage',
  'qqmail',
  'tmessage',
  'mphelper',
  'weixinguanhaozhushou',
])

/** 任一字段像公众号（gh_）或微信内置号时视为服务号，不是可授权好友。 */
export function isWechatServiceAccount(...values: unknown[]): boolean {
  for (const raw of values) {
    const value = String(raw ?? '').trim()
    if (!value) continue
    const lower = value.toLowerCase()
    if (lower.startsWith('gh_')) return true
    if (SYSTEM.has(lower)) return true
  }
  return false
}
