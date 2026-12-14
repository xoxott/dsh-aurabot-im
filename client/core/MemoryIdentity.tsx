import React from './ui/react.ts'
import { cx } from './ui/ui.ts'

const MEMORY_CAPACITY_DEFAULT = { auto: 2000, event: 600, diary: 400 }

const MEMORY_PAGE_SIZE = 60

const memoryCapacity = (value) =>
  Object.fromEntries(
    Object.entries(MEMORY_CAPACITY_DEFAULT).map(([key, fallback]) => {
      const n = Number(value?.[key])
      return [
        key,
        value?.[key] != null && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : fallback,
      ]
    }),
  )

const resizeMemoryCapacity = (current, total) => {
  const values = memoryCapacity(current)
  let weights = Object.values(values)
  let sum = weights.reduce((a, n) => a + n, 0)
  if (!sum) {
    weights = Object.values(MEMORY_CAPACITY_DEFAULT)
    sum = 3000
  }
  const limits = weights.map((n) => Math.floor((n * total) / sum))
  let extra = total - limits.reduce((a, n) => a + n, 0)
  while (extra-- > 0) {
    let best = 0
    for (let i = 1; i < weights.length; i++)
      if (weights[i] * (limits[best] + 1) > weights[best] * (limits[i] + 1)) best = i
    limits[best]++
  }
  return Object.fromEntries(Object.keys(MEMORY_CAPACITY_DEFAULT).map((key, i) => [key, limits[i]]))
}

const SOURCE = {
  tool: 'ta自己记的',
  auto: '每日整理',
  diary: '空间日记',
  panel: '你加的',
  event: 'ta的经历',
  import: '导入的',
  abstract: '长期印象',
}

const PERSON_FIELDS = [
  ['alias', '称呼'],
  ['style', '说话方式'],
  ['persona', '性格'],
  ['handle', '怎么相处'],
  ['text', '小档案'],
]

// 显示优先级：备注/昵称 → 微信号 → userId（微信号只是便于辨认，不该盖住真名）
const personName = (p) => p.name || p.alias || p.qq

const memoryDate = (at) => {
  if (!at) return '时间未知'
  const d = new Date(at)
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const gistSource = (id) =>
  String(id || '').startsWith('group:')
    ? '群 ' + String(id).slice(6)
    : String(id || '').startsWith('private:')
      ? '私聊 ' + String(id).slice(8)
      : id || '来源未知'

const gistLevel = (g) =>
  g.kind === 'seen' ? '看过的内容' : g.level === 1 ? '梗概' : g.level === 2 ? '印象' : '其他'

const memoryEnded = (m) => Boolean(m.invalidAt || (m.validUntil && m.validUntil <= Date.now()))

/**
 * 列表里会单独标 [aboutName]，但每日整理常把「温（1186774797）」写进正文开头。
 * 展示时去掉与 about / aboutName 重复的主语前缀，避免 [温] 温（1186774797）叠两遍。
 */
const memoryBodyText = (m) => {
  let text = String(m?.displayText || m?.text || '')
  const name = String(m?.aboutName || '').trim()
  const id = String(m?.about || '').trim()
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (name) {
    const idPart = id ? `(?:\\s*[（(]\\s*${esc(id)}\\s*[）)])?` : ''
    text = text.replace(new RegExp(`^${esc(name)}${idPart}\\s*`), '')
  } else if (id) {
    text = text.replace(new RegExp(`^(?:${esc(id)}\\s*|[（(]\\s*${esc(id)}\\s*[）)]\\s*)`), '')
  }
  return text
}

const FACES = ['#4d7fc4', '#3e9c8f', '#8a6fc0', '#c07a4d', '#c05f7e', '#5f8f4e']

const faceColor = (qq) =>
  FACES[[...String(qq)].reduce((n, c) => n + c.charCodeAt(0), 0) % FACES.length]

function PersonFace({ p, big = false }) {
  const name = personName(p)
  return (
    <span
      className={cx('ab-pm-face', big && 'big')}
      style={{ background: faceColor(p.qq) }}
      aria-hidden="true"
    >
      {[...name][0] || '?'}
    </span>
  )
}

export {
  MEMORY_CAPACITY_DEFAULT,
  MEMORY_PAGE_SIZE,
  memoryCapacity,
  resizeMemoryCapacity,
  SOURCE,
  PERSON_FIELDS,
  personName,
  memoryDate,
  gistSource,
  gistLevel,
  memoryEnded,
  memoryBodyText,
  FACES,
  faceColor,
  PersonFace,
}
