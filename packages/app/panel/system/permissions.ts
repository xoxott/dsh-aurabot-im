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
  // 通讯录短缓存：好友表 /friends 与 /contacts 共用；接口只读缓存再分页，不在面板侧点查补名。
  const CONTACT_LIST_TTL_MS = 120_000
  const contactListCache = new Map<
    string,
    { at: number; ttl: number; payload: Record<string, unknown> }
  >()
  const contactListInflight = new Map<string, Promise<Record<string, unknown>>>()
  const cachedContactList = async (
    key: string,
    build: () => Promise<Record<string, unknown> & { ttl?: number }>,
  ) => {
    const hit = contactListCache.get(key)
    if (hit && Date.now() - hit.at < hit.ttl) return hit.payload
    const pending = contactListInflight.get(key)
    if (pending) return pending
    const work = (async () => {
      const payload = await build()
      if (payload?.ok) {
        contactListCache.set(key, {
          at: Date.now(),
          ttl: Number(payload.ttl) > 0 ? Number(payload.ttl) : CONTACT_LIST_TTL_MS,
          payload,
        })
      }
      return payload
    })().finally(() => {
      contactListInflight.delete(key)
    })
    contactListInflight.set(key, work)
    return work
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
  const sortFriends = (friends: ReturnType<typeof normalizeContactUser>[]) =>
    friends.slice().sort((a, b) => {
      if (a.resolved !== b.resolved) return a.resolved ? -1 : 1
      return String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh')
    })
  const loadFriendsCached = async (bot: {
    platform: string
    id: string
    getFriendList: () => Promise<unknown[]>
  }) => {
    const cached = await cachedContactList(friendListKey(bot), async () => {
      // wxbot get_friend_list(resolve:0) 只吃通讯录缓存；缺名交给 wxbot filler，面板不再 getUser。
      const friends = sortFriends(
        (await bot.getFriendList().catch(() => []))
          .map((user) => normalizeContactUser(user as never))
          .filter((f) => !isServiceFriend(f)),
      )
      return { ok: true, friends, ttl: CONTACT_LIST_TTL_MS }
    })
    return Array.isArray(cached.friends) ? cached.friends : []
  }
  const CONTACT_PAGE_DEFAULT = 40
  const CONTACT_PAGE_MAX = 100
  const parsePageLimit = (raw: unknown) => {
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0) return CONTACT_PAGE_DEFAULT
    return Math.min(CONTACT_PAGE_MAX, Math.floor(n))
  }
  const matchContactText = (
    item: {
      name?: string
      nick?: string
      remark?: string
      alias?: string
      wxid?: string
      account?: string
      id?: string
    },
    needle: string,
  ) =>
    [item.name, item.nick, item.remark, item.alias, item.wxid, item.account, item.id].some((x) =>
      String(x || '')
        .toLowerCase()
        .includes(needle),
    )
  const pageRows = <
    T extends {
      name?: string
      nick?: string
      remark?: string
      alias?: string
      wxid?: string
      account?: string
      id?: string
    },
  >(
    items: T[],
    q: unknown,
    offsetRaw: unknown,
    limitRaw: unknown,
  ) => {
    const needle = String(q || '')
      .trim()
      .toLowerCase()
    const filtered = needle ? items.filter((item) => matchContactText(item, needle)) : items
    const total = filtered.length
    const limit = parsePageLimit(limitRaw)
    const offset = Math.max(0, Math.floor(Number(offsetRaw) || 0))
    const rows = filtered.slice(offset, offset + limit)
    return { rows, total, more: offset + rows.length < total }
  }
  const loadGroupsCached = async (bot: {
    platform: string
    id: string
    getGuildList: () => Promise<unknown[]>
  }) => {
    const guildKey = 'guild-list:' + bot.platform + ':' + bot.id
    const guildPayload = await cachedContactList(guildKey, async () => {
      const groups = (await bot.getGuildList().catch(() => [])).map((g) => normalizeGuild(g))
      return { ok: true, groups, ttl: CONTACT_LIST_TTL_MS }
    })
    return Array.isArray(guildPayload.groups) ? guildPayload.groups : []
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

  // 选人/选群：服务端缓存整表，接口只按 kind + 分页吐一页，禁止整表下发。
  route('/permissions/contacts', async (req) => {
    try {
      const { platform, botId, q, offset, limit, kind: kindRaw } = query(req)
      if (!platform || !botId) return { ok: false, message: '请选择机器人账号' }
      const bot = bots.get(String(botId), String(platform))
      if (!bot || bot.status !== 'online') return { ok: false, message: '所选机器人当前未上线' }
      const kind = String(kindRaw || '') === 'groups' ? 'groups' : 'friends'
      if (kind === 'groups') {
        const groupPage = pageRows(await loadGroupsCached(bot), q, offset, limit)
        return {
          ok: true,
          platform: bot.platform,
          botId: bot.id,
          kind,
          friends: [],
          groups: groupPage.rows,
          friendsTotal: 0,
          groupsTotal: groupPage.total,
          moreFriends: false,
          moreGroups: groupPage.more,
        }
      }
      const friendPage = pageRows(await loadFriendsCached(bot), q, offset, limit)
      return {
        ok: true,
        platform: bot.platform,
        botId: bot.id,
        kind,
        friends: friendPage.rows,
        groups: [],
        friendsTotal: friendPage.total,
        groupsTotal: 0,
        moreFriends: friendPage.more,
        moreGroups: false,
      }
    } catch (error) {
      return { ok: false, message: '读取联系人失败：' + (error.message || String(error)) }
    }
  })

  route('/permissions/friends', async (req) => {
    try {
      const { platform, botId, q, offset, limit } = query(req)
      if (!platform || !botId) return { ok: false, message: '请选择要读取好友的机器人账号' }
      const bot = bots.get(String(botId), String(platform))
      if (!bot || bot.status !== 'online') return { ok: false, message: '所选机器人当前未上线' }
      const friendPage = pageRows(await loadFriendsCached(bot), q, offset, limit)
      return {
        ok: true,
        platform: bot.platform,
        botId: bot.id,
        friends: friendPage.rows,
        friendsTotal: friendPage.total,
        moreFriends: friendPage.more,
      }
    } catch (error) {
      return { ok: false, message: '读取好友失败：' + (error.message || String(error)) }
    }
  })
}
