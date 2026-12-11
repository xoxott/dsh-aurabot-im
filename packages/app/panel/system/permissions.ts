import { displayName } from '../../../../src/core/config/display-name.ts'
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
          const label = String(user?.name || user?.nick || '').trim()
          if (label && label !== id) names[id] = label
          // 真实微信号：展示用，前端拿到就能立刻显示（不必等下次拉联系人列表）
          const wxid = String((user?.raw as { wxid?: unknown } | undefined)?.wxid ?? '')
          if (wxid) wxids[id] = wxid
          const alias = String((user?.raw as { alias?: unknown } | undefined)?.alias ?? '')
          if (alias) aliases[id] = alias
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
      const [friends, guilds] = await Promise.all([
        bot.getFriendList().catch(() => []),
        bot.getGuildList().catch(() => []),
      ])
      return {
        ok: true,
        platform: bot.platform,
        botId: bot.id,
        // name 已经是"备注优先、其次昵称"（适配器里算的），这里再分开给出，
        // 方便界面对"还没有名字"的条目做区分标注。
        // name 是"备注优先、其次昵称"的最终显示名；
        // remark/nick 分开给出，界面上可以同时展示。
        friends: friends.map((u) => {
          const raw = (u.raw || {}) as {
            wxid?: unknown
            alias?: unknown
            remark?: unknown
            nickname?: unknown
          }
          // 必须读 raw：适配器 name 在未解析时会回退成数字 ID，不能当「已解析」
          const remark = String(raw.remark ?? '').trim()
          const nick = String(raw.nickname ?? u.nick ?? '').trim()
          const resolved = Boolean(remark || nick)
          return {
            id: u.id,
            wxid: String(raw.wxid ?? ''),
            alias: String(raw.alias ?? ''),
            name: displayName(remark, nick, u.id),
            remark: remark && remark !== nick ? remark : '',
            nick,
            resolved,
          }
        }),
        groups: guilds.map((g) => ({
          id: g.id,
          wxid: String((g.raw as { wxid?: unknown } | undefined)?.wxid ?? ''),
          name: g.name || g.id,
          remark: '',
          nick: g.name || '',
          resolved: Boolean(g.name && g.name !== g.id && !g.name.includes('@chatroom')),
        })),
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
      const friends = (await bot.getFriendList()).map((user) => {
        const raw = (user.raw || {}) as { remark?: unknown; nickname?: unknown }
        const remark = String(raw.remark ?? '').trim()
        const nick = String(raw.nickname ?? user.nick ?? '').trim()
        const resolved = Boolean(remark || nick)
        return {
          id: user.id,
          name: resolved ? displayName(remark, nick, user.id) : user.id,
          resolved,
        }
      })
      return { ok: true, platform: bot.platform, botId: bot.id, friends }
    } catch (error) {
      return { ok: false, message: '读取好友失败：' + (error.message || String(error)) }
    }
  })
}
