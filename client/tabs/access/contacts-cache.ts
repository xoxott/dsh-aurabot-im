import { get, getCached } from '../../core/api/api.ts'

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
const PAGE = 40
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

/**
 * 先分页读缓存首屏，再后台补齐整表（供选择器本地搜索）。
 * onPage 会在首包与整表两次回调；首包后即可结束 loading。
 */
export async function loadContactsProgressive(
  platform: string,
  botId: string,
  opts: {
    force?: boolean
    pageSize?: number
    onPage?: (data: {
      friends: CachedContact[]
      groups: CachedContact[]
      partial?: boolean
    }) => void
  } = {},
): Promise<{ ok: boolean; friends: CachedContact[]; groups: CachedContact[]; message?: string }> {
  const force = Boolean(opts.force)
  const pageSize = Math.max(1, opts.pageSize || PAGE)
  const key = keyOf(platform, botId)
  const hit = memo.get(key)
  const fresh = Boolean(hit && Date.now() - hit.at < TTL_MS)
  if (hit && fresh && !force) {
    opts.onPage?.({ friends: hit.friends, groups: hit.groups, partial: false })
    return { ok: true, friends: hit.friends, groups: hit.groups }
  }

  try {
    const pagePath =
      '/permissions/contacts?' +
      new URLSearchParams({
        platform,
        botId,
        offset: '0',
        limit: String(pageSize),
      }).toString()
    const page = await get(pagePath)
    if (page?.ok) {
      opts.onPage?.({
        friends: page.friends || [],
        groups: page.groups || [],
        partial: Boolean(page.moreFriends || page.moreGroups),
      })
    } else if (!hit) {
      return {
        ok: false,
        friends: [],
        groups: [],
        message: String(page?.message || '读取联系人失败'),
      }
    }

    // 整表再走一次（无 limit）：命中服务端内存缓存，只多一次轻量序列化
    return loadContacts(platform, botId, force).then((full) => {
      if (full.ok) opts.onPage?.({ friends: full.friends, groups: full.groups, partial: false })
      return full
    })
  } catch (e) {
    if (hit) {
      opts.onPage?.({ friends: hit.friends, groups: hit.groups, partial: false })
      return { ok: true, friends: hit.friends, groups: hit.groups }
    }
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
