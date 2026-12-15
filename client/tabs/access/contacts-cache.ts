import { get } from '../../core/api/api.ts'

export type CachedContact = {
  id: string
  wxid?: string
  alias?: string
  name: string
  remark?: string
  nick?: string
  resolved?: boolean
  account?: string
}

export type ContactKind = 'friends' | 'groups'

const PAGE = 40

export type ContactPage = {
  ok: boolean
  friends: CachedContact[]
  groups: CachedContact[]
  total: number
  more: boolean
  message?: string
}

/** 分页读通讯录：只拉 kind 对应的一页。 */
export async function loadContactPage(
  platform: string,
  botId: string,
  opts: {
    kind: ContactKind
    q?: string
    offset?: number
    limit?: number
  },
): Promise<ContactPage> {
  const kind = opts.kind
  const q = String(opts.q || '').trim()
  const offset = Math.max(0, Math.floor(Number(opts.offset) || 0))
  const limit = Math.max(1, Math.min(100, Math.floor(Number(opts.limit) || PAGE)))
  const params = new URLSearchParams({
    platform,
    botId,
    kind,
    offset: String(offset),
    limit: String(limit),
  })
  if (q) params.set('q', q)
  try {
    const r = await get('/permissions/contacts?' + params.toString())
    if (!r?.ok) {
      return {
        ok: false,
        friends: [],
        groups: [],
        total: 0,
        more: false,
        message: String(r?.message || '读取联系人失败'),
      }
    }
    const rows = (kind === 'friends' ? r.friends : r.groups) || []
    const total = Number(kind === 'friends' ? r.friendsTotal : r.groupsTotal) || rows.length
    const more = Boolean(kind === 'friends' ? r.moreFriends : r.moreGroups)
    return {
      ok: true,
      friends: kind === 'friends' ? rows : [],
      groups: kind === 'groups' ? rows : [],
      total,
      more,
    }
  } catch (e) {
    return {
      ok: false,
      friends: [],
      groups: [],
      total: 0,
      more: false,
      message: e instanceof Error ? e.message : '读取联系人失败',
    }
  }
}

const peekMemo = new Map<
  string,
  { at: number; friends: CachedContact[]; groups: CachedContact[]; more: boolean }
>()

export function rememberContactPage(
  platform: string,
  botId: string,
  kind: ContactKind,
  page: ContactPage,
  append = false,
) {
  const key = platform + '\0' + botId + '\0' + kind
  const prev = peekMemo.get(key)
  const incoming = kind === 'friends' ? page.friends : page.groups
  const merged = append && prev
    ? (() => {
        const seen = new Set(
          (kind === 'friends' ? prev.friends : prev.groups).map((row) => row.id),
        )
        const extra = incoming.filter((row) => !seen.has(row.id))
        return kind === 'friends'
          ? { friends: [...prev.friends, ...extra], groups: [] as CachedContact[] }
          : { friends: [] as CachedContact[], groups: [...prev.groups, ...extra] }
      })()
    : {
        friends: kind === 'friends' ? incoming : [],
        groups: kind === 'groups' ? incoming : [],
      }
  peekMemo.set(key, {
    at: Date.now(),
    friends: merged.friends,
    groups: merged.groups,
    more: page.more,
  })
  return peekMemo.get(key)!
}

export function peekContacts(platform: string, botId: string, kind: ContactKind = 'friends') {
  return peekMemo.get(platform + '\0' + botId + '\0' + kind) || null
}
