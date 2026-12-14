/** 微信系统号 / 公众号：不应进入私聊会话、身份目录与好友候选。 */
const SYSTEM = new Set([
  // 与 wxbot SYSTEM_ACCOUNTS 对齐，再补上它漏掉、但通讯录里常混进来的助手号
  'weixin',
  'newsapp',
  'filehelper',
  'fmessage',
  'medianote',
  'floatbottle',
  'qmessage',
  'qqmail',
  'qqsafe',
  'tmessage',
  'voip',
  'brandsessionholder',
  'brandservicesessionholder',
  'notifymessage',
  'opencustomerservicemsg',
  'notification_messages',
  'qqfriend',
  'lbsapp',
  'shakeapp',
  'readerapp',
  'blogapp',
  'masssendapp',
  'feedsapp',
  'voipapp',
  'cardpackage',
  'voicevoipapp',
  'voiceinputapp',
  'linkedinplugin',
  'officialaccounts',
  'weibo',
  'mphelper',
  'weixinguanhaozhushou',
])

/** 银行 / 运营商一类「看起来像微信号、实则客服会话」的常见前缀 */
const SERVICE_PREFIX = /^(cmb|icbc|ccb|abc|boc|psbc|comm|spdb|cib|cmbc|hxb|gdb|ceb|bjbank|shbank|10086|10010|10000)\d/i

/** 任一字段像公众号（gh_）或微信内置号时视为服务号，不是可授权好友。 */
export function isWechatServiceAccount(...values: unknown[]): boolean {
  for (const raw of values) {
    const value = String(raw ?? '').trim()
    if (!value) continue
    const lower = value.toLowerCase()
    if (lower.startsWith('gh_')) return true
    if (SYSTEM.has(lower)) return true
    if (lower.endsWith('helper') || lower.includes('guanhaozhushou')) return true
    if (SERVICE_PREFIX.test(lower)) return true
  }
  return false
}
