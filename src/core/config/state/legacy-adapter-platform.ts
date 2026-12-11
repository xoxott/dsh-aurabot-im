/**
 * 适配器平台标识的历史迁移。
 *
 * adapter-onebot 实现的是 OneBot 11 通用协议，早期把 platform 写死成 'qq'，
 * 导致模块列表显示「QQ · OneBot v11 适配器」、房间键与绑定都挂在 'qq' 下。
 * 平台标识改为 'onebot' 之后，这里负责把仍然指向这个适配器的旧记录迁移过去。
 *
 * 只认 OneBot 适配器的实例（adapter-onebot、adapter-onebot@<id>，以及更早的
 * adapter-qq-onebot-v11 前缀）：其它适配器（例如 adapter-qq-official）
 * 的 'qq' 是它们真实的平台，不能动。
 *
 * 与 LEGACY_SATORI_TARGETS 同一类：只服务旧配置迁移，新平台无需在此登记。
 */
import { legacyOneBot, oneBotModule } from './onebot.ts'

export const LEGACY_ADAPTER_PLATFORM = 'qq'
export const LEGACY_ADAPTER_BOT_ID = 'adapter-onebot'
export const CANONICAL_ADAPTER_PLATFORM = 'onebot'

/** botId 是否属于 OneBot 适配器（含多实例与旧模块名） */
export function isOneBotAdapterBotId(botId: unknown): boolean {
  const base = String(botId ?? '').split('@')[0]
  return base === oneBotModule || base === legacyOneBot
}

function migrateRow(row: any): void {
  if (!row || typeof row !== 'object') return
  if (row.platform === LEGACY_ADAPTER_PLATFORM && isOneBotAdapterBotId(row.botId))
    row.platform = CANONICAL_ADAPTER_PLATFORM
}

/** 旧的 botOverrides 键换成新键；键有 JSON 数组与「平台/botId」两种写法 */
function migrateOverrideKey(key: string): string {
  if (key.startsWith('[')) {
    try {
      const parsed = JSON.parse(key)
      if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        parsed[0] === LEGACY_ADAPTER_PLATFORM &&
        isOneBotAdapterBotId(parsed[1])
      )
        return JSON.stringify([CANONICAL_ADAPTER_PLATFORM, parsed[1]])
    } catch {}
    return key
  }
  const slash = key.indexOf('/')
  if (key.slice(0, slash) === LEGACY_ADAPTER_PLATFORM && isOneBotAdapterBotId(key.slice(slash + 1)))
    return CANONICAL_ADAPTER_PLATFORM + key.slice(slash)
  return key
}

export function migrateLegacyAdapterPlatforms(cfg: any): void {
  const bindings = cfg?.persona?.bindings
  if (Array.isArray(bindings)) bindings.forEach(migrateRow)
  if (Array.isArray(cfg?.owners)) cfg.owners.forEach(migrateRow)
  const overrides = cfg?.botOverrides
  if (Array.isArray(overrides)) overrides.forEach(migrateRow)
  else if (overrides && typeof overrides === 'object') {
    for (const key of Object.keys(overrides)) {
      const next = migrateOverrideKey(key)
      if (next === key) continue
      overrides[next] ??= overrides[key]
      delete overrides[key]
    }
  }
  // 入站白名单/黑名单同样按 platform + botId 匹配（见 global-access 的 inScope）。
  // 漏迁的话升级后白名单用户会被当陌生人挡掉。
  const access = cfg?.inboundAccess
  if (access && typeof access === 'object') {
    for (const key of ['privateUsers', 'groups', 'blockedUsers', 'blockedGroups', 'allBots']) {
      const rows = access[key]
      if (Array.isArray(rows)) rows.forEach(migrateRow)
    }
    // platformLimits 只按平台记，没有 botId：不能直接把 'qq' 改掉
    // （官方 QQ 适配器还在用 'qq'），复制一份给 onebot。
    const limits = access.platformLimits
    if (Array.isArray(limits)) {
      for (const row of limits) {
        if (!row || row.platform !== 'qq') continue
        if (!limits.some((other: any) => other?.platform === 'onebot'))
          limits.push({ ...row, platform: 'onebot' })
      }
    }
  }
}
