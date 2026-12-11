import { platformLabel } from './bot-account.ts'

export interface AdapterNetwork {
  value: string
  label: string
  hint?: string
  preset?: Record<string, string | number | boolean>
}

interface AdapterLike {
  id: string
  platforms: string[]
  connect?: { networks?: { field: string; options: AdapterNetwork[] }; account?: string }
  settings?: Record<string, any>
}

/**
 * 向导第一步的一个入口：一个聊天网络。
 * 协议适配器声明的网络（OneBot 的 qq）和平台适配器的平台名（QQ 官方的 qq）同名时并成一个入口。
 */
export interface ConnectEntry {
  key: string
  label: string
  adapterIds: string[]
  /** 经由协议适配器接入时，该适配器要写入的字段和预设 */
  networks?: Record<string, { field: string; option: AdapterNetwork }>
}

export function connectEntries(adapters: AdapterLike[]): ConnectEntry[] {
  const byKey = new Map<string, ConnectEntry>()
  const add = (key: string, label: string, adapterId: string) => {
    const entry = byKey.get(key) ?? { key, label, adapterIds: [] }
    if (!entry.adapterIds.includes(adapterId)) entry.adapterIds.push(adapterId)
    byKey.set(key, entry)
    return entry
  }
  for (const a of adapters) {
    const networks = a.connect?.networks
    if (!networks?.options.length) continue
    for (const option of networks.options) {
      const entry = add(option.value, option.label, a.id)
      entry.networks = { ...entry.networks, [a.id]: { field: networks.field, option } }
    }
  }
  for (const a of adapters)
    if (!a.connect?.networks?.options.length)
      for (const p of a.platforms) add(p, byKey.get(p)?.label || platformLabel(p), a.id)
  return [...byKey.values()]
}

/** 选中入口和适配器后要提交的平台：经协议适配器时用它自己的平台名 */
export function entryPlatform(entry: ConnectEntry | undefined, adapter?: AdapterLike) {
  if (!entry) return ''
  if (adapter && entry.networks?.[adapter.id]) return adapter.platforms.find((p) => p !== '*') || ''
  return entry.key
}

/** 适配器已有的连接：基础实例 + 多开实例，配置是面板可见的那份（密钥为空） */
export function adapterInstances(adapter: AdapterLike) {
  const { instances, ...base } = adapter.settings || {}
  const out: { key: string; config: Record<string, any> }[] = []
  if (Object.keys(base).some((k) => !k.endsWith('Set'))) out.push({ key: adapter.id, config: base })
  for (const row of Array.isArray(instances) ? instances : [])
    if (row?.id && row.enabled !== false)
      out.push({ key: adapter.id + '@' + row.id, config: { ...base, ...row.config } })
  return out
}

export function networkOf(
  adapter: Pick<AdapterLike, 'connect'> | undefined,
  config: Record<string, any>,
) {
  const networks = adapter?.connect?.networks
  if (!networks) return undefined
  return networks.options.find((o) => o.value === config?.[networks.field])
}

function instanceRow(adapters: AdapterLike[], instance: string) {
  const adapter = adapters.find((a) => a.id === String(instance || '').split('@')[0])
  const row = adapter && adapterInstances(adapter).find((r) => r.key === instance)
  return row && { adapter, config: row.config }
}

/** 机器人所在的聊天网络名；适配器没声明网络或实例没选时返回空 */
export function instanceNetworkLabel(adapters: AdapterLike[], instance: string) {
  const row = instanceRow(adapters, instance)
  return (row && networkOf(row.adapter, row.config)?.label) || ''
}

/** 实例配置里填的账号（还没登录上时用来代替实例名展示） */
export function instanceAccount(adapters: AdapterLike[], instance: string) {
  const row = instanceRow(adapters, instance)
  const field = row?.adapter.connect?.account
  return field ? String(row.config[field] ?? '') : ''
}
