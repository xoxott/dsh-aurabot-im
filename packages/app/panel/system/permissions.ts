import {
  isAutoFilledWechatId,
  isWechatServiceAccount,
} from '../../../../src/core/config/wechat-service-account.ts'
import { normalizeContactUser, normalizeGuild } from './contact-fields.ts'
import { registerIdentityRoutes } from './identity.ts'
import {
  privatePermissionCatalog,
  changePermissions,
  changePrivateWhitelist,
} from '../../../../src/chat/policy/rules/permission.ts'

export function registerPermissionRoutes({
  http,
  logger,
  pipeline,
  getConfig,
  setConfig,
  bots,
  directory,
}) {
  registerIdentityRoutes(http, directory, bots)
  const { route, query, readBody } = http
  // 通讯录短缓存：好友表 /friends 与 /contacts 共用。
  // 还有未解析昵称时用更短 TTL，方便下次打开继续补名。
  const CONTACT_LIST_TTL_MS = 120_000
  const CONTACT_LIST_TTL_PENDING_MS = 45_000
  // 自定义微信号不进 wxbot filler，面板侧多查一批；优先占满名额。
  const FRIEND_LOOKUP_BATCH = 24
  const FRIEND_LOOKUP_CONCURRENCY = 4
  const contactListCache = new Map<
    string,
    { at: number; ttl: number; payload: Record<string, unknown> }
  >()
  /** 已点查仍无昵称：降低优先级，把名额让给还没试过的自定义微信号 */
  const friendLookupTried = new Map<string, number>()
  const cachedContactList = async (
    key: string,
    build: () => Promise<Record<string, unknown> & { ttl?: number }>,
  ) => {
    const hit = contactListCache.get(key)
    if (hit && Date.now() - hit.at < hit.ttl) return hit.payload
    const payload = await build()
    if (payload?.ok) {
      contactListCache.set(key, {
        at: Date.now(),
        ttl: Number(payload.ttl) > 0 ? Number(payload.ttl) : CONTACT_LIST_TTL_MS,
        payload,
      })
    }
    return payload
  }
  const friendListKey = (bot: { platform: string; id: string }) =>
    'friend-list:' + bot.platform + ':' + bot.id
  const isServiceFriend = (f: {
    id: string
    account?: string
    wxid?: string
    alias?: string
    name?: string
    nick?: string
  }) => isWechatServiceAccount(f.id, f.account, f.wxid, f.alias, f.name, f.nick)
  const contactAccountOf = (f: { wxid?: string; alias?: string; account?: string; id: string }) =>
    String(f.wxid || f.alias || f.account || '').trim()
  const isCustomWechatFriend = (f: {
    wxid?: string
    alias?: string
    account?: string
    id: string
  }) => {
    const account = contactAccountOf(f)
    return Boolean(account) && !isAutoFilledWechatId(account)
  }
  const mapPool = async <T>(items: T[], limit: number, worker: (item: T) => Promise<void>) => {
    let index = 0
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (index < items.length) {
        const current = items[index++]
        await worker(current)
      }
    })
    await Promise.all(runners)
  }
  const lookupKeysFor = (f: {
    id: string
    wxid?: string
    alias?: string
    account?: string
  }) => {
    const keys = [String(f.id)]
    for (const extra of [f.account, f.wxid, f.alias]) {
      const value = String(extra || '').trim()
      if (value && !keys.includes(value)) keys.push(value)
    }
    return keys
  }
  const enrichUnresolvedFriends = async (
    bot: { platform: string; id: string; getUser?: (id: string) => Promise<unknown> },
    friends: ReturnType<typeof normalizeContactUser>[],
  ) => {
    if (typeof bot.getUser !== 'function') return friends
    const triedKey = (id: string) => bot.platform + ':' + bot.id + ':' + id
    const missing = friends
      .filter((f) => !f.resolved)
      .sort((a, b) => {
        // 1) 自定义微信号优先（filler 永远不会补它们）
        const ac = isCustomWechatFriend(a) ? 0 : 1
        const bc = isCustomWechatFriend(b) ? 0 : 1
        if (ac !== bc) return ac - bc
        // 2) 还没点查过的优先，避免每次都卡在同一批空昵称上
        const at = friendLookupTried.get(triedKey(a.id)) || 0
        const bt = friendLookupTried.get(triedKey(b.id)) || 0
        return at - bt
      })
      .slice(0, FRIEND_LOOKUP_BATCH)
    if (!missing.length) return friends
    const byId = new Map(friends.map((f) => [f.id, f]))
    await mapPool(missing, FRIEND_LOOKUP_CONCURRENCY, async (f) => {
      friendLookupTried.set(triedKey(f.id), Date.now())
      let best = f
      for (const key of lookupKeysFor(f)) {
        try {
          const user = await bot.getUser!(key)
          const next = normalizeContactUser({ ...(user as object), id: f.id } as never)
          if (isServiceFriend(next)) {
            byId.delete(f.id)
            return
          }
          best = next
          if (next.resolved) break
        } catch {
          // 换下一个 key 再试
        }
      }
      if (best.resolved || (best.account && best.account !== best.id)) byId.set(f.id, best)
    })
    return [...byId.values()]
  }
  const sortFriends = (friends: ReturnType<typeof normalizeContactUser>[]) =>
    friends.slice().sort((a, b) => {
      if (a.resolved !== b.resolved) return a.resolved ? -1 : 1
      return String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh')
    })
  const loadFriendsCached = async (bot: {
    platform: string
    id: string
    getFriendList: () => Promise<unknown[]>
    getUser?: (id: string) => Promise<unknown>
  }) => {
    const cached = await cachedContactList(friendListKey(bot), async () => {
      // wxbot 的 get_friend_list 本质是「通讯录」：已滤 gh_/部分系统号，
      // 但仍会漏进助手号/银行客服；面板选人时再滤一层。
      // 对仍缺昵称的（含自定义微信号）再 getUser 点查一批，绕过 filler 只认 wxid_* 的限制。
      let friends = (await bot.getFriendList().catch(() => []))
        .map((user) => normalizeContactUser(user as never))
        .filter((f) => !isServiceFriend(f))
      friends = sortFriends(await enrichUnresolvedFriends(bot, friends))
      const pending = friends.some((f) => !f.resolved)
      return {
        ok: true,
        friends,
        ttl: pending ? CONTACT_LIST_TTL_PENDING_MS : CONTACT_LIST_TTL_MS,
      }
    })
    return Array.isArray(cached.friends) ? cached.friends : []
  }

  route('/logs', async (req) => {
    const q = query(req)
    return {
      ok: true,
      entries: logger.recent(Number(q.limit) || 300, {
        level: (q.level || '') as never,
        area: q.area || '',
      }),
    }
  })

  route('/persona/targets', async (req) => {
    const { platform, botId } = query(req)
    const known = directory.list('channels', platform, botId || '', '', 100, 0).rows
    const rows = new Map(
      known
        .filter((row) => row.kind !== 'private')
        .map((row) => [
          row.kind + ':' + row.id,
          { id: row.id, kind: row.kind, name: row.alias || row.name || row.id },
        ]),
    )
    for (const user of directory.list('users', platform, botId || '', '', 100, 0).rows)
      rows.set('private:' + user.id, {
        kind: 'private',
        id: user.id,
        name: user.alias || user.name || user.id,
      })
    const online = bots
      .list()
      .filter((b) => b.platform === platform && (!botId || b.id === botId) && b.status === 'online')
    await Promise.all(
      online.map(async (b) => {
        const [friends, guilds] = await Promise.all([
          b.getFriendList().catch(() => []),
          b.getGuildList().catch(() => []),
        ])
        for (const f of friends)
          rows.set('private:' + f.id, { kind: 'private', id: f.id, name: f.name || f.id })
        for (const g of guilds.slice(0, 50)) {
          const channels = await b.getChannelList(g.id).catch(() => [])
          const texts = channels.filter((c) => c.type === 'text')
          if (!texts.length)
            rows.set('group:' + g.id, { kind: 'group', id: g.id, name: g.name || g.id })
          for (const c of texts)
            rows.set('group:' + c.id, { kind: 'group', id: c.id, name: c.name || c.id })
        }
      }),
    )
    return { ok: true, rows: [...rows.values()] }
  })
  route('/commands', async () => ({ ok: true, list: pipeline.list() }))
  route('/permissions/catalog', async () => ({
    ok: true,
    list: privatePermissionCatalog(pipeline.list()),
  }))
  route('/permissions/subject', async (req) => {
    if (
      req.method !== 'POST' ||
      !/^application\/json(?:\s*;|$)/i.test(String(req.headers?.['content-type'] || ''))
    )
      return { ok: false, message: '权限修改需要 POST JSON 请求' }
    const body = await readBody(req)
    const result = changePermissions(getConfig(), body || {}, pipeline.list())
    if (!result.ok) return result
    setConfig(result.config)
    return { ok: true }
  })
  route('/permissions/private-batch', async (req) => {
    if (
      req.method !== 'POST' ||
      !/^application\/json(?:\s*;|$)/i.test(String(req.headers?.['content-type'] || ''))
    )
      return { ok: false, message: '私聊名单修改需要 POST JSON 请求' }
    const body = await readBody(req)
    const result: any = changePrivateWhitelist(getConfig(), body || {})
    if (!result.ok) return result
    if (result.config) setConfig(result.config)
    return {
      ok: true,
      changed: result.changed,
      skipped: result.skipped,
      message: `已加入私聊白名单 ${result.changed} 人，跳过 ${result.skipped} 个重复、已存在或主人号码`,
    }
  })

  // 按需解析指定 ID 的昵称：规则行只有几个人，逐个查一次就够，
  // 不必等 797 个好友的后台补齐跑完。
  route('/permissions/names', async (req) => {
    try {
      const { platform, botId, ids } = query(req)
      if (!platform || !botId) return { ok: false, message: '请选择机器人账号' }
      const bot = bots.get(String(botId), String(platform))
      if (!bot || bot.status !== 'online') return { ok: false, message: '所选机器人当前未上线' }
      const wanted = String(ids || '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 20)
      const names: Record<string, string> = {}
      const wxids: Record<string, string> = {}
      const aliases: Record<string, string> = {}
      for (const id of wanted) {
        try {
          // 自己不在自己的联系人表里：getUser(selfId) 查不到，
          // 改用 getSelf() 拿登录信息（里面带真实 wxid）。
          const isSelf = id === String(bot.selfId || '')
          const user = isSelf ? await bot.getSelf() : await bot.getUser(id)
          const item = normalizeContactUser({ ...user, id })
          // 主名只要备注/昵称；别把 wxid_* 写进 names，否则白名单主标题会回退成内部号
          const primary =
            (item.remark && item.remark !== id ? item.remark : '') ||
            (item.nick && item.nick !== id ? item.nick : '') ||
            (item.resolved &&
            item.name &&
            item.name !== id &&
            !isAutoFilledWechatId(item.name)
              ? item.name
              : '')
          if (primary) names[id] = primary
          if (item.wxid) wxids[id] = item.wxid
          if (item.alias && !isAutoFilledWechatId(item.alias)) aliases[id] = item.alias
          else if (
            item.account &&
            item.account !== id &&
            !isAutoFilledWechatId(item.account)
          )
            aliases[id] = item.account
        } catch {
          // 单个失败不影响其它
        }
      }
      return { ok: true, names, wxids, aliases }
    } catch (error) {
      return { ok: false, message: '解析昵称失败：' + (error.message || String(error)) }
    }
  })

  // 白名单从"填 ID"改成"选人/选群"的数据源：直接用机器人在线的联系人列表。
  route('/permissions/contacts', async (req) => {
    try {
      const { platform, botId } = query(req)
      if (!platform || !botId) return { ok: false, message: '请选择机器人账号' }
      const bot = bots.get(String(botId), String(platform))
      if (!bot || bot.status !== 'online') return { ok: false, message: '所选机器人当前未上线' }
      const guildKey = 'guild-list:' + bot.platform + ':' + bot.id
      const [friends, guildPayload] = await Promise.all([
        loadFriendsCached(bot),
        cachedContactList(guildKey, async () => {
          const groups = (await bot.getGuildList().catch(() => [])).map((g) => normalizeGuild(g))
          return { ok: true, groups }
        }),
      ])
      return {
        ok: true,
        platform: bot.platform,
        botId: bot.id,
        friends,
        groups: Array.isArray(guildPayload.groups) ? guildPayload.groups : [],
      }
    } catch (error) {
      return { ok: false, message: '读取联系人失败：' + (error.message || String(error)) }
    }
  })

  route('/permissions/friends', async (req) => {
    try {
      const { platform, botId } = query(req)
      if (!platform || !botId) return { ok: false, message: '请选择要读取好友的机器人账号' }
      const bot = bots.get(String(botId), String(platform))
      if (!bot || bot.status !== 'online') return { ok: false, message: '所选机器人当前未上线' }
      const friends = await loadFriendsCached(bot)
      return { ok: true, platform: bot.platform, botId: bot.id, friends }
    } catch (error) {
      return { ok: false, message: '读取好友失败：' + (error.message || String(error)) }
    }
  })
}
