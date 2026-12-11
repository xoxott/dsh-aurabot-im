import type {
  IdentityDirectory,
  SubjectKey,
  SubjectKind,
} from '../../../../src/core/store/identity.ts'
import type { BotLike } from '../../../../src/types/adapter/bot.ts'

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

/** 名字是否还只是裸 ID（早期 OneBot 把哈希写进了 name） */
const bareIdName = (name: string | undefined, id: string) => !name || name === id

type Label = { name?: string; nickname?: string; account?: string }

export function registerIdentityRoutes(
  http,
  directory: IdentityDirectory,
  bots?: { get(id: string, platform?: string): BotLike | undefined; list(): BotLike[] },
) {
  const friendCache = new Map<string, { at: number; byId: Map<string, Label> }>()
  // 同一进程内每个主体只写一次 SQLite，避免面板 3.5s 轮询反复 relabel
  const relabelOnce = new Set<string>()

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
          const raw = (u.raw || {}) as {
            wxid?: unknown
            alias?: unknown
            remark?: unknown
            nickname?: unknown
          }
          const account = String(raw.alias || raw.wxid || '').trim()
          // 主名只取备注/昵称；裸 ID 不算已解析，避免把哈希写进目录
          const primary = String(raw.remark || raw.nickname || u.nick || '').trim()
          const name = primary && primary !== String(u.id) ? primary : ''
          const nickname = String(raw.nickname || u.nick || '').trim()
          if (name || account)
            byId.set(String(u.id), {
              ...(name ? { name } : {}),
              ...(nickname && nickname !== name ? { nickname } : {}),
              ...(account ? { account } : {}),
            })
        }
      } catch {
        // 通讯录暂时读不到就继续用目录里已有的字段
      }
      if (bot.selfId) {
        try {
          const self = await bot.getSelf()
          const raw = (self.raw || {}) as {
            wxid?: unknown
            alias?: unknown
            nickname?: unknown
          }
          const account = String(raw.alias || raw.wxid || '').trim()
          const name = String(self.name || self.nick || raw.nickname || '').trim()
          const clean = name && name !== String(bot.selfId) ? name : ''
          byId.set(String(bot.selfId), {
            ...(clean ? { name: clean } : {}),
            ...(account ? { account } : {}),
          })
        } catch {
          // getSelf 失败就跳过机器人自身那一行
        }
      }
    }
    friendCache.set(key, { at: Date.now(), byId })
    return byId
  }

  http.route('/panel/identities', async (req) => {
    if (req.method !== 'GET') return { ok: false, message: '请使用 GET 查询' }
    const q = http.query(req)
    const table = q.table === 'channels' ? 'channels' : 'users'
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

    async function guildLabels(platform: string, botId: string): Promise<Map<string, Label>> {
      const byId = new Map<string, Label>()
      const bot = bots?.get(botId, platform)
      if (bot?.status !== 'online') return byId
      try {
        const guilds = await bot.getGuildList()
        for (const g of guilds) {
          const name = String(g.name || '').trim()
          const clean = name && name !== String(g.id) && !name.includes('@chatroom') ? name : ''
          if (clean) byId.set(String(g.id), { name: clean })
        }
      } catch {
        // 群列表暂不可用时保留目录原值
      }
      return byId
    }

    const enriched = await Promise.all(
      [...groups.entries()].map(async ([key, rows]) => {
        const [platform, botId] = key.split('\0')
        const labels =
          table === 'users' ? await labelsFor(platform, botId) : await guildLabels(platform, botId)
        return rows.map((row) => {
          const label = labels.get(row.id)
          if (!label) return table === 'users' ? { ...row, account: '' } : row
          const sk = table + '\0' + row.platform + '\0' + row.botId + '\0' + row.id
          if (bareIdName(row.name, row.id) && label.name && !relabelOnce.has(sk)) {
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
          return {
            ...row,
            name: bareIdName(row.name, row.id) ? label.name || row.name : row.name,
            nickname: row.nickname || label.nickname || '',
            ...(table === 'users' ? { account: label.account || '' } : {}),
          }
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
