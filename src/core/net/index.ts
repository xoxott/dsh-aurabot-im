import { readFileSync, statSync } from 'node:fs'
import { lookup } from 'node:dns/promises'
import { isIP, type LookupFunction } from 'node:net'
import { Agent } from 'undici'
import { isLanFile, lanFileType } from './lan-file.ts'
import { fileURLToPath } from 'node:url'

export interface FetchOptions {
  signal?: AbortSignal

  maxBytes?: number

  timeoutMs?: number

  allowLocal?: boolean

  allowGatewayLocal?: boolean

  allowLanFile?: boolean

  /** OneBot 网关取媒体的动作；默认按元素类型推断（image→get_image，video→get_video…） */
  gatewayAction?: string

  fetchImpl?: typeof fetch
}

interface GuardedOptions extends FetchOptions {
  fetchImpl?: typeof fetch
}

interface MediaElement {
  type?: string
  attrs?: { url?: unknown; file?: unknown; path?: unknown } | null
}

export interface MediaResolver {
  readAsset?(url: string, maxBytes: number): Promise<Buffer | undefined>
  supports?(capability: string): boolean
  internal?<T = any>(
    action: string,
    params?: Record<string, unknown>,
    options?: { timeoutMs?: number },
  ): Promise<T>
}

function isPrivateIpv4(ip: string): boolean {
  const o = String(ip || '')
    .split('.')
    .map(Number)
  if (o.length !== 4 || o.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return true
  const [a, b, c] = o
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  )
}

const v4FromGroups = (hi: number, lo: number): string =>
  `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`

function v6Groups(ip: string): number[] | null {
  const s = String(ip || '')
    .toLowerCase()
    .split('%')[0]
  const parts = s.split('::')
  if (parts.length > 2) return null
  const head = parts[0] ? parts[0].split(':') : []
  const tail = parts.length === 2 ? (parts[1] ? parts[1].split(':') : []) : null
  if (tail === null) {
    if (head.length !== 8) return null
    return head.map(parseGroup)
  }
  const fill = 8 - head.length - tail.length
  if (fill < 0) return null
  return [...head, ...Array(fill).fill('0'), ...tail].map(parseGroup)
}

function parseGroup(x: string): number {
  if (!/^[0-9a-f]{1,4}$/.test(x)) return NaN
  return parseInt(x, 16)
}

function isPrivateIpv6(g: number[] | null): boolean {
  if (!g || g.some((x) => !Number.isInteger(x) || x < 0 || x > 0xffff)) return true

  if (g.every((x) => x === 0)) return true
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true

  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return isPrivateIpv4(v4FromGroups(g[6], g[7]))
  }

  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) return true

  if (g[0] === 0x64 && g[1] === 0xff9b) return true

  if (g[0] === 0x2002) return true

  if (g[0] === 0x2001 && g[1] === 0) return true

  if (g[0] === 0x2001 && g[1] === 0xdb8) return true

  if ((g[0] & 0xfe00) === 0xfc00) return true

  if ((g[0] & 0xffc0) === 0xfe80) return true

  if ((g[0] & 0xff00) === 0xff00) return true
  return false
}

export function isPrivateIp(ip: string | null | undefined): boolean {
  if (!ip) return true
  let s = String(ip).trim().toLowerCase().split('%')[0]
  if (!s) return true
  if (isIP(s) === 4) return isPrivateIpv4(s)

  if (s.includes('.')) {
    const m = s.match(/(\d{1,3}(?:\.\d{1,3}){3})$/)
    if (!m) return true
    const v4 = m[1].split('.').map(Number)
    if (v4.length !== 4 || v4.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return true
    s =
      s.slice(0, m.index) +
      ((v4[0] << 8) | v4[1]).toString(16) +
      ':' +
      ((v4[2] << 8) | v4[3]).toString(16)
  }
  if (isIP(s) === 4) return isPrivateIpv4(s)
  return isPrivateIpv6(v6Groups(s))
}

let modeGetter: () => string = () => 'strict'
let fileDirectory = () => ''
export function setLanFileDirectory(read: () => string) {
  fileDirectory = read
}
let downloadLimit = () => 50 * 1024 ** 2
export function setDownloadLimit(read: () => number) {
  downloadLimit = read
}
export function setSsrpMode(fn: () => string): void {
  if (typeof fn === 'function') modeGetter = fn
}
export const currentSsrpMode = (): 'strict' | 'loose' =>
  modeGetter() === 'loose' ? 'loose' : 'strict'

export function ssrfBlocked(ips: unknown, mode: 'strict' | 'loose' = currentSsrpMode()): boolean {
  const list = (Array.isArray(ips) ? ips : []).filter((x) => typeof x === 'string' && x)
  if (!list.length) return true
  return mode === 'loose' ? list.every(isPrivateIp) : list.some(isPrivateIp)
}

function publicLookup(mode: 'strict' | 'loose'): LookupFunction {
  return (host, options, done) => {
    lookup(host, { all: true, verbatim: true })
      .then((rows) => {
        if (
          ssrfBlocked(
            rows.map((row) => row.address),
            mode,
          )
        )
          throw Error('不允许访问内网地址')
        const usable = rows
          .filter(
            (row) =>
              !isPrivateIp(row.address) && (!options.family || row.family === options.family),
          )
          .sort((a, b) => (a.family === b.family ? 0 : a.family === 4 ? -1 : 1))
        if (!usable.length) throw Error('没有可用的公网地址')
        if (options.all) done(null, usable)
        else done(null, usable[0].address, usable[0].family)
      })
      .catch((error) => done(error, ''))
  }
}
const publicAgents = {
  strict: new Agent({ connect: { lookup: publicLookup('strict'), autoSelectFamily: true } }),
  loose: new Agent({ connect: { lookup: publicLookup('loose'), autoSelectFamily: true } }),
}
/**
 * 只能用 TLS 1.2 访问的媒体主机（按平台注册）。
 *
 * 有些平台的媒体 CDN 不接受 TLS 1.3，直接用默认 Agent 下载会握手失败。
 * 这里做成注册表而不是写死某个平台：适配器在启动时把自己的主机加进来，
 * 核心层不认识任何具体平台。
 *
 * 适配器在 apply() 里调用即可，例如：
 *   registerLegacyTlsHosts(['cdn.example.com', 'img.example.net'])
 */
const legacyTls12Hosts: string[] = []

/** 注册只能用 TLS 1.2 的媒体主机（传域名后缀，匹配该域及其子域） */
export function registerLegacyTlsHosts(hosts: readonly string[]): void {
  for (const h of hosts) {
    const v = h.trim().toLowerCase().replace(/^\./, '')
    if (v && !legacyTls12Hosts.includes(v)) legacyTls12Hosts.push(v)
  }
}

function isLegacyTls12Host(hostname: string): boolean {
  const h = hostname.toLowerCase()
  return legacyTls12Hosts.some((d) => h === d || h.endsWith(`.${d}`))
}

/** 惰性创建 TLS 1.2 Agent，没用到就不建连接池 */
let legacyTls12Agents: { strict: Agent; loose: Agent } | null = null
function tls12Agents(): { strict: Agent; loose: Agent } {
  if (!legacyTls12Agents) {
    const make = (mode: 'strict' | 'loose') =>
      new Agent({
        connect: {
          lookup: publicLookup(mode),
          autoSelectFamily: true,
          minVersion: 'TLSv1.2',
          maxVersion: 'TLSv1.2',
        },
      })
    legacyTls12Agents = { strict: make('strict'), loose: make('loose') }
  }
  return legacyTls12Agents
}

function formatFetchError(error: unknown): Error {
  if (!(error instanceof Error)) return new Error(String(error))
  const cause = (error as { cause?: any }).cause
  if (!cause) return error
  const parts: string[] = []
  if (typeof cause.code === 'string' && cause.code) parts.push(cause.code)
  if (typeof cause.message === 'string' && cause.message && cause.message !== error.message)
    parts.push(cause.message)
  if (Array.isArray(cause.errors)) {
    for (const item of cause.errors.slice(0, 3)) {
      const msg = [item?.code, item?.message].filter(Boolean).join(' ')
      if (msg && !parts.includes(msg)) parts.push(msg)
    }
  }
  if (!parts.length) return error
  return new Error(`${error.message} (${parts.join(': ')})`, { cause })
}
export async function assertPublicUrl(url: string): Promise<void> {
  const u = new URL(url)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('只允许 http / https')
  const host = u.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.localhost'))
    throw new Error('不允许访问本机地址')
  const ips = isIP(host)
    ? [host]
    : (await lookup(host, { all: true, verbatim: true })).map((x) => x.address)
  if (ssrfBlocked(ips)) throw new Error('不允许访问内网地址')
}

export async function fetchGuarded(url: string, o: GuardedOptions = {}): Promise<Response> {
  const fetchImpl = o.fetchImpl || fetch
  let current = String(url)
  for (let hop = 0; hop <= 5; hop++) {
    await assertPublicUrl(current)
    const timeout = AbortSignal.timeout(o.timeoutMs ?? 20000)
    const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout
    const mode = currentSsrpMode()
    const request = { signal, redirect: 'manual' as const, dispatcher: publicAgents[mode] }
    let r: Response
    try {
      r = await fetchImpl(current, request)
    } catch (error) {
      const parsed = new URL(current)
      if (!o.fetchImpl && parsed.protocol === 'https:' && isLegacyTls12Host(parsed.hostname)) {
        try {
          const retryTimeout = AbortSignal.timeout(o.timeoutMs ?? 20000)
          const retrySignal = o.signal ? AbortSignal.any([o.signal, retryTimeout]) : retryTimeout
          r = await fetchImpl(current, {
            signal: retrySignal,
            redirect: 'manual' as const,
            dispatcher: tls12Agents()[mode],
          })
        } catch (retryError) {
          throw formatFetchError(retryError)
        }
      } else {
        throw formatFetchError(error)
      }
    }
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const loc = r.headers.get('location')
      if (loc) {
        await r.body?.cancel()
        current = new URL(loc, current).href
        continue
      }
    }
    return r
  }
  throw new Error('重定向次数太多')
}

function gatewayActionOf(el: MediaElement | null | undefined, override?: string): string {
  if (override) return override
  const type = String(el?.type || '')
  if (type === 'video') return 'get_video'
  if (type === 'file') return 'get_file'
  if (type === 'voice' || type === 'record') return 'get_record'
  return 'get_image'
}

function isStickerAttrs(attrs: MediaElement['attrs']) {
  const flag = attrs && (attrs as { sticker?: unknown }).sticker
  return flag === true || flag === 'true' || flag === '1' || flag === 1
}

async function gatewayMediaBytes(
  bot: MediaResolver,
  action: string,
  fileId: string,
  o: FetchOptions,
): Promise<Buffer> {
  const info = await bot.internal<{ file?: string; url?: string; base64?: string }>(
    action,
    { file: fileId },
    { timeoutMs: action === 'get_image' ? 15000 : 60000 },
  )
  const candidates = [
    info?.file,
    info?.url,
    info?.base64 ? `base64://${info.base64}` : '',
  ].filter(Boolean)
  let lastErr: unknown = null
  for (const src of candidates) {
    try {
      const allowLocal =
        src === info?.file
          ? o.allowGatewayLocal !== false || o.allowLocal !== false
          : o.allowLocal
      return await fetchImage(src, { ...o, allowLocal })
    } catch (error) {
      lastErr = error
    }
  }
  throw lastErr || new Error('网关没有返回可用媒体')
}

export async function elementBytes(
  el: MediaElement | null | undefined,
  bot?: MediaResolver | null,
  o: FetchOptions = {},
): Promise<Buffer> {
  const attrs = (el && el.attrs) || {}
  const tries = [attrs.url, attrs.file, attrs.path].filter(
    (x): x is string => typeof x === 'string' && Boolean(x.trim()),
  )
  let lastErr = null
  const fileId =
    (typeof attrs.file === 'string' && attrs.file.trim()) ||
    (typeof attrs.url === 'string' &&
    attrs.url.trim() &&
    !/^(?:https?:|base64:\/\/|data:|file:)/i.test(attrs.url) &&
    !/^[a-zA-Z]:[\\/]/.test(attrs.url) &&
    !attrs.url.startsWith('/')
      ? attrs.url.trim()
      : '') ||
    // 微信动画表情：file 常是 http(s) 直链，仍应交网关 get_image（可能要 aes 解密）
    (isStickerAttrs(attrs) && typeof attrs.file === 'string' && attrs.file.trim()
      ? attrs.file.trim()
      : '') ||
    (isStickerAttrs(attrs) && typeof attrs.url === 'string' && attrs.url.trim()
      ? attrs.url.trim()
      : '')
  const action = gatewayActionOf(el, o.gatewayAction)
  // 表情优先走网关：明文 CDN 也可能加密，AuraBot 直拉常拿到乱码
  if (bot?.internal && fileId && (isStickerAttrs(attrs) || action !== 'get_image')) {
    try {
      return await gatewayMediaBytes(bot, action, fileId, o)
    } catch (error) {
      lastErr = error
      if (action !== 'get_image') {
        // 视频/文件没有直链可退，直接抛
        if (!tries.some((s) => /^(?:https?:|base64:\/\/|data:)/i.test(s))) throw error
      }
    }
  }
  for (const src of tries) {
    try {
      if (bot?.readAsset && /^https?:\/\//i.test(src)) {
        const limit = Math.min(o.maxBytes ?? 10 * 1024 * 1024, downloadLimit())
        const asset = await bot.readAsset(src, limit)
        if (asset) {
          if (asset.length > limit) throw tooLarge(asset.length, limit)
          return asset
        }
      }
      return await fetchImage(src, o)
    } catch (error) {
      lastErr = error
    }
  }
  if (bot?.internal && fileId && !isStickerAttrs(attrs)) {
    try {
      return await gatewayMediaBytes(bot, action, fileId, o)
    } catch (error) {
      lastErr = error
    }
  }
  throw lastErr || new Error('这个媒体没有可用的地址')
}

export function formatBytes(n: number | null | undefined): string {
  const v = Number(n) || 0
  if (v >= 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + 'MB'
  if (v >= 1024) return Math.round(v / 1024) + 'KB'
  return v + 'B'
}

function tooLarge(actual: number, maxBytes: number): Error {
  return new Error(`文件太大：${formatBytes(actual)}，上限 ${formatBytes(maxBytes)}`)
}

export async function fetchImage(src: unknown, o: FetchOptions = {}): Promise<Buffer> {
  const maxBytes = Math.min(o.maxBytes ?? 10 * 1024 * 1024, downloadLimit())
  const s = String(src || '')
    .trim()
    .replace(/^data:(?:image|audio)\/[\w.+-]+;base64,/i, 'base64://')
  if (!s) throw new Error('没有地址')
  if (s.startsWith('base64://')) {
    if (s.length - 9 > 4 * Math.ceil(maxBytes / 3))
      throw tooLarge(Math.floor(((s.length - 9) * 3) / 4), maxBytes)
    const buf = Buffer.from(s.slice(9), 'base64')
    if (buf.length > maxBytes) throw tooLarge(buf.length, maxBytes)
    return buf
  }
  if (/^https?:\/\//i.test(s)) {
    const lan =
      o.allowLanFile !== false &&
      currentSsrpMode() === 'loose' &&
      isLanFile(new URL(s), fileDirectory())
    const timeout = AbortSignal.timeout(o.timeoutMs ?? 20000)
    const r = lan
      ? await (o.fetchImpl || fetch)(s, {
          redirect: 'error',
          credentials: 'omit',
          signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
        })
      : await fetchGuarded(s, o)
    if (!r.ok) {
      await r.body?.cancel()
      throw new Error(`HTTP ${r.status}`)
    }
    const mime = r.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || ''
    if (lan && !/^(image\/|audio\/|video\/|application\/(octet-stream|pdf|zip|ogg)$)/.test(mime)) {
      await r.body?.cancel()
      throw new Error('内网文件下载仅接受可识别的文件类型')
    }
    const len = Number(r.headers.get('content-length') || 0)
    if (len > maxBytes) {
      await r.body?.cancel().catch(() => {})
      throw tooLarge(len, maxBytes)
    }
    if (!r.body) throw new Error('响应没有内容')
    const reader = r.body.getReader()
    const chunks: Buffer[] = []
    let total = 0
    let checkedType = !lan
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value?.length ?? 0
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw tooLarge(total, maxBytes)
      }
      if (value) chunks.push(Buffer.from(value))
      if (!checkedType && total >= 12) {
        const types = lanFileType(Buffer.concat(chunks, 12))
        if (!types.length || (mime !== 'application/octet-stream' && !types.includes(mime))) {
          await reader.cancel()
          throw new Error('内网文件内容与文件类型不符')
        }
        checkedType = true
      }
    }
    if (!checkedType) throw new Error('内网文件缺少有效文件头')
    return Buffer.concat(chunks)
  }

  if (o.allowLocal !== false) {
    const p = s.startsWith('file://') ? fileURLToPath(s) : s
    if (/^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/')) {
      if (statSync(p).size > maxBytes) throw tooLarge(statSync(p).size, maxBytes)
      return readFileSync(p)
    }
  }
  throw new Error('不认识的地址')
}
