import type { Message } from '../../../src/types/adapter/bot.ts'
import type { Element } from '../../../src/types/core/element.ts'
import { formatXmlAttrs } from './format/prompt-message.ts'

export function identityNote(platform: string, selfId: string) {
  return `【发言身份】${platform || '未知平台'} · ${selfId || '未确认'}。role="bot"/from="你"=你，from="对方"=对面。`
}

export function selfIdSet(selfId: string | string[] | undefined | null) {
  return new Set(
    (Array.isArray(selfId) ? selfId : [selfId])
      .map((id) => String(id || '').trim())
      .filter(Boolean),
  )
}

const labels: Record<string, string> = {
  image: '图片',
  voice: '语音',
  file: '文件',
  video: '视频',
  forward: '合并转发',
  face: '表情',
}

function describe(elements: Element[], mentions: Set<string>): string {
  return elements
    .map(({ type, attrs, children }) => {
      if (type === 'text') return String(attrs.content ?? '')
      if (type === 'at') {
        const id = String(attrs.id ?? '').trim()
        const name = String(attrs.name ?? '').trim()
        if (id) {
          mentions.add(id)
          return `<at${formatXmlAttrs([
            ['id', id],
            ['name', name],
          ])}/>`
        }
        return '@' + (name || '全体成员')
      }
      if (type === 'quote') {
        const qid = String(attrs.id ?? '').trim()
        return qid ? `<quote${formatXmlAttrs([['id', qid]])}/>` : '[引用消息]'
      }
      if (type === 'br') return ' '
      return labels[type] ? '[' + labels[type] + ']' : describe(children ?? [], mentions)
    })
    .join('')
}

export function historyBeforeTurn(messages: Message[], currentIds: ReadonlySet<string>) {
  const ordered = [...messages].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
  const firstCurrent = ordered.findIndex((message) => currentIds.has(String(message.id)))
  return firstCurrent < 0 ? ordered : ordered.slice(0, firstCurrent)
}

/** 微信多端同步/会话状态通知，不是聊天内容（HandOff、朋友圈状态、lastMessage 等）。 */
export function isProtocolNoise(text: string) {
  const raw = String(text || '')
  if (/^\s*<msg[^>]*>\s*<op\b/i.test(raw)) return true
  return /HandOffMaster|MomentsTimelineStatus|<name>\s*lastMessage\s*<\/name>/i.test(raw)
}

function historyText(message: Message, mentions: Set<string>) {
  const content = message.elements?.length
    ? describe(message.elements, mentions)
    : message.content || ''
  const text = content.replace(/\s+/g, ' ').trim().slice(0, 160)
  if (!text || isProtocolNoise(text) || isProtocolNoise(content)) return ''
  return text
}

export function flatHistory(
  messages: Message[],
  selfId: string | string[],
  options: { channelType?: string; clockLabel?: (at: number) => string } = {},
) {
  const selves = selfIdSet(selfId)
  return messages.flatMap((message) => {
    if (!message) return []
    const mentions = new Set<string>()
    const text = historyText(message, mentions)
    if (!text) return []
    const userId = String(message.userId ?? '').trim()
    const userName = String(message.userName ?? '').trim() || userId
    const rawId = String(message.id ?? '').trim()
    const msgId = rawId && rawId !== '0' ? rawId : ''
    const mine = Boolean(userId && selves.has(userId))
    const time =
      message.createdAt && options.clockLabel ? options.clockLabel(message.createdAt) : ''
    const attrs = formatXmlAttrs([
      ['id', msgId],
      ['userId', userId],
      ['userName', userName],
      ['role', mine ? 'bot' : ''],
      ['from', mine ? '你' : '对方'],
      ['time', time],
      ['mentioned', [...selves].some((id) => mentions.has(id)) ? 'true' : ''],
    ])
    return [`<message${attrs}>${text}</message>`]
  })
}

/**
 * 新会话补看专用：不要用可投递的 <message> 外壳。
 * 否则模型容易把「你以前发过的话」原样抄进新回复，微信多发一截、DSH 会话又对不上。
 */
export function formatSeedHistory(
  messages: Message[],
  selfId: string | string[],
  options: { clockLabel?: (at: number) => string } = {},
): { lines: string[]; botTexts: string[] } {
  const selves = selfIdSet(selfId)
  const lines: string[] = []
  const botTexts: string[] = []
  for (const message of messages) {
    if (!message) continue
    const mentions = new Set<string>()
    const text = historyText(message, mentions)
    if (!text) continue
    const userId = String(message.userId ?? '').trim()
    const userName = String(message.userName ?? '').trim()
    const mine = Boolean(userId && selves.has(userId))
    const time =
      message.createdAt && options.clockLabel ? options.clockLabel(message.createdAt) : ''
    // wxid_ / 纯数字 id 不当名字挂出去，避免补看行变成「对方:wxid_xxx」
    const peerLabel =
      userName &&
      userName !== userId &&
      !/^\d+$/.test(userName) &&
      !/^wxid_[A-Za-z0-9_-]+$/i.test(userName)
        ? userName
        : ''
    const who = mine ? '你' : peerLabel ? `对方:${peerLabel}` : '对方'
    lines.push(`${time ? time + ' ' : ''}[${who}] ${text}`)
    if (mine) botTexts.push(text)
  }
  return { lines, botTexts }
}
