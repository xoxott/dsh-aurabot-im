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
const TTL_MS = 60_000
const memo = new Map<
  string,
  { at: number; kind: ContactKind; rows: CachedContact[]; total: number; more: boolean; q: string }
>()

function keyOf(platform: string, botId: string, kind: ContactKind, q = '') {
  return platform + '\0' + botId + '\0' + kind + '\0' + q
}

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
    force?: boolean
  },
): Promise<ContactPage> {
  const kind = opts.kind
  const q = String(opts.q || '').trim()
  const offset = Math.max(0, Math.floor(Number(opts.offset) || 0))
  const limit = Math.max(1, Math.min(100, Math.floor(Number(opts.limit) || PAGE)))
  const key = keyOf(platform, botId, kind, q)
  const hit = memo.get(key)
  if (
    !opts.force &&
    hit &&
    Date.now() - hit.at < TTL_MS &&
    offset === 0 &&
    hit.rows.length >= Math.min(limit, hit.total || hit.rows.length)
  ) {
    const rows = hit.rows.slice(0, limit)
    return {
      ok: true,
      friends: kind === 'friends' ? rows : [],
      groups: kind === 'groups' ? rows : [],
      total: hit.total,
      more: hit.more || rows.length < hit.total,
    }
  }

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
    if (offset === 0) memo.set(key, { at: Date.now(), kind, rows, total, more, q })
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

export function peekContacts(platform: string, botId: string, kind: ContactKind = 'friends') {
  const hit = memo.get(keyOf(platform, botId, kind, ''))
  if (!hit) return null
  return {
    at: hit.at,
    friends: kind === 'friends' ? hit.rows : [],
    groups: kind === 'groups' ? hit.rows : [],
    total: hit.total,
    more: hit.more,
  }
}
