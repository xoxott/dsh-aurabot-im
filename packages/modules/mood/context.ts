import { cleanText } from '../../../src/core/support/util/text.ts'

const REASON_TTL_MS = 3 * 3600_000
const HOUR = 3600_000

/** 理由时效按桶粗化（刚才 / 今天早些时候），避免每分钟改写打断前缀缓存。 */
export function moodReason(state, value, base, now = Date.now()) {
  const at = Number(state.reasonAt ?? state.at)
  const age = now - at
  if (
    !state.reason ||
    !Number.isFinite(at) ||
    at <= 0 ||
    age < 0 ||
    age >= REASON_TTL_MS ||
    Math.abs(value - base) <= 1
  )
    return ''
  const elapsed = age < HOUR ? '刚才' : '今天早些时候'
  return `，${elapsed}因为${cleanText(state.reason)}`
}
