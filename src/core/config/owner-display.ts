import type { Owner } from './owners.ts'

export type OwnerDisplay = Owner & { name?: string; account?: string }

/** 从 note 抽出可读主名，例如「南城（主人）」→「南城」。 */
export function ownerNameFromNote(note: unknown, userId: string): string {
  const text = String(note || '').trim()
  if (!text || text === userId) return ''
  const stripped = text.replace(/（[^）]*）\s*$|\([^)]*\)\s*$/g, '').trim()
  return stripped && stripped !== userId ? stripped : ''
}

export function formatOwnerDisplay(
  userId: string,
  info?: { name?: string; account?: string } | null,
): string {
  const name = String(info?.name || '').trim()
  const account = String(info?.account || '').trim()
  if (name && account && name !== account) return `${name}（${account}）`
  if (name) return name
  if (account && account !== userId) return account
  return userId
}

type IdentityHit = { id: string; name?: string; alias?: string; nickname?: string }

type DirectoryLike = {
  list: (
    table: 'users' | 'channels' | 'private',
    platform: string,
    botId: string,
    query: string,
    limit: number,
    offset: number,
  ) => { rows: IdentityHit[] }
}

type ContactLike = {
  resolved?: boolean
  name?: string
  remark?: string
  nick?: string
  alias?: string
  account?: string
  wxid?: string
}

type BotLike = {
  status?: string
  selfId?: string
  getUser?: (id: string) => Promise<unknown>
  getSelf?: () => Promise<unknown>
}

function pickName(...candidates: unknown[]) {
  for (const raw of candidates) {
    const value = String(raw || '').trim()
    if (value) return value
  }
  return ''
}

/** 同步：note + 身份目录，首屏就能显示，不必等通讯录接口。 */
export function enrichOwnersSync(
  owners: Owner[] = [],
  directory?: DirectoryLike | null,
): OwnerDisplay[] {
  return owners.map((owner) => {
    const userId = String(owner.userId || '')
    let name = ownerNameFromNote(owner.note, userId)
    if (directory && userId) {
      try {
        const { rows } = directory.list('users', owner.platform, owner.botId || '', userId, 30, 0)
        const hit = rows.find((row) => row.id === userId)
        if (hit) {
          const fromDir = pickName(hit.alias, hit.name, hit.nickname)
          if (fromDir && fromDir !== userId) name = fromDir
        }
      } catch {
        // 目录未就绪时仍可用 note
      }
    }
    return {
      ...owner,
      ...(name ? { name } : {}),
    }
  })
}

/** 异步：在线机器人补全备注/微信号。 */
export async function enrichOwnersLive(
  owners: OwnerDisplay[],
  bots?: { get: (id: string, platform?: string) => BotLike | undefined },
  normalize?: (user: unknown) => ContactLike,
): Promise<OwnerDisplay[]> {
  if (!bots || !normalize) return owners
  return Promise.all(
    owners.map(async (owner) => {
      if ((owner.name && owner.account) || !owner.botId) return owner
      const bot = bots.get(owner.botId, owner.platform)
      if (!bot || bot.status !== 'online' || typeof bot.getUser !== 'function') return owner
      try {
        const isSelf = owner.userId === String(bot.selfId || '')
        const raw =
          isSelf && typeof bot.getSelf === 'function'
            ? await bot.getSelf()
            : await bot.getUser(owner.userId)
        const item = normalize({ ...(raw as object), id: owner.userId })
        const name =
          pickName(item.remark, item.nick, item.resolved ? item.name : '', owner.name) ===
          owner.userId
            ? owner.name || ''
            : pickName(item.remark, item.nick, item.resolved ? item.name : '', owner.name)
        const account = pickName(item.alias, item.account, item.wxid, owner.account)
        const cleanAccount = account && account !== owner.userId ? account : owner.account
        return {
          ...owner,
          ...(name && name !== owner.userId ? { name } : owner.name ? { name: owner.name } : {}),
          ...(cleanAccount ? { account: cleanAccount } : {}),
        }
      } catch {
        return owner
      }
    }),
  )
}
