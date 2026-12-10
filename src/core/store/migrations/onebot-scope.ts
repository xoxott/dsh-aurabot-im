/**
 * adapter-onebot 的平台标识从 'qq' 改成 'onebot' 之后，落在磁盘上的老数据还带着旧值：
 *
 *   · bot scope          qq/adapter-onebot
 *   · 房间键             private:123#qq/adapter-onebot、group:777#qq/adapter-onebot
 *   · 平台列             memory_group_reply.platform = 'qq'
 *
 * 这里提供“旧值 → 新值”的纯函数，各个 store 在打开时做一次拷贝迁移，
 * 不做破坏性的原地改写：读不到的老数据也能靠这些函数继续读到。
 */
import { roomKey, roomOf } from '../../bot/room.ts'

const LEGACY_PLATFORM = 'qq'
const CANONICAL_PLATFORM = 'onebot'
const LEGACY_BOT_ID = 'adapter-onebot'

/** qq/adapter-onebot → onebot/adapter-onebot；其它 scope 原样返回。 */
export function canonicalBotScope(scope: unknown): string {
  const text = String(scope ?? '')
  return text === `${LEGACY_PLATFORM}/${LEGACY_BOT_ID}`
    ? `${CANONICAL_PLATFORM}/${LEGACY_BOT_ID}`
    : text
}

/** 旧 scope 对应的当前 scope；本来就不是老值就返回空字符串。 */
export function legacyBotScope(scope: unknown): string {
  const text = String(scope ?? '')
  return text === `${CANONICAL_PLATFORM}/${LEGACY_BOT_ID}`
    ? `${LEGACY_PLATFORM}/${LEGACY_BOT_ID}`
    : ''
}

export const legacyPlatform = LEGACY_PLATFORM
export const canonicalPlatform = CANONICAL_PLATFORM
export const legacyBotId = LEGACY_BOT_ID

/** 旧房间键换成新房间键；不是 adapter-onebot 的房间原样返回。 */
export function canonicalRoomRef(key: unknown): string {
  const text = String(key ?? '')
  const room = roomOf(text)
  if (!room || room.platform !== LEGACY_PLATFORM || room.botId !== LEGACY_BOT_ID) return text
  return roomKey({
    type: room.kind,
    id: room.id,
    platform: CANONICAL_PLATFORM,
    botId: room.botId,
  })
}

/**
 * 深度改写记忆状态里的房间键：字符串值、数组、对象的 key 都过一遍。
 *
 * 记忆库里有 items[].chatId、relations[].chatId、chats / shortTerm 这类
 * “把房间键当对象 key”的结构，只改值会漏掉后者。
 */
export function canonicalRoomRefs<T>(value: T): T {
  if (typeof value === 'string') return canonicalRoomRef(value) as unknown as T
  if (Array.isArray(value)) return value.map((item) => canonicalRoomRefs(item)) as unknown as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>))
      out[canonicalRoomRef(key)] = canonicalRoomRefs(item)
    return out as T
  }
  return value
}
