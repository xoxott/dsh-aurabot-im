import { getCached } from '../../core/api/api.ts'

export type CachedContact = {
  id: string
  wxid?: string
  alias?: string
  name: string
  remark?: string
  nick?: string
  resolved?: boolean
}

const TTL_MS = 5 * 60 * 1000
const memo = new Map<string, { at: number; friends: CachedContact[]; groups: CachedContact[] }>()

function keyOf(platform: string, botId: string) {
  return platform + '\0' + botId
}

/** 读取好友/群通讯录：先用会话缓存，再走 getCached，避免各页重复整表拉取。 */
export async function loadContacts(
  platform: string,
  botId: string,
  force = false,
): Promise<{ ok: boolean; friends: CachedContact[]; groups: CachedContact[]; message?: string }> {
  const key = keyOf(platform, botId)
  const hit = memo.get(key)
  const fresh = Boolean(hit && Date.now() - hit.at < TTL_MS)
  if (hit && fresh && !force) {
    return { ok: true, friends: hit.friends, groups: hit.groups }
  }
  const path =
    '/permissions/contacts?' + new URLSearchParams({ platform, botId }).toString()
  try {
    const r = await getCached(path, force)
    if (r?.ok) {
      const next = { friends: r.friends || [], groups: r.groups || [] }
      memo.set(key, { at: Date.now(), ...next })
      return { ok: true, ...next }
    }
    if (hit) return { ok: true, friends: hit.friends, groups: hit.groups }
    return { ok: false, friends: [], groups: [], message: String(r?.message || '读取联系人失败') }
  } catch (e) {
    if (hit) return { ok: true, friends: hit.friends, groups: hit.groups }
    return {
      ok: false,
      friends: [],
      groups: [],
      message: e instanceof Error ? e.message : '读取联系人失败',
    }
  }
}

export function peekContacts(platform: string, botId: string) {
  return memo.get(keyOf(platform, botId)) || null
}
