import type { IncomingMessage } from 'node:http'
import WebSocket, { type RawData } from 'ws'
import { DeliveryError, type DeliveryOutcome } from '../../../../src/core/bot/delivery.ts'
import { claimReverse } from './reverse-hub.ts'

interface ErrorOptions {
  transport?: boolean
  uncertain?: boolean
}
interface ErrorData {
  message?: string
  wording?: string
  retcode?: number | string
  status?: string
}

type CallOptions = Partial<Record<'timeoutMs' | 'retries', any>>

export interface OneBotEndpoint {
  mode?: 'forward' | 'reverse'
  httpUrl?: string
  wsUrl?: string
  httpToken?: string
  wsToken?: string
  reverseHost?: string
  reversePort?: number
  reversePath?: string
  selfId?: string
}

export interface OneBotTransportInfo {
  mode: 'forward' | 'reverse'
  listening: boolean
  address: string
  error: string
}

const RECONNECT_MIN = 2000
const RECONNECT_MAX = 30000

const RETRY_DELAYS = [1000, 3000, 5000]

const MESSAGE_DEDUPE_MS = 60_000
const HANDSHAKE_TIMEOUT_MS = 10_000
const HEARTBEAT_MIN_MS = 15_000

export const DEFAULT_REVERSE_HOST = '127.0.0.1'
export const DEFAULT_REVERSE_PORT = 8095
export const DEFAULT_REVERSE_PATH = '/onebot/v11/ws'

export const isReverse = (ep: OneBotEndpoint | undefined) => ep?.mode === 'reverse'

export function reverseOptions(ep: OneBotEndpoint) {
  const port = Number(ep.reversePort)
  let path = String(ep.reversePath || DEFAULT_REVERSE_PATH).trim() || DEFAULT_REVERSE_PATH
  if (!path.startsWith('/')) path = '/' + path
  path = path.replace(/\/+$/, '') || '/'
  return {
    host: String(ep.reverseHost || '').trim() || DEFAULT_REVERSE_HOST,
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_REVERSE_PORT,
    path,
  }
}

export function reverseAddress(ep: OneBotEndpoint) {
  const { host, port, path } = reverseOptions(ep)
  return `ws://${host.includes(':') ? `[${host}]` : host}:${port}${path}`
}

/** OneBot 11：status=async / retcode=1 表示网关已受理异步执行，按成功处理 */
export function succeeded(reply: ErrorData | undefined) {
  if (!reply || reply.status === 'failed') return false
  return (
    reply.status === 'ok' ||
    reply.status === 'async' ||
    [0, 1, '0', '1'].includes(reply.retcode as number | string)
  )
}

const OWN_MESSAGE_MS = 2 * 60_000
const OWN_ECHO_WAIT_MS = 1500

export function messageDedupeKey(event) {
  if (!event || event.post_type !== 'message') return ''
  const id = String(event.message_id ?? '')
  if (!id || id === '0') return ''
  const chat =
    event.message_type === 'group'
      ? `group:${event.group_id ?? ''}`
      : `private:${event.user_id ?? ''}`
  return `${chat}|${id}`
}

export class OneBotError extends DeliveryError {
  action: string

  data: ErrorData

  transport: boolean

  uncertain: boolean

  constructor(
    action: string,
    data: ErrorData,
    { transport = false, uncertain = false }: ErrorOptions = {},
  ) {
    const message = `${action} 失败：${data?.message || data?.wording || data?.retcode || '未知错误'}`
    super(message, deliveryOutcome(data, message, transport, uncertain))
    this.name = 'OneBotError'
    this.action = action
    this.data = data

    this.transport = transport
    this.uncertain = uncertain
  }
}

function deliveryOutcome(
  data: ErrorData,
  message: string,
  transport: boolean,
  uncertain: boolean,
): DeliveryOutcome {
  if (uncertain) return 'unknown'
  const rejected = data?.retcode != null && Number(data.retcode) !== 0
  const reason = data?.message || message
  if (rejected && /highway|upload/i.test(reason)) return 'rejected'
  if (/超时|timeout|timed?\s*out/i.test(reason)) return 'unknown'
  return transport || data?.status === 'failed' || rejected ? 'rejected' : 'unknown'
}

const notConnected = (error) =>
  ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'].includes(
    error?.cause?.code,
  )

export function createOneBotClient({
  endpoint,
  onEvent,
  onState,
  onMeta = undefined,
  log,
  accounts = () => [String(endpoint().selfId || '')].filter(Boolean),
  matches = () => false,
  retryDelays = RETRY_DELAYS,
  handshakeTimeoutMs = HANDSHAKE_TIMEOUT_MS,
  heartbeatMinMs = HEARTBEAT_MIN_MS,
}: {
  endpoint: () => OneBotEndpoint
  onEvent: (event: any) => void
  onState?: (state: string, detail?: string) => void
  onMeta?: (event: any) => void
  log: any
  /** 反向共享端口上认领连接用：配置的账号在前，已核对出的账号在后 */
  accounts?: () => string[]
  matches?: (info: unknown) => boolean
  retryDelays?: number[]
  handshakeTimeoutMs?: number
  heartbeatMinMs?: number
}) {
  let ws: WebSocket | null = null
  let stopped = true
  let timer = null
  let backoff = RECONNECT_MIN
  let state = 'stopped'
  let echoSeq = 0
  let stopGeneration = 0
  let explicitlyStopped = false
  let hasConnected = false
  let mode: 'forward' | 'reverse' = 'forward'
  let release: (() => void) | null = null
  let listening = false
  let listenError = ''
  let authWarned = false
  let lastReverseAuthFail = ''
  let beatInterval = 0
  let watchdog: ReturnType<typeof setTimeout> | undefined
  const pending = new Map()
  const retryWaits = new Set<() => void>()
  const recentMessages = new Map()
  // 机器人自己发出去的 message_id。网关会把它们当作 user_id=self_id 的消息再推回来，
  // 只丢这些；同一个号被人在手机上发的消息（微信"本机账号当主人"）照常处理。
  const ownMessages = new Map<string, number>()
  let sending = 0

  function rememberOwn(result) {
    const id = String(result?.message_id ?? '')
    if (!id || id === '0') return
    const now = Date.now()
    ownMessages.set(id, now + OWN_MESSAGE_MS)
    if (ownMessages.size > 500)
      for (const [k, exp] of ownMessages)
        if (exp <= now || ownMessages.size > 500) ownMessages.delete(k)
  }

  function ownEcho(data) {
    const id = String(data.message_id ?? '')
    const exp = id && ownMessages.get(id)
    return Boolean(exp && exp > Date.now())
  }

  async function sendTracked(action, run) {
    if (typeof action !== 'string' || !action.startsWith('send_')) return run()
    sending++
    try {
      const result = await run()
      rememberOwn(result)
      return result
    } finally {
      sending--
    }
  }

  /** user_id=self_id 的消息：回执可能比回显晚到，有发送在途时最多等 OWN_ECHO_WAIT_MS 再判断 */
  function deliverSelf(data) {
    const until = Date.now() + OWN_ECHO_WAIT_MS
    const check = () => {
      if (ownEcho(data)) return log.debug?.(`忽略机器人自己发出的消息：${data.message_id}`)
      if (sending > 0 && Date.now() < until) return void setTimeout(check, 50).unref?.()
      try {
        onEvent(data)
      } catch (error) {
        log.warn('处理事件出错：', error.message)
      }
    }
    check()
  }

  function duplicateMessage(data) {
    const key = messageDedupeKey(data)
    if (!key) return false
    const now = Date.now()
    const expiresAt = recentMessages.get(key)
    if (expiresAt && expiresAt > now) return true
    recentMessages.set(key, now + MESSAGE_DEDUPE_MS)
    if (recentMessages.size > 1000) {
      for (const [k, exp] of recentMessages) if (exp <= now) recentMessages.delete(k)
      while (recentMessages.size > 1000) recentMessages.delete(recentMessages.keys().next().value)
    }
    return false
  }

  const setState = (s, detail?) => {
    if (state === s) return
    state = s
    try {
      onState?.(s, detail)
    } catch (error) {}
  }

  async function callOnce(action, params, timeoutMs, generation) {
    const ep = endpoint()
    if (ep.httpUrl) {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), timeoutMs)
      try {
        const headers: Record<string, string> = { 'content-type': 'application/json' }
        if (ep.httpToken) headers.authorization = `Bearer ${ep.httpToken}`
        const r = await fetch(`${ep.httpUrl.replace(/\/+$/, '')}/${action}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(params),
          signal: ctrl.signal,
        })
        if (r.status === 401 || r.status === 403)
          throw new OneBotError(action, {
            retcode: r.status,
            message: `网关拒绝了请求（HTTP ${r.status}）：HTTP 访问令牌不对，检查和网关里配置的是否一致`,
          })
        if (r.status === 404)
          throw new OneBotError(action, {
            retcode: 404,
            message: '网关不支持这个动作（HTTP 404）',
          })
        let j
        try {
          j = await r.json()
        } catch (error) {
          if (error.name === 'AbortError') throw error
          throw new OneBotError(
            action,
            { message: `网关响应无法解析（HTTP ${r.status}）` },
            { uncertain: true },
          )
        }
        if (succeeded(j)) return j.data
        throw new OneBotError(action, j)
      } catch (error) {
        if (error instanceof OneBotError) throw error

        if (error.name === 'AbortError')
          throw new OneBotError(action, { message: '超时' }, { uncertain: true })
        if (!notConnected(error))
          throw new OneBotError(
            action,
            { message: describeNetError(error, ep) },
            { uncertain: true },
          )
        if (generation !== stopGeneration)
          throw new OneBotError(action, { message: 'OneBot 网关客户端已停止' })
        if (ws && ws.readyState === WebSocket.OPEN) return await callWs(action, params, timeoutMs)
        throw new OneBotError(action, { message: describeNetError(error, ep) }, { transport: true })
      } finally {
        clearTimeout(t)
      }
    }
    return callWs(action, params, timeoutMs)
  }

  function describeNetError(error, ep: OneBotEndpoint) {
    const where = ep.httpUrl || ep.wsUrl || '(没配地址)'
    const why = error?.cause?.code || error?.cause?.message || error?.message || String(error)
    return `连不上 OneBot 网关（${where}）：${why}`
  }

  async function call(
    action,
    params = {},
    { timeoutMs = 30000, retries = retryDelays.length }: CallOptions = {},
  ) {
    if (explicitlyStopped) throw new OneBotError(action, { message: 'OneBot 网关客户端已停止' })
    const ep0 = endpoint()

    if (!ep0.httpUrl && !ep0.wsUrl && !isReverse(ep0)) {
      throw new OneBotError(action, { message: '还没配置 OneBot 网关地址' }, { transport: true })
    }
    let lastError = null
    const generation = stopGeneration
    const stoppedError = () => new OneBotError(action, { message: 'OneBot 网关客户端已停止' })
    for (let i = 0; i <= retries; i++) {
      if (generation !== stopGeneration) throw stoppedError()
      try {
        return await sendTracked(action, () => callOnce(action, params, timeoutMs, generation))
      } catch (error) {
        lastError = error
        if (generation !== stopGeneration) throw stoppedError()

        if (!(error instanceof OneBotError) || !error.transport) throw error
        if (i === retries) break
        const wait = retryDelays[i] ?? retryDelays[retryDelays.length - 1]
        log?.warn?.(`${action}：网关暂时连不上，${wait / 1000}s 后重试（${i + 1}/${retries}）`)
        if (generation !== stopGeneration) throw stoppedError()
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer)
            retryWaits.delete(done)
            resolve()
          }
          const timer = setTimeout(done, wait)
          retryWaits.add(done)
        })
      }
    }
    throw lastError
  }

  function callWs(action, params, timeoutMs) {
    const sock = ws
    if (!sock || sock.readyState !== WebSocket.OPEN)
      return Promise.reject(
        new OneBotError(action, { message: '没连上 OneBot 网关' }, { transport: true }),
      )
    const echo = `ab-${Date.now()}-${++echoSeq}`
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        pending.delete(echo)
        reject(new OneBotError(action, { message: '超时' }, { uncertain: true }))
      }, timeoutMs)
      pending.set(echo, { resolve, reject, t, action })
      sock.send(JSON.stringify({ action, params, echo }))
    })
  }

  function failPending() {
    for (const [k, p] of pending) {
      clearTimeout(p.t)
      p.reject(new OneBotError(p.action, { message: '连接断开' }, { uncertain: true }))
      pending.delete(k)
    }
  }

  function alive(sock: WebSocket) {
    clearTimeout(watchdog)
    if (!beatInterval) return
    const limit = Math.max(heartbeatMinMs, beatInterval * 2.5)
    watchdog = setTimeout(() => {
      if (ws !== sock) return
      log.warn(`${Math.round(limit / 1000)} 秒没收到 OneBot 网关心跳，断开重连`)
      sock.terminate()
    }, limit)
    watchdog.unref?.()
  }

  function receive(sock: WebSocket, raw: RawData) {
    if (ws !== sock) return
    let data
    try {
      data = JSON.parse(
        Array.isArray(raw)
          ? Buffer.concat(raw).toString('utf8')
          : Buffer.from(raw as ArrayBuffer).toString('utf8'),
      )
    } catch (error) {
      return
    }
    if (data?.post_type === 'meta_event' && data.meta_event_type === 'heartbeat') {
      const interval = Number(data.interval)
      if (interval > 0) beatInterval = interval
    }
    alive(sock)
    if (data && data.echo && pending.has(data.echo)) {
      const p = pending.get(data.echo)
      pending.delete(data.echo)
      clearTimeout(p.t)
      if (succeeded(data)) p.resolve(data.data)
      else p.reject(new OneBotError(p.action, data))
      return
    }
    if (data?.post_type === 'meta_event') {
      try {
        onMeta?.(data)
      } catch (error) {
        log.warn('处理网关元事件出错：', error.message)
      }
      return
    }
    if (data && data.post_type) {
      if (duplicateMessage(data)) {
        log.debug?.(`忽略重复消息：${messageDedupeKey(data)}`)
        return
      }
      if (
        data.post_type === 'message' &&
        data.self_id != null &&
        String(data.user_id) === String(data.self_id)
      )
        return deliverSelf(data)
      try {
        onEvent(data)
      } catch (error) {
        log.warn('处理事件出错：', error.message)
      }
    }
  }

  function attach(sock: WebSocket, closed: (code: number) => void) {
    ws = sock
    beatInterval = 0
    clearTimeout(watchdog)
    sock.on('message', (raw) => receive(sock, raw))
    sock.on('close', (code) => {
      if (ws !== sock) return
      ws = null
      clearTimeout(watchdog)
      failPending()
      closed(code)
    })
  }

  function connectForward() {
    if (stopped) return

    if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return
    const ep = endpoint()
    if (!ep.wsUrl) {
      setState('unconfigured', '没有 WS 地址')
      schedule()
      return
    }
    setState('connecting')
    // 令牌同时放 Authorization 头和 access_token 查询参数：有的网关只认其中一种
    let url = ep.wsUrl
    if (ep.wsToken)
      url += (url.includes('?') ? '&' : '?') + 'access_token=' + encodeURIComponent(ep.wsToken)
    // 一个网关挂多个账号时（如 wxbot）按 X-Self-ID 选号；不认这个头的网关会忽略它
    const headers: Record<string, string> = {}
    if (ep.wsToken) headers.authorization = `Bearer ${ep.wsToken}`
    // 账号字段也可能填的是中文昵称，HTTP 头只能放可见 ASCII
    if (/^[\x21-\x7e]+$/.test(String(ep.selfId || ''))) headers['x-self-id'] = String(ep.selfId)
    let sock: WebSocket
    try {
      sock = new WebSocket(url, { headers })
    } catch (error) {
      log.warn('WS 连接失败：', error.message)
      schedule()
      return
    }
    const handshake = setTimeout(() => {
      if (sock.readyState !== WebSocket.CONNECTING) return
      log.warn(`连 ${ep.wsUrl} 握手超过 ${Math.round(handshakeTimeoutMs / 1000)} 秒，稍后重连`)
      sock.terminate()
    }, handshakeTimeoutMs)
    sock.on('open', () => {
      clearTimeout(handshake)
      if (ws !== sock) return
      hasConnected = true
      authWarned = false
      backoff = RECONNECT_MIN
      setState('connected')
      log.info('已连上 OneBot 网关（WS）')
    })
    sock.on('error', (error) => {
      if (/\b40[13]\b/.test(error.message)) {
        if (!authWarned) {
          authWarned = true
          log.warn(`OneBot 网关拒绝了连接（${error.message}）：检查 WebSocket 访问令牌`)
        }
        setState('error', '访问令牌被拒绝，请检查 WebSocket 访问令牌是否与网关一致')
      } else log.debug?.(`WS 出错：${error.message}`)
    })
    sock.on('close', () => clearTimeout(handshake))
    attach(sock, (code) => {
      if (!stopped) {
        setState('disconnected', `code ${code ?? ''}`)
        schedule()
      }
    })
  }

  function acceptReverse(sock: WebSocket, req: IncomingMessage) {
    if (stopped) {
      sock.terminate()
      return
    }
    sock.on('error', (error) => log.debug?.(`反向 WS 出错：${error.message}`))
    const old = ws
    if (old) {
      ws = null
      clearTimeout(watchdog)
      failPending()
      try {
        old.close(4001, 'replaced')
      } catch {}
      log.info('网关重新连入，替换旧连接')
      // 新连接可能换了账号，先走一遍离线再上线，让上层重新核对登录信息
      setState('disconnected', '网关重新连入')
    }
    attach(sock, (code) => {
      if (stopped) return
      setState(listening ? 'listening' : 'disconnected', `网关断开 code ${code ?? ''}`)
    })
    hasConnected = true
    const selfId = req.headers['x-self-id']
    log.info(
      `OneBot 网关已反向连入（${req.socket.remoteAddress || '?'}${selfId ? '，账号 ' + selfId : ''}）`,
    )
    lastReverseAuthFail = ''
    setState('connected')
  }

  function listenReverse() {
    if (stopped || release) return
    const opts = reverseOptions(endpoint())
    let mine: (() => void) | null = null
    setState('connecting')
    mine = claimReverse(opts.host, opts.port, {
      path: () => reverseOptions(endpoint()).path,
      token: () => String(endpoint().wsToken || ''),
      accounts,
      matches,
      open: () => !endpoint().selfId,
      busy: () => ws !== null,
      accept: acceptReverse,
      log,
      authFailed(reason) {
        if (release !== mine || ws) return
        const message = reason || '反向连接被拒绝'
        // 网关会反复重试；同原因只抬一次状态，避免刷屏
        if (state === 'error' && lastReverseAuthFail === message) return
        lastReverseAuthFail = message
        // 令牌/路径被拒时监听口仍开着，但面板不能一直停在「正在连接…」
        setState('error', message)
      },
      status(ok, error) {
        if (release !== mine) return
        listening = ok
        listenError = error
        if (ok) {
          backoff = RECONNECT_MIN
          log.info(`正在 ${reverseAddress(endpoint())} 等 OneBot 网关反向连接`)
          if (!ws) setState('listening')
          return
        }
        release = null
        mine?.()
        log.warn(`反向 WS 监听 ${opts.host}:${opts.port} 失败（${error}），稍后重试`)
        setState('disconnected', `监听失败 ${error}`)
        schedule()
      },
    })
    release = mine
  }

  function closeServer() {
    const leave = release
    release = null
    listening = false
    leave?.()
  }

  function schedule() {
    clearTimeout(timer)
    if (stopped) return
    timer = setTimeout(mode === 'reverse' ? listenReverse : connectForward, backoff)

    const cap = hasConnected ? RECONNECT_MAX : 3000
    backoff = Math.min(cap, Math.max(RECONNECT_MIN, backoff * 2))
  }

  return {
    call,
    isConnected: () => state === 'connected',
    start() {
      if (!stopped) return
      explicitlyStopped = false
      stopped = false
      backoff = RECONNECT_MIN
      mode = isReverse(endpoint()) ? 'reverse' : 'forward'
      if (mode === 'reverse') listenReverse()
      else connectForward()
    },
    stop() {
      stopped = true
      explicitlyStopped = true
      stopGeneration++
      for (const done of [...retryWaits]) done()
      clearTimeout(timer)
      clearTimeout(watchdog)
      setState('stopped')
      const old = ws
      ws = null
      try {
        if (old?.readyState === WebSocket.CONNECTING) old.terminate()
        else old?.close()
      } catch (error) {}
      closeServer()
      failPending()
    },
    restart() {
      this.stop()
      this.start()
    },
    /** 断开当前连接但保持运行：正向由退避重连重新建立，反向等网关自己连回来 */
    reconnect() {
      if (stopped || !ws) return
      try {
        ws.close(4000, 'reconnect')
      } catch (error) {}
    },
    get state() {
      return state
    },
    get transport(): OneBotTransportInfo {
      const ep = endpoint()
      return {
        mode: stopped ? (isReverse(ep) ? 'reverse' : 'forward') : mode,
        listening,
        address: isReverse(ep) ? reverseAddress(ep) : ep.wsUrl || '',
        error: listenError,
      }
    },
  }
}
