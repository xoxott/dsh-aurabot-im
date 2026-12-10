import { accountOwners } from '../config/owners.ts'
import { randomBytes } from 'node:crypto'
import { allowNewOwnerChats } from '../../chat/inbound/filter/global-access.ts'
import type { AurabotConfig } from '../config/shape/defaults.ts'

export function createOwnerPairing(
  get: () => AurabotConfig,
  save: (next: AurabotConfig) => unknown,
) {
  const pending = new Map<string, { code: string; expires: number }>()
  const scope = (platform: string, bot: string, self: string) =>
    JSON.stringify([platform, bot, self])
  const bound = (platform: string, bot: string) =>
    accountOwners(get(), platform, bot).some((row) => (row.role ?? 5) === 5)
  return {
    issue(platform: string, bot: string, self: string) {
      if (bound(platform, bot)) throw Error('此机器人已绑定主人。请由主人在聊天中授权管理员。')
      for (const [key, entry] of pending) if (entry.expires <= Date.now()) pending.delete(key)
      const entry = {
        code: 'AB-' + randomBytes(10).toString('hex'),
        expires: Date.now() + 5 * 60_000,
      }
      pending.set(scope(platform, bot, self), entry)
      return entry
    },
    /**
     * 把「登录账号本人」设为主人。
     *
     * 配对码模式假设机器人有自己的号、主人在另一个号上（QQ 就是这样）。
     * 但微信做不到单独给机器人一个号——机器人就是用户本人的号，
     * 而人不可能私聊自己，于是 redeem() 里的 `self === userId` 判断
     * 把唯一可行的路径堵死了，hasOwner 永远是假，所有入站消息被丢弃。
     *
     * 扫码登录本身已经证明"操作者持有这个账号"，这就是所有权。
     * 所以给一条显式的自助绑定路径：只有在该机器人还没有主人时才允许，
     * 绑定对象固定为 selfId，不接受外部传入，避免变成提权入口。
     */
    bindSelf(platform: string, botId: string, self: string) {
      if (!self) return false
      if (bound(platform, botId)) return false
      const cfg = get()
      const owner = {
        platform,
        botId,
        userId: self,
        role: 5,
        note: '本机登录账号（扫码登录即所有权）',
      } as const
      save({
        ...cfg,
        owners: [...cfg.owners, owner],
        inboundAccess: allowNewOwnerChats(cfg.inboundAccess, [owner]),
      })
      return true
    },
    redeem(platform: string, botId: string, self: string, userId: string, code: string) {
      const key = scope(platform, botId, self)
      const entry = pending.get(key)
      if (
        !entry ||
        entry.expires <= Date.now() ||
        entry.code !== code ||
        self === userId ||
        !userId
      )
        return false
      const cfg = get()
      if (bound(platform, botId)) return false
      const owner = { platform, botId, userId, role: 5 } as const
      const owners = cfg.owners.filter(
        (row) => !(row.platform === platform && row.botId === botId && row.userId === userId),
      )
      save({
        ...cfg,
        owners: [...owners, owner],
        inboundAccess: allowNewOwnerChats(cfg.inboundAccess, [owner]),
      })
      pending.delete(key)
      return true
    },
  }
}
export type OwnerPairing = ReturnType<typeof createOwnerPairing>
