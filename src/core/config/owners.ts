import { oneBotAccountId, oneBotModule } from './state/onebot.ts'
import { isObj } from './state/shared.ts'
import { roomKey, roomOf } from '../bot/room.ts'

export interface Owner {
  platform: string
  userId: string
  botId?: string
  role?: 4 | 5
  note?: string
}

type OwnerSession = { platform: string; userId: string; bot: { id: string } }
type OwnerInput = { owners?: unknown }

const identifier = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''

function readOwners(value: unknown): Owner[] {
  const seen = new Set<string>()
  const rows: Owner[] = []
  for (const row of Array.isArray(value) ? value : []) {
    if (!isObj(row)) continue
    const platform = typeof row.platform === 'string' ? row.platform.trim() : ''
    const userId = identifier(row.userId)
    const botId = identifier(row.botId)
    if (!platform || !userId || (row.botId != null && row.botId !== '' && !botId)) continue
    const key = JSON.stringify([platform, userId, botId])
    if (seen.has(key)) continue
    seen.add(key)
    const note = typeof row.note === 'string' ? row.note.trim() : ''
    const first = !rows.some(
      (other) => other.platform === platform && other.botId === (botId || undefined),
    )
    const role = row.role === 4 || row.role === 5 ? row.role : first ? 5 : 4
    rows.push({ platform, userId, role, ...(botId && { botId }), ...(note && { note }) })
  }
  return rows
}

export function ownersOf(input: OwnerInput): Owner[] {
  return readOwners(input.owners)
}

type AccountConfig = {
  owners?: Owner[]
  modules?: Record<string, { instanceBotIds?: string[]; legacyOneBotInstances?: string[] }>
}

export function accountOwners(cfg: AccountConfig, platform: string, botId: string) {
  const owners = (cfg.owners ?? []).filter((row) => row.platform === platform)
  if (!owners.some((row) => !row.botId)) return owners.filter((row) => row.botId === botId)
  const legacy = cfg.modules?.[oneBotModule]?.legacyOneBotInstances
  const managed = Object.values(cfg.modules ?? {}).some((module) =>
    module.instanceBotIds?.some((id) => oneBotAccountId(id, legacy) === botId),
  )
  return owners.filter((row) => row.botId === botId || (!managed && !row.botId))
}

export function isOwnerOf(
  cfg: AccountConfig,
  source: OwnerSession | string | number,
  platform?: string,
  botId?: string,
): boolean {
  const session = source && typeof source === 'object' ? source : undefined
  const origin = session?.platform ?? platform
  const user = identifier(session?.userId ?? source)
  const bot = session?.bot?.id ?? botId
  if (!origin || !user) return false
  return Boolean(
    (user === 'admin' && bot && sandboxAccount(origin, bot)) ||
      accountOwners(cfg, origin, bot).some((row) => row.userId === user),
  )
}

type OwnerBot = { platform: string; id: string; status?: string }
let ownerBots: () => OwnerBot[] = () => []

let sandboxAccount: (platform: string, botId: string) => boolean = () => false

export const isSandboxAccount = (platform: string, botId: string) => sandboxAccount(platform, botId)

export function setOwnerBots(
  list: () => OwnerBot[],
  sandbox = (_platform: string, _id: string) => false,
) {
  ownerBots = list
  sandboxAccount = sandbox
  return () => {
    if (ownerBots === list) {
      ownerBots = () => []
      sandboxAccount = () => false
    }
  }
}

/** 同平台有多个机器人时，禁止猜「第一个在线」——多账号下会发错号。 */
function botsOn(platform: string): OwnerBot[] {
  return ownerBots().filter((bot) => bot.platform === platform)
}

function soleBotId(platform: string): string {
  const bots = botsOn(platform)
  if (bots.length === 1) return bots[0].id
  const online = bots.filter((bot) => bot.status === 'online')
  return online.length === 1 ? online[0].id : ''
}

function botFor(owner: Owner): string {
  if (owner.botId) {
    const live = botsOn(owner.platform)
    // 配置里写了 botId：即便暂时离线也仍指向该实例，避免落到别的号
    if (!live.length || live.some((bot) => bot.id === owner.botId)) return owner.botId
    return ''
  }
  return soleBotId(owner.platform)
}

export function primaryOwner(cfg: { owners?: Owner[] }): Owner | undefined {
  const live = ownerBots()
  const rows = cfg.owners ?? []
  // 优先：带 botId 且对应机器人仍在列表里的主人（多账号下更稳）
  return (
    rows.find((row) =>
      live.some((bot) => bot.platform === row.platform && row.botId && bot.id === row.botId),
    ) ??
    rows.find((row) =>
      live.some((bot) => bot.platform === row.platform && (!row.botId || bot.id === row.botId)),
    ) ??
    rows[0]
  )
}

export function ownerId(cfg: { owners?: Owner[] }): string {
  return primaryOwner(cfg)?.userId ?? ''
}

/** 某个机器人实例上的主人 userId 列表；没有作用域时退回全部主人。 */
export function ownerUserIds(
  cfg: { owners?: Owner[] },
  platform?: string,
  botId?: string,
): string[] {
  if (platform && botId) return ownersOn(cfg, platform, botId)
  return [...new Set((cfg.owners ?? []).map((row) => row.userId).filter(Boolean))]
}

/**
 * 通知/审批下发的会话。
 *
 * 默认是主人私聊，但"机器人就是本人账号"时那个会话等于自己给自己发，
 * 微信里不明显。所以允许单独指定一个通知目标（例如另一个小号）：
 *   noticeTarget: { platform, botId?, id }
 * 配了就用它，没配退回主会话。
 */
export function noticeRoom(cfg: {
  owners?: Owner[]
  noticeTarget?: { platform?: string; botId?: string; id?: string }
}): string {
  const target = cfg.noticeTarget
  const id = target?.id ? String(target.id).trim() : ''
  if (target && id && target.platform) {
    const written = target.botId ? String(target.botId).trim() : ''
    const botId =
      written ||
      (cfg.owners ?? []).find((row) => row.platform === target.platform && row.botId)?.botId ||
      soleBotId(target.platform)
    return botId ? roomKey({ platform: target.platform, botId, type: 'private', id }) : ''
  }
  return ownerRoom(cfg)
}

export function ownerRoom(cfg: { owners?: Owner[] }): string {
  const owner = primaryOwner(cfg)
  const botId = owner && botFor(owner)
  return botId
    ? roomKey({ platform: owner.platform, botId, type: 'private', id: owner.userId })
    : ''
}

export function mainRoom(cfg: { owners?: Owner[] }, type: 'private' | 'group', id: string): string {
  const owner = primaryOwner(cfg)
  const botId = owner && botFor(owner)
  return botId && id ? roomKey({ platform: owner.platform, botId, type, id: String(id) }) : ''
}

export function personRoom(cfg: { owners?: Owner[] }, userId: string): string {
  const id = String(userId || '').trim()
  if (!id) return ''
  const matches = (cfg.owners ?? []).filter((row) => row.userId === id)
  if (matches.length) {
    const live = ownerBots()
    const owner =
      matches.find((row) => row.botId && live.some((bot) => bot.id === row.botId)) ??
      matches.find((row) => row.botId) ??
      matches[0]
    const botId = botFor(owner)
    return botId ? roomKey({ platform: owner.platform, botId, type: 'private', id }) : ''
  }
  return mainRoom(cfg, 'private', id)
}

export function isOwnerRoom(cfg: { owners?: Owner[] }, key: unknown): boolean {
  const room = roomOf(key)
  return room?.kind === 'private' && isOwnerOf(cfg, room.id, room.platform, room.botId)
}

export function ownersForRoom(cfg: { owners?: Owner[] }, key: unknown): string[] {
  const room = roomOf(key)
  return room ? ownersOn(cfg, room.platform, room.botId) : []
}

export function ownersOn(cfg: { owners?: Owner[] }, platform: string, botId: string): string[] {
  return (cfg.owners ?? [])
    .filter((row) => row.platform === platform && (!row.botId || row.botId === botId))
    .map((row) => row.userId)
}
