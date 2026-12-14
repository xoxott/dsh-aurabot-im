import type {
  IdentityDirectory,
  SubjectKey,
  SubjectKind,
} from '../../../../src/core/store/identity.ts'
import type { BotLike } from '../../../../src/types/adapter/bot.ts'
import {
  bareIdName,
  isWechatServiceAccount,
  normalizeContactUser,
  normalizeGuild,
} from './contact-fields.ts'
import { looksLikeCompositeDisplayName } from '../../../../src/core/store/identity.ts'

const kinds = new Set<SubjectKind>(['user', 'group', 'private', 'channel'])
const text = (input: unknown, max: number) =>
  typeof input === 'string' && input.length <= max ? input.trim() : ''

function keyOf(body): SubjectKey {
  const platform = text(body.platform, 128),
    botId = text(body.botId, 256),
    id = text(body.id, 512)
  if (
    !platform ||
    !id ||
    !kinds.has(body.kind) ||
    typeof body.botId !== 'string' ||
    body.botId.trim() !== botId
  ) {
    throw new Error('请填写平台、对象类型和平台 ID')
  }
  if (!botId && body.kind !== 'user') throw new Error('频道需要指定机器人实例')
  return { platform, botId, kind: body.kind, id }
}

type Label = { name?: string; nickname?: string; account?: string }

export function registerIdentityRoutes(
  http,
  directory: IdentityDirectory,
  bots?: { get(id: string, platform?: string): BotLike | undefined; list(): BotLike[] },
) {
  const friendCache = new Map<string, { at: number; byId: Map<string, Label> }>()
  const guildCache = new Map<string, { at: number; byId: Map<string, Label> }>()
  // 同一进程内每个主体只写一次 SQLite，避免面板 3.5s 轮询反复 relabel
  const relabelOnce = new Set<string>()

  async function guildLabels(platform: string, botId: string): Promise<Map<string, Label>> {
    const key = platform + '\0' + botId
    const hit = guildCache.get(key)
    if (hit && Date.now() - hit.at < 60_000) return hit.byId
    const byId = new Map<string, Label>()
    const bot = bots?.get(botId, platform)
    if (bot?.status === 'online') {
      try {
        const guilds = await bot.getGuildList()
        for (const g of guilds) {
          const item = normalizeGuild(g)
          if (item.resolved) byId.set(item.id, { name: item.name })
        }
      } catch {
        // 群列表暂不可用时保留目录原值
      }
    }
    guildCache.set(key, { at: Date.now(), byId })
    return byId
  }

  async function labelsFor(platform: string, botId: string): Promise<Map<string, Label>> {
    const key = platform + '\0' + botId
    const hit = friendCache.get(key)
    if (hit && Date.now() - hit.at < 60_000) return hit.byId
    const byId = new Map<string, Label>()
    const bot = bots?.get(botId, platform)
    if (bot?.status === 'online') {
      try {
        const friends = await bot.getFriendList()
        for (const u of friends) {
          const item = normalizeContactUser(u)
          if (isWechatServiceAccount(item.id, item.account, item.wxid, item.alias)) {
            byId.set(item.id, { account: item.account || item.wxid || item.alias || item.id })
            continue
          }
          const name = item.resolved ? item.name : ''
          const nickname = item.nick
          if (name || item.account)
            byId.set(item.id, {
              ...(name ? { name } : {}),
              ...(nickname && nickname !== name ? { nickname } : {}),
              ...(item.account ? { account: item.account } : {}),
            })
        }
      } catch {
        // 通讯录暂时读不到就继续用目录里已有的字段
      }
      if (bot.selfId) {
        try {
          const self = await bot.getSelf()
          const item = normalizeContactUser({ ...self, id: String(bot.selfId) })
          const name = item.resolved ? item.name : ''
          if (name || item.account)
            byId.set(String(bot.selfId), {
              ...(name ? { name } : {}),
              ...(item.account ? { account: item.account } : {}),
            })
        } catch {
          // getSelf 失败就跳过机器人自身那一行
        }
      }
    }
    friendCache.set(key, { at: Date.now(), byId })
    return byId
  }

  /** 好友表没名字时（未加好友 / resolve:0），按 ID 再查一次；结果写回缓存供轮询复用 */
  async function fillMissingUserLabels(
    platform: string,
    botId: string,
    byId: Map<string, Label>,
    ids: string[],
  ) {
    const bot = bots?.get(botId, platform)
    if (!bot || bot.status !== 'online') return
    const missing = [...new Set(ids)].filter((id) => id && !byId.get(id)?.name).slice(0, 15)
    if (!missing.length) return
    await Promise.all(
      missing.map(async (id) => {
        try {
          const isSelf = id === String(bot.selfId || '')
          const user = isSelf ? await bot.getSelf() : await bot.getUser(id)
          const item = normalizeContactUser({ ...user, id })
          // 公众号 / 系统号：只记下账号方便列表剔除，不要当好友名写回
          if (isWechatServiceAccount(item.id, item.account, item.wxid, item.alias)) {
            byId.set(id, {
              account: item.account || item.wxid || item.alias || id,
            })
            return
          }
          if (!item.resolved && !item.account) return
          const prev = byId.get(id) || {}
          byId.set(id, {
            ...prev,
            ...(item.resolved ? { name: item.name } : {}),
            ...(item.nick && item.nick !== item.name ? { nickname: item.nick } : {}),
            ...(item.account ? { account: item.account } : {}),
          })
        } catch {
          // 单个查不到就保持裸 ID，不影响整页
        }
      }),
    )
    const cacheKey = platform + '\0' + botId
    const hit = friendCache.get(cacheKey)
    if (hit) friendCache.set(cacheKey, { at: hit.at, byId })
  }

  function purgeServiceIdentity(row: {
    platform: string
    botId: string
    kind: string
    id: string
  }) {
    void directory
      .remove({
        platform: row.platform,
        botId: row.botId,
        kind: row.kind as 'user' | 'group' | 'channel' | 'private',
        id: row.id,
      })
      .catch(() => {
        // 主人保护等失败就留着，下次列表再试
      })
  }

  http.route('/panel/identities', async (req) => {
    if (req.method !== 'GET') return { ok: false, message: '请使用 GET 查询' }
    const q = http.query(req)
    const table =
      q.table === 'channels' ? 'channels' : q.table === 'private' ? 'private' : 'users'
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(q.limit)) || 30))
    const offset = Math.max(0, Math.trunc(Number(q.offset)) || 0)
    const listed = directory.list(
      table,
      text(q.platform, 128),
      text(q.botId, 256),
      text(q.q, 512),
      limit,
      offset,
    )
    if (!bots) return { ok: true, ...listed }

    const groups = new Map<string, typeof listed.rows>()
    for (const row of listed.rows) {
      const key = row.platform + '\0' + row.botId
      const bucket = groups.get(key) || []
      bucket.push(row)
      groups.set(key, bucket)
    }

    const enriched = await Promise.all(
      [...groups.entries()].map(async ([key, rows]) => {
        const [platform, botId] = key.split('\0')
        // 用户/私聊会话用好友名；群与频道用群名
        const labels =
          table === 'channels'
            ? await guildLabels(platform, botId)
            : await labelsFor(platform, botId)
        if (table !== 'channels') {
          const needLookup = rows
            .filter((row) => {
              if (isWechatServiceAccount(row.id, row.name, row.nickname)) return true
              if (bareIdName(row.name, row.id) || looksLikeCompositeDisplayName(row.name))
                return true
              // 私聊里已有展示名但不在好友表：仍要查账号，识别公众号脏数据
              if (table === 'private' && !labels.get(row.id)?.name) return true
              return false
            })
            .map((row) => row.id)
          await fillMissingUserLabels(platform, botId, labels, needLookup)
        }
        return rows.flatMap((row) => {
          const label = labels.get(row.id)
          const account = table === 'channels' ? '' : label?.account || ''
          // 公众号等服务号不是好友：从私聊/用户目录剔除，避免脏数据占位
          if (
            table !== 'channels' &&
            isWechatServiceAccount(row.id, account, row.name, row.nickname)
          ) {
            purgeServiceIdentity(row)
            return []
          }
          if (!label) return [table === 'channels' ? row : { ...row, account: '' }]
          const sk = table + '\0' + row.platform + '\0' + row.botId + '\0' + row.id
          if (
            (bareIdName(row.name, row.id) || looksLikeCompositeDisplayName(row.name)) &&
            label.name &&
            !relabelOnce.has(sk)
          ) {
            relabelOnce.add(sk)
            void directory
              .relabel(
                { platform: row.platform, botId: row.botId, kind: row.kind, id: row.id },
                label.name,
                label.nickname || '',
              )
              .catch(() => {
                relabelOnce.delete(sk)
              })
          }
          return [
            {
              ...row,
              name:
                bareIdName(row.name, row.id) || looksLikeCompositeDisplayName(row.name)
                  ? label.name || row.name
                  : row.name,
              nickname: row.nickname || label.nickname || '',
              ...(table === 'channels' ? {} : { account }),
            },
          ]
        })
      }),
    )
    return { ok: true, rows: enriched.flat(), more: listed.more }
  })
  http.route('/panel/identities/edit', async (req) => {
    if (
      req.method !== 'POST' ||
      !/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] || '')
    )
      return { ok: false, message: '权限修改需要 POST JSON 请求' }
    const body = await http.readBody(req)
    const key = keyOf(body)
    if (body.action === 'remove') await directory.remove(key)
    else if (body.action === 'save') {
      if (!key.botId && body.level !== 0) throw new Error('跨实例规则仅用于封禁用户')
      if (typeof body.alias !== 'string' || body.alias.length > 128)
        throw new Error('备注最长 128 字')
      await directory.edit(key, body.alias.trim(), body.level)
    } else throw new Error('请选择保存或移除')
    return { ok: true }
  })
}
