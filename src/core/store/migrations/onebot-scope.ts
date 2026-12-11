/**
 * adapter-onebot 的平台标识改名之后，落在磁盘上的老数据还带着旧值：
 *
 *   · bot scope          <旧平台>/adapter-onebot
 *   · 房间键             private:123#<旧平台>/adapter-onebot
 *   · 平台列             memory_group_reply.platform = 旧平台
 *
 * 「旧值 → 新值」的对照常量放在 config/state/legacy-adapter-platform.ts
 * （那里是核心层平台迁移的白名单），这里只做纯函数：各个 store 打开时做一次
 * 拷贝迁移，不做破坏性的原地改写，读不到的老数据也能靠这些函数继续读到。
 */
import { roomKey, roomOf } from '../../bot/room.ts'
import {
  CANONICAL_ADAPTER_PLATFORM,
  LEGACY_ADAPTER_BOT_ID,
  LEGACY_ADAPTER_PLATFORM,
  isOneBotAdapterBotId,
} from '../../config/state/legacy-adapter-platform.ts'

export const legacyPlatform = LEGACY_ADAPTER_PLATFORM
export const canonicalPlatform = CANONICAL_ADAPTER_PLATFORM
export const legacyBotId = LEGACY_ADAPTER_BOT_ID
export { isOneBotAdapterBotId }

function splitScope(scope: string) {
  const slash = scope.indexOf('/')
  return slash < 0 ? null : { platform: scope.slice(0, slash), botId: scope.slice(slash + 1) }
}

/** 旧 scope → 新 scope；其它 scope 原样返回。 */
export function canonicalBotScope(scope: unknown): string {
  const text = String(scope ?? '')
  const parts = splitScope(text)
  return parts?.platform === LEGACY_ADAPTER_PLATFORM && isOneBotAdapterBotId(parts.botId)
    ? `${CANONICAL_ADAPTER_PLATFORM}/${parts.botId}`
    : text
}

/** 旧 scope 对应的当前 scope；本来就不是老值就返回空字符串。 */
export function legacyBotScope(scope: unknown): string {
  const text = String(scope ?? '')
  const parts = splitScope(text)
  return parts?.platform === CANONICAL_ADAPTER_PLATFORM && isOneBotAdapterBotId(parts.botId)
    ? `${LEGACY_ADAPTER_PLATFORM}/${parts.botId}`
    : ''
}

/** 旧房间键换成新房间键；不是 OneBot 适配器的房间原样返回。 */
export function canonicalRoomRef(key: unknown): string {
  const text = String(key ?? '')
  const room = roomOf(text)
  if (!room || room.platform !== LEGACY_ADAPTER_PLATFORM || !isOneBotAdapterBotId(room.botId))
    return text
  return roomKey({
    type: room.kind,
    id: room.id,
    platform: CANONICAL_ADAPTER_PLATFORM,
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
