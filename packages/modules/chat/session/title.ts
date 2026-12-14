import { isAutoFilledWechatId } from '../../../../src/core/config/wechat-service-account.ts'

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
