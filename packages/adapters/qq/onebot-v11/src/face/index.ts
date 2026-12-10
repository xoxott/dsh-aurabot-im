import { FACE_TABLE } from './table.ts'

type CreateFacesOptions = {
  bot?: any
  log?: any
  /**
   * 是否使用内置的 QQ 表情表作为兜底。
   * 网关不是 QQ（例如 wxbot 提供的是微信）时应当关掉——腾讯系表情编号并不通用，
   * 展示 QQ 的表情只会误导，而且按名字映射成 QQ 编号发出去也没有意义。
   */
  builtin?: boolean
}

export const COMMON_FACES = (() => {
  const out: Record<string, any> = {}
  for (const f of FACE_TABLE) if (!f.hide && out[f.name] === undefined) out[f.name] = Number(f.id)
  for (const f of FACE_TABLE) if (out[f.name] === undefined) out[f.name] = Number(f.id)
  return out
})()

export function buildFaceIndex(catalog) {
  const byName = new Map()
  const byId = new Map()
  const entries = []
  for (const p of catalog?.packs || []) for (const e of p.emojis || []) entries.push(e)
  entries.sort((a, c) => Number(Boolean(a.is_super)) - Number(Boolean(c.is_super)))
  for (const e of entries) {
    const id = String(e.q_sid ?? '')
    if (!/^\d+$/.test(id)) continue
    const name = String(e.q_des || '')
      .replace(/^\//, '')
      .trim()
    if (!name) continue
    if (!byId.has(id)) byId.set(id, name)
    for (const n of [name, ...(e.emoji_name_alias || [])]
      .map((x) => String(x).replace(/^\//, '').trim())
      .filter(Boolean)) {
      if (!byName.has(n)) byName.set(n, Number(id))
    }
  }
  return { byName, byId }
}

const COMMON_INDEX = (() => {
  const byName = new Map(Object.entries(COMMON_FACES))

  const byId = new Map(FACE_TABLE.map((f) => [String(f.id), f.name]))
  for (const [n, id] of Object.entries(COMMON_FACES))
    if (!byId.has(String(id))) byId.set(String(id), n)
  return { byName, byId }
})()

export function createFaces({ bot, log, builtin = true }: CreateFacesOptions = {}) {
  const fallback = builtin ? COMMON_INDEX : { byName: new Map(), byId: new Map() }
  let index = fallback
  let at = 0
  let loading = null
  function refresh() {
    if (loading || (at && Date.now() - at < 24 * 3600_000)) return loading
    loading = Promise.resolve()
      .then(() => {
        // 不再按 platform 判断：OneBot 11 是通用协议，
        // 网关到底是不是 QQ 系由 panel 侧探测后通过 builtin 决定要不要兜底表。
        const account = bot?.()
        return account
          ? account.internal('fetch_sys_faces', {}, { timeoutMs: 15000 }).catch(() => null)
          : null
      })
      .then((r) => {
        const built = buildFaceIndex(r?.packs ? r : r?.data)
        if (built.byName.size)
          index = {
            byName: new Map([...fallback.byName, ...built.byName]),
            byId: new Map([...fallback.byId, ...built.byId]),
          }
      })
      .catch((error) => log?.debug?.('取 QQ 系统表情目录失败，用内置的常用表情：', error.message))
      .finally(() => {
        at = Date.now()
        loading = null
      })
    return loading
  }
  return {
    refresh,
    idOf: (name) => {
      refresh()
      return index.byName.get(
        String(name || '')
          .replace(/^\//, '')
          .trim(),
      )
    },
    nameOf: (id) => {
      refresh()
      return index.byId.get(String(id))
    },
  }
}
