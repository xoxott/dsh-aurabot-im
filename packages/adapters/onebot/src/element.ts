import {
  h,
  normalize,
  type Element,
  type ElementSource,
} from '../../../../src/core/message/element/element.ts'

import { isStickerSegment } from './message/parse.ts'
import { oneBotSegments, type OneBotSegment } from './cq.ts'
export type { OneBotSegment } from './cq.ts'

const ONEBOT_TO_TYPE: Record<string, string> = {
  text: 'text',
  at: 'at',
  image: 'image',
  mface: 'image',
  record: 'voice',
  video: 'video',
  file: 'file',
  face: 'face',
  reply: 'quote',
  forward: 'forward',
  node: 'forward',
  poke: 'onebot:poke',
}

const TYPE_TO_ONEBOT: Record<string, string> = {
  text: 'text',
  at: 'at',
  image: 'image',
  voice: 'record',
  video: 'video',
  file: 'file',
  quote: 'reply',
  poke: 'poke',
  'onebot:poke': 'poke',
  forward: 'forward',
}

export function supportsOneBotElement(type: string) {
  return type === 'br' || Object.hasOwn(TYPE_TO_ONEBOT, type)
}

export function fromOneBot(segments: unknown): Element[] {
  const out: Element[] = []
  for (const raw of oneBotSegments(segments)) {
    const type = ONEBOT_TO_TYPE[String(raw.type)] || String(raw.type || 'text')
    const data = { ...(raw.data || {}) }
    if (type === 'text') {
      out.push(h.text(String(data.text ?? '')))
      continue
    }
    if (type === 'image' || type === 'voice' || type === 'video' || type === 'file') {
      // 微信 OneBot 常只给 file id（不是 http/路径）。url 与 file 必须分开留着，
      // 否则 elementBytes 只会把 id 当网址拉，永远走不到 get_image / get_video。
      const file = String(data.file ?? data.file_id ?? data.id ?? '').trim()
      const url = String(data.url ?? '').trim()
      const fetchable = (s: string) => /^(?:https?:|base64:\/\/|data:|file:)/i.test(s)
      const attrs: Record<string, unknown> = {}
      if (type === 'file') {
        // 文件：fileid 不能塞进 url，否则 read_file 会当成直链跳过 get_file
        if (url && fetchable(url)) attrs.url = url
        else if (file && fetchable(file)) attrs.url = file
        if (file && !fetchable(file)) {
          attrs.file = file
          attrs.id = String(data.id ?? data.file_id ?? file)
        } else if (data.id || data.file_id) {
          attrs.id = String(data.id ?? data.file_id)
        }
      } else {
        if (url) attrs.url = url
        else if (file) attrs.url = file
        if (file) attrs.file = file
      }
      if (data.name) attrs.name = data.name
      if (data.size != null) attrs.size = data.size
      if (data.file_size != null) attrs.file_size = data.file_size
      if (isStickerSegment(raw)) {
        attrs.sticker = true
        if (data.summary) attrs.alt = String(data.summary)
        if (data.emoji_id || data.emojiId) {
          attrs['qq:emoji'] = String(data.emoji_id || data.emojiId)
          attrs['qq:pack'] = String(data.emoji_package_id ?? data.emojiPackageId ?? '')
          attrs['qq:key'] = String(data.key ?? '')
        }
      }
      out.push(h(type, attrs))
      continue
    }
    if (type === 'at') {
      out.push(h('at', { id: String(data.qq ?? ''), ...(data.name ? { name: data.name } : {}) }))
      continue
    }
    out.push(h(type, data))
  }
  return normalize(out)
}

export function toOneBot(source: ElementSource): OneBotSegment[] {
  return normalize(source).flatMap<OneBotSegment>((element) => {
    if (element.type === 'br') return [{ type: 'text', data: { text: '\n' } }]
    if (element.type === 'qq:card')
      return { type: String(element.attrs.type), data: { ...element.attrs.data } }
    const type = TYPE_TO_ONEBOT[element.type]
    if (!type) return element.children ? toOneBot(element.children) : []
    if (type === 'forward' && !element.attrs.id && element.children)
      return toOneBot(element.children).map((segment) =>
        segment.type === 'poke' ? { type: 'text', data: { text: '[戳一戳]' } } : segment,
      )
    if (element.type === 'text')
      return { type: 'text', data: { text: String(element.attrs.content ?? '') } }
    if (element.type === 'at') return { type: 'at', data: { qq: String(element.attrs.id ?? '') } }
    if (
      element.type === 'image' ||
      element.type === 'voice' ||
      element.type === 'video' ||
      element.type === 'file'
    ) {
      const url = String(element.attrs.url ?? element.attrs.file ?? '')
      const file = url.replace(/^data:[\w.+/-]+;base64,/i, 'base64://')
      if (element.type === 'image' && String(element.attrs.sticker) === 'true') {
        const summary = String(element.attrs.alt || '[表情]')
        if (element.attrs['qq:emoji'])
          return {
            type,
            data: {
              emoji_id: String(element.attrs['qq:emoji']),
              emoji_package_id: Number(element.attrs['qq:pack']) || 0,
              key: String(element.attrs['qq:key'] || ''),
              summary,
            },
          }
        if (!file.trim()) return []
        return { type, data: { file, sub_type: 1, summary } }
      }
      if (!file.trim()) return []
      return {
        type,
        data:
          element.type === 'file' && element.attrs.name
            ? { file, name: String(element.attrs.name) }
            : { file },
      }
    }
    if (element.type === 'quote')
      return { type: 'reply', data: { id: String(element.attrs.id ?? '') } }
    return { type, data: { ...element.attrs } }
  })
}
