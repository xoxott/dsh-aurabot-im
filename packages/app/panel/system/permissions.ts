import { isWechatServiceAccount } from '../../../../src/core/config/wechat-service-account.ts'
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
  // 通讯录短缓存：好友表只拉一次，/friends 与 /contacts 共用，避免私聊页再整表打网关。
  const CONTACT_LIST_TTL_MS = 120_000
  const contactListCache = new Map<string, { at: number; payload: Record<string, unknown> }>()
  const cachedContactList = async (
    key: string,
    build: () => Promise<Record<string, unknown>>,
  ) => {
    const hit = contactListCache.get(key)
    if (hit && Date.now() - hit.at < CONTACT_LIST_TTL_MS) return hit.payload
    const payload = await build()
    if (payload?.ok) contactListCache.set(key, { at: Date.now(), payload })
    return payload
  }
  const friendListKey = (bot: { platform: string; id: string }) =>
    'friend-list:' + bot.platform + ':' + bot.id
  const loadFriendsCached = async (bot: {
    platform: string
    id: string
    getFriendList: () => Promise<unknown[]>
  }) => {
    const cached = await cachedContactList(friendListKey(bot), async () => {
      // wxbot 的 get_friend_list 本质是「通讯录」：已滤 gh_/部分系统号，
      // 但仍会漏进 mphelper、公众号助手、银行客服等；面板选人时再滤一层。
      const friends = (await bot.getFriendList().catch(() => []))
        .map((user) => normalizeContactUser(user as never))
        .filter(
          (f) => !isWechatServiceAccount(f.id, f.account, f.wxid, f.alias, f.name, f.nick),
        )
      return { ok: true, friends }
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
          if (item.resolved && item.name && item.name !== id) names[id] = item.name
          else if (item.nick && item.nick !== id) names[id] = item.nick
          if (item.wxid) wxids[id] = item.wxid
          if (item.alias) aliases[id] = item.alias
          else if (item.account && item.account !== id) aliases[id] = item.account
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
