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
  'exmail_tool',
  'facebookapp',
  'wxid_local_bot',
])

/**
 * 银行 / 运营商 / 支付与电商客服一类：
 * 通讯录里常混成「像微信号」的会话，不是可授权真人好友。
 * 允许前缀后跟字母或数字（如 cmb400…、cmbchina1、pingan95588）。
 */
const SERVICE_PREFIX =
  /^(?:(?:cmb|icbc|ccb|abc|boc|psbc|comm|spdb|cib|cmbc|hxb|gdb|ceb|bjbank|shbank|bos|citic|cmsb|cgb|hzbank|njcb|nbcb|cdrcb|cqrcb)(?:china|bank)?|pingan|alipay|taobao|tmall|jdcom|jingdong|meituan|didi|10086|10010|10000)[a-z0-9_-]*\d/i

/** 客服热线号整段当微信号（95588、4008205555） */
const SERVICE_HOTLINE = /^(?:955\d{2}|400\d{6,9})$/

/** 企业微信客服 / openim 会话 */
const OPEN_IM = /(?:^|@)openim$/i

/** 任一字段像公众号（gh_）或微信内置号时视为服务号，不是可授权好友。 */
export function isWechatServiceAccount(...values: unknown[]): boolean {
  for (const raw of values) {
    const value = String(raw ?? '').trim()
    if (!value) continue
    const lower = value.toLowerCase()
    if (lower.startsWith('gh_')) return true
    if (SYSTEM.has(lower)) return true
    if (lower.endsWith('helper') || lower.includes('guanhaozhushou')) return true
    if (OPEN_IM.test(lower)) return true
    if (SERVICE_HOTLINE.test(lower)) return true
    if (SERVICE_PREFIX.test(lower)) return true
  }
  return false
}

/** wxbot 后台 filler 只认这类；自定义微信号要靠面板 getUser 点查。 */
export function isAutoFilledWechatId(value: unknown): boolean {
  return /^wxid_[A-Za-z0-9_-]+$/i.test(String(value ?? '').trim())
}
