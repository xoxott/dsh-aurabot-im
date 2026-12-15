import { isAutoFilledWechatId } from '../../../../src/core/config/wechat-service-account.ts'
import { peerFromNickname, searchableWechatId } from '../../../../src/core/bot/chat-label.ts'

/**
 * 会话侧栏标题用的对方名。
 * 可保留「主名 · 自定义微信号」；自动号 wxid_* 搜不到，不当微信号挂上去。
 */
export function sessionPeerLabel(chat: { nickname?: string; userId?: string }) {
  const id = String(chat.userId || '')
  const raw = String(chat.nickname || '').trim()
  if (!raw || raw === id) return id
  const cut = raw.indexOf(' · ')
  if (cut <= 0) return raw
  const primary = raw.slice(0, cut).trim()
  const account = raw.slice(cut + 3).trim()
  if (!account || isAutoFilledWechatId(account)) return primary || id
  return primary ? `${primary} · ${account}` : account
}

/** 从已落盘标题里取出「私聊 · 」后的对方标签。 */
export function peerFromSessionTitle(title: string) {
  const bare = String(title || '')
    .replace(/（调试）$/, '')
    .trim()
  const marker = '私聊 · '
  const at = bare.lastIndexOf(marker)
  return at >= 0 ? bare.slice(at + marker.length).trim() : ''
}

/**
 * 在旧标题与通讯录补全名之间选更好的对方标签。
 * lookedUp 来自 getUser/好友表（可含可搜微信号）。
 */
export function preferSessionPeerLabel(
  prevTitle: string,
  userId: string,
  lookedUp = '',
): string {
  const id = String(userId || '')
  const fromTitle = sessionPeerLabel({
    nickname: peerFromSessionTitle(prevTitle) || lookedUp,
    userId: id,
  })
  const fromLookup = sessionPeerLabel({ nickname: lookedUp, userId: id })
  const candidates = [fromTitle, fromLookup].filter(Boolean)
  let best = fromTitle || id
  for (const candidate of candidates) {
    if (privateSessionTitleScore(candidate, id) > privateSessionTitleScore(best, id))
      best = candidate
  }
  return best
}

/** 标题质量：越高越好。用于决定是否用新标题覆盖旧脏数据。 */
export function privateSessionTitleScore(title: string, userId: string) {
  const bare = String(title || '')
    .replace(/（调试）$/, '')
    .trim()
  if (!bare) return 0
  // 只评「私聊 · 」后的对方标签，避免把「onebot 私聊 · 温」误判成带微信号
  const marker = '私聊 · '
  const at = bare.lastIndexOf(marker)
  const peer = (at >= 0 ? bare.slice(at + marker.length) : bare).trim()
  if (!peer) return 0
  if (userId && (peer === String(userId) || bare.endsWith(String(userId)))) return 0
  const cut = peer.indexOf(' · ')
  if (cut > 0) {
    const account = peer.slice(cut + 3).trim()
    if (isAutoFilledWechatId(account)) return 1
    if (account) return 3
  }
  return 2
}

/** 已落盘标题是否仍是脏数据（纯 ID / 挂着搜不到的 wxid_）。 */
export function dirtyPrivateSessionTitle(title: string, userId: string) {
  return privateSessionTitleScore(title, userId) <= 1
}

/** 侧栏可读短名：不要纯数字 ID / wxid_。 */
export function readableSessionTag(value: unknown, userId = ''): string {
  const text = String(value ?? '').trim()
  const id = String(userId || '').trim()
  if (!text || text === id || /^\d+$/.test(text) || isAutoFilledWechatId(text)) return ''
  return text
}

/**
 * 从「主名 · 微信号」展示串里抽出侧栏用的机器人/对方短名。
 * 优先主名，其次可搜微信号；绝不回落数字 ID。
 */
export function displayLabelFromContact(nickname: unknown, userId = ''): string {
  const uid = String(userId || '').trim()
  const peered = peerFromNickname(nickname, uid)
  return (
    readableSessionTag(peered.name, uid) ||
    peered.account ||
    readableSessionTag(sessionPeerLabel({ nickname: String(nickname || ''), userId: uid }), uid)
  )
}

/**
 * 机器人侧栏短标签：昵称 > 可搜微信号。
 * 不用数字 selfId / 适配器 id，避免侧栏出现「onebot · 3336893712 · 主人私聊」。
 */
export function botSessionLabel(bot: {
  id?: string
  selfId?: string
  user?: { nick?: string; name?: string; account?: string }
} | null) {
  if (!bot) return ''
  const selfId = String(bot.selfId || '').trim()
  const nick = readableSessionTag(bot.user?.nick || bot.user?.name, selfId)
  if (nick) return nick
  return searchableWechatId(bot.user?.account)
}

/**
 * 主人私聊侧栏标题：带上机器人昵称 + 主人可搜微信号，避免多机器人撞名，也不挂数字 ID。
 * 例：onebot · 观山海 · 主人私聊（wen_real88）
 */
export function ownerSessionTitle(opts: {
  platform?: string
  ownerName?: string
  /** 已含尾部「 · 」的人格前缀；根目录人格传空串 */
  personaPrefix?: string
  botLabel?: string
  ownerAccount?: string
}) {
  const platform = String(opts.platform || 'onebot').trim() || 'onebot'
  const owner = String(opts.ownerName || '主人').trim() || '主人'
  const who = String(opts.personaPrefix || '')
  const bot = readableSessionTag(opts.botLabel) || searchableWechatId(opts.botLabel)
  const account = searchableWechatId(opts.ownerAccount)
  const mid = bot ? `${bot} · ` : ''
  const suffix = account ? `（${account}）` : ''
  return `${platform} · ${who}${mid}${owner}私聊${suffix}`
}

/** 主人侧栏括号：只放可搜微信号，不放昵称或数字 ID。 */
export function ownerAccountForTitle(chat: { nickname?: string; userId?: string }, userId = '') {
  const uid = String(userId || chat.userId || '').trim()
  return peerFromNickname(chat.nickname, uid).account
}

/**
 * 主人私聊标题是否仍难辨认：缺机器人短名、中间挂了数字 ID、或括号里是昵称/数字。
 */
export function dirtyOwnerSessionTitle(title: string) {
  const bare = String(title || '')
    .replace(/（调试）$/, '')
    .trim()
  if (!bare) return true
  if (/ · \d+ · .+私聊/.test(bare)) return true
  if (/私聊（\d+）$/.test(bare)) return true
  if (/私聊（[^）]*[\u3400-\u9fff][^）]*）$/.test(bare)) return true
  // 已有可读机器人名（平台 · 名 · 主人私聊）
  if (/ · .+ · .+私聊/.test(bare)) return false
  // 仅有可搜微信号括号也算可辨
  if (/私聊（[A-Za-z][\w.-]{4,}）$/.test(bare)) return false
  return true
}
