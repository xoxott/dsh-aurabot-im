import type { InboundMessage } from '../../../../src/types/adapter/adapter.ts'
import { isWechatServiceAccount } from '../../../../src/core/config/wechat-service-account.ts'
import { contactDisplayName } from './contact-label.ts'
import { fromOneBot } from './element.ts'

interface MessageEvent {
  message_type: 'group' | 'private'
  user_id: string | number
  group_id?: string | number
  /** 部分网关会在群消息里带群名，有则写入身份目录 */
  group_name?: string
  message: unknown
  message_id?: string | number
  time?: number
  sender?: {
    card?: string
    nickname?: string
    remark?: string
    alias?: string
    account?: string
    wxid?: string
  }
}

export function isMessageEvent(event: unknown): event is MessageEvent {
  if (!event || typeof event !== 'object') return false
  const value = event as Record<string, unknown>
  // message_sent 回显不是收到的消息；user_id=self_id 的回显由 client 按 message_id 过滤
  if (
    value.post_type !== 'message' ||
    value.user_id == null ||
    !(
      value.message_type === 'private' ||
      (value.message_type === 'group' && value.group_id != null)
    )
  )
    return false
  // 公众号 / 微信团队等不是好友私聊，进身份目录只会变成脏数据
  if (value.message_type === 'private') {
    const sender =
      value.sender && typeof value.sender === 'object'
        ? (value.sender as { wxid?: unknown; alias?: unknown })
        : undefined
    if (isWechatServiceAccount(value.user_id, sender?.wxid, sender?.alias)) return false
  }
  return true
}

export function inboundOf(event: MessageEvent): InboundMessage {
  const userId = String(event.user_id)
  const groupId = event.message_type === 'group' ? String(event.group_id) : undefined
  const groupName = String(event.group_name || '').trim()
  return {
    type: event.message_type,
    userId,
    channelId: groupId ?? userId,
    guildId: groupId,
    // 微信：主名 + 可搜微信号（alias/account）；不把内部 wxid_* 当微信号
    userName: contactDisplayName(event.sender, userId),
    ...(groupId && groupName && groupName !== groupId
      ? { channelName: groupName, guildName: groupName }
      : {}),
    messageId: event.message_id == null ? undefined : String(event.message_id),
    timestamp: event.time ? event.time * 1000 : undefined,
    elements: fromOneBot(event.message),
    raw: event,
  }
}

export function recalledMessage(event: unknown) {
  if (!event || typeof event !== 'object') return
  const e = event as Record<string, unknown>
  if (e.post_type !== 'notice' || e.message_id == null) return
  const type =
    e.notice_type === 'group_recall'
      ? 'group'
      : e.notice_type === 'friend_recall'
        ? 'private'
        : undefined
  if (!type) return
  const channel = type === 'group' ? e.group_id : e.user_id
  if (channel != null) return { type, channelId: String(channel), messageId: String(e.message_id) }
}
