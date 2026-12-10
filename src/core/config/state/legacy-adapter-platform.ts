/**
 * 适配器平台标识的历史迁移。
 *
 * adapter-onebot 实现的是 OneBot 11 通用协议，早期把 platform 写死成 'qq'，
 * 导致模块列表显示「QQ · OneBot v11 适配器」、房间键与绑定都挂在 'qq' 下。
 * 平台标识改为 'onebot' 之后，这里负责把仍然指向这个适配器的旧记录迁移过去。
 *
 * 只认 botId === 'adapter-onebot'：其它适配器（例如 adapter-qq-official）
 * 的 'qq' 是它们真实的平台，不能动。
 *
 * 与 LEGACY_SATORI_TARGETS 同一类：只服务旧配置迁移，新平台无需在此登记。
 */
const LEGACY_PLATFORM_FOR_ADAPTER: Record<string, string> = {
  'adapter-onebot': 'onebot',
}

function migrateRow(row: any): void {
  if (!row || typeof row !== 'object') return
  const target = LEGACY_PLATFORM_FOR_ADAPTER[String(row.botId || '')]
  if (target && row.platform === 'qq') row.platform = target
}

export function migrateLegacyAdapterPlatforms(cfg: any): void {
  const bindings = cfg?.persona?.bindings
  if (Array.isArray(bindings)) bindings.forEach(migrateRow)
  if (Array.isArray(cfg?.owners)) cfg.owners.forEach(migrateRow)
  const overrides = cfg?.botOverrides
  if (Array.isArray(overrides)) overrides.forEach(migrateRow)
  else if (overrides && typeof overrides === 'object') {
    for (const key of Object.keys(overrides)) {
      if (!key.startsWith('qq/adapter-onebot')) continue
      const next = key.replace(/^qq\//, 'onebot/')
      overrides[next] = overrides[key]
      delete overrides[key]
    }
  }
}
