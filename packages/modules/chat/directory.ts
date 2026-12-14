import type { BotLike, GuildMember, User } from '../../../src/types/adapter/bot.ts'
import type { AreaLogger } from '../../../src/core/support/log/logger.ts'
import { isAutoFilledWechatId } from '../../../src/core/config/wechat-service-account.ts'

type CacheEntry<T> = { expires: number; result: Promise<T> }
interface Account {
  guilds: Map<string, CacheEntry<GuildMember[]>>
  friends?: CacheEntry<Set<string>>
  friendIds: Set<string>
  /** userId → 主名 · 可搜微信号；避免每条私聊都打 getUser */
  labels: Map<string, { at: number; value: string }>
}

const LABEL_TTL_MS = 30 * 60_000

function labelFromUser(user: User, userId: string) {
  const raw = (user.raw || {}) as Record<string, unknown>
  const text = (value: unknown) => String(value ?? '').trim()
  const name =
    text(raw.remark) ||
    text(raw.nickname) ||
    text(user.nick) ||
    (text(user.name) && text(user.name) !== userId ? text(user.name) : '')
  let account = ''
  for (const value of [raw.alias, raw.account, raw.wxid]) {
    const next = text(value)
    if (next && !isAutoFilledWechatId(next)) {
      account = next
      break
    }
  }
  if (name && account && name !== account) return `${name} · ${account}`
  return name || account || ''
}

export function createDirectory(botOf: () => BotLike | undefined, log: Pick<AreaLogger, 'debug'>) {
  const accounts = new WeakMap<BotLike, Account>()
  function account(bot: BotLike) {
    let state = accounts.get(bot)
    if (!state) {
      state = { guilds: new Map(), friendIds: new Set(), labels: new Map() }
      accounts.set(bot, state)
    }
    return state
  }

  async function membersOf(guildId: string | number): Promise<GuildMember[]> {
    const bot = botOf()
    if (!bot) return []
    const guild = String(guildId)
    const cache = account(bot).guilds
    const old = cache.get(guild)
    if (old && old.expires > Date.now()) {
      const members = await old.result
      return bot === botOf() ? members : []
    }
    const result = bot.getUserList(guild).catch((error) => {
      log.debug('获取成员列表失败', String(error))
      return old?.result ?? []
    })
    cache.set(guild, { expires: Date.now() + 600_000, result })
    const members = await result
    return bot === botOf() ? members : []
  }

  async function userName(userId: string, guildId?: string) {
    const bot = botOf()
    if (!bot) return ''
    if (guildId) {
      const member = (await membersOf(guildId)).find((m) => m.user.id === userId)
      if (member) return member.nick || member.user.name || member.user.nick || ''
    }
    const user = await bot.getUser(userId)
    return bot === botOf() ? user.name || user.nick || '' : ''
  }

  /**
   * 私聊展示名：从 getUser/raw 取主名 + 可搜微信号。
   * 入站 sender 常只有内部 wxid_*，真实微信号要靠点查 alias/account。
   */
  async function contactLabel(userId: string) {
    const id = String(userId || '').trim()
    if (!id) return ''
    const bot = botOf()
    if (!bot) return ''
    const state = account(bot)
    const cached = state.labels.get(id)
    if (cached && Date.now() - cached.at < LABEL_TTL_MS) return cached.value
    try {
      const user = await bot.getUser(id)
      if (bot !== botOf()) return ''
      const value = labelFromUser(user, id)
      if (value) state.labels.set(id, { at: Date.now(), value })
      return value
    } catch (error) {
      log.debug('补全联系人微信号失败', String(error))
      return ''
    }
  }

  async function refreshFriends() {
    const bot = botOf()
    if (!bot) return
    const state = account(bot)
    if (!state.friends || state.friends.expires <= Date.now()) {
      const result = bot
        .getFriendList()
        .then((friends) => {
          // 顺手缓存好友表上的展示名，减少私聊再点查
          for (const friend of friends) {
            const id = String(friend.id || '').trim()
            if (!id) continue
            const value = labelFromUser(friend, id)
            if (value) state.labels.set(id, { at: Date.now(), value })
          }
          return new Set(friends.map((friend) => friend.id))
        })
        .catch((error) => {
          log.debug('获取好友列表失败', String(error))
          return state.friendIds
        })
      state.friends = { expires: Date.now() + 300_000, result }
    }
    state.friendIds = await state.friends.result
  }

  return {
    membersOf,
    userName,
    contactLabel,
    refreshFriends,
    isFriend(id: string) {
      const bot = botOf()
      return Boolean(bot && accounts.get(bot)?.friendIds.has(id))
    },
  }
}
