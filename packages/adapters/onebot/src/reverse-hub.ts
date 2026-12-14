import { createServer, type IncomingMessage, type Server } from 'node:http'
import WebSocket, { WebSocketServer, type RawData } from 'ws'

/**
 * 反向 WS 的共享监听：同一个 host:port 只开一个服务，多个实例（一个实例一个账号）挂在上面。
 * 网关（如 wxbot）给每个账号各连一条，按路径、令牌、X-Self-ID 分给对应实例；
 * X-Self-ID 对不上任何实例时，先用 get_login_info 问清楚是哪个号再分。
 */
export interface ReverseClaim {
  path(): string
  token(): string
  /** 配置的账号 + 已核对出的账号，用来认领连进来的连接 */
  accounts(): string[]
  /** 按 get_login_info 的结果判断是不是自己的号 */
  matches(info: unknown): boolean
  /** 没限定账号的实例：空闲时可以收下认不出来的连接 */
  open(): boolean
  busy(): boolean
  accept(sock: WebSocket, req: IncomingMessage): void
  status(listening: boolean, error: string): void
  /** 网关连入被拒（令牌/路径/角色等）：面板应显示原因，别一直停在「正在连接…」 */
  authFailed?(reason: string): void
  log: { info(m: string): void; warn(m: string): void; debug?(m: string): void }
}

interface Listener {
  server: Server
  sockets: WebSocketServer
  claims: Set<ReverseClaim>
  listening: boolean
  error: string
}

interface Rejection {
  code: number
  text: string
  reason: string
}

const ROUTE_TIMEOUT_MS = 10_000
const listeners = new Map<string, Listener>()

function bearer(req: IncomingMessage) {
  const auth = String(req.headers.authorization || '')
  const m = /^(?:Bearer|Token)\s+(.+)$/i.exec(auth.trim())
  return m ? m[1].trim() : ''
}

function pick(listener: Listener, req: IncomingMessage) {
  let url: URL
  try {
    url = new URL(req.url || '/', 'http://onebot')
  } catch {
    return { reject: { code: 400, text: 'Bad Request', reason: '请求地址无法解析' } }
  }
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const all = [...listener.claims]
  const onPath = all.filter((c) => c.path() === path)
  if (!onPath.length)
    return {
      log: all[0]?.log,
      claims: all,
      reject: {
        code: 404,
        text: 'Not Found',
        reason: `路径 ${url.pathname} 不是 ${[...new Set(all.map((c) => c.path()))].join(' / ')}`,
      },
    }
  const given = [bearer(req), url.searchParams.get('access_token') || '']
  const allowed = onPath.filter((c) => !c.token() || given.includes(c.token()))
  if (!allowed.length)
    return {
      log: onPath[0].log,
      claims: onPath,
      reject: {
        code: 401,
        text: 'Unauthorized',
        reason: '访问令牌不对，请检查与网关配置是否一致',
      },
    }
  const role = String(req.headers['x-client-role'] || '')
  if (/^(api|event)$/i.test(role))
    return {
      log: allowed[0].log,
      claims: allowed,
      reject: {
        code: 400,
        text: 'Bad Request',
        reason: `网关用了 ${role} 角色连接，请在网关里改成 Universal（通用）反向 WebSocket`,
      },
    }
  const selfId = String(req.headers['x-self-id'] || url.searchParams.get('self_id') || '')
  if (allowed.length === 1) {
    const only = allowed[0]
    const expected = only.accounts()[0] || ''
    if (selfId && /^\d+$/.test(expected) && selfId !== expected)
      return {
        log: only.log,
        claims: [only],
        reject: {
          code: 403,
          text: 'Forbidden',
          reason: `连进来的账号 ${selfId} 不是限定的 ${expected}`,
        },
      }
    return { claim: only }
  }
  const direct = selfId && allowed.find((c) => c.accounts().includes(selfId))
  return direct ? { claim: direct } : { candidates: allowed, selfId }
}

function refuse(socket, bad: Rejection) {
  socket.end(`HTTP/1.1 ${bad.code} ${bad.text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

/** 多个实例都可能是它：收下连接、问一次 get_login_info，期间到的事件攒着交给认领的实例 */
function route(sock: WebSocket, req: IncomingMessage, candidates: ReverseClaim[], selfId: string) {
  const log = candidates[0].log
  const queued: RawData[] = []
  const echo = `ab-route-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  let done = false
  const finish = (claim: ReverseClaim | undefined, why: string) => {
    if (done) return
    done = true
    clearTimeout(timer)
    sock.off('message', onMessage)
    if (!claim || !candidates.some((c) => c === claim)) {
      log.warn(`反向连入的账号${selfId ? ' ' + selfId : ''}没有对应的机器人实例（${why}），已断开`)
      try {
        sock.close(4003, 'no instance for this account')
      } catch {}
      return
    }
    claim.accept(sock, req)
    for (const raw of queued) sock.emit('message', raw, false)
  }
  const byInfo = (info: unknown) =>
    candidates.find((c) => c.matches(info)) ?? candidates.find((c) => c.open() && !c.busy())
  const onMessage = (raw: RawData) => {
    let data
    try {
      data = JSON.parse(
        Array.isArray(raw) ? Buffer.concat(raw).toString('utf8') : raw.toString('utf8'),
      )
    } catch {
      return
    }
    if (data?.echo === echo) return finish(byInfo(data.data), '登录账号对不上')
    queued.push(raw)
    const self = data?.self_id != null ? String(data.self_id) : ''
    const owner = self && candidates.find((c) => c.accounts().includes(self))
    if (owner) finish(owner, '')
  }
  const timer = setTimeout(
    () =>
      finish(
        candidates.find((c) => c.open() && !c.busy()),
        '问不到登录账号',
      ),
    ROUTE_TIMEOUT_MS,
  )
  timer.unref?.()
  sock.on('message', onMessage)
  sock.on('close', () => finish(undefined, '连接已断开'))
  sock.send(JSON.stringify({ action: 'get_login_info', params: {}, echo }))
}

function open(key: string, host: string, port: number) {
  const server = createServer((_, res) => {
    res.statusCode = 426
    res.end('OneBot reverse WebSocket only')
  })
  const sockets = new WebSocketServer({ noServer: true })
  const listener: Listener = { server, sockets, claims: new Set(), listening: false, error: '' }
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {})
    const got = pick(listener, req)
    if (got.reject) {
      got.log?.warn(`拒绝了网关的反向连接：${got.reject.reason}`)
      for (const claim of got.claims || []) {
        try {
          claim.authFailed?.(got.reject.reason)
        } catch {}
      }
      return refuse(socket, got.reject)
    }
    sockets.handleUpgrade(req, socket, head, (sock) => {
      sock.on('error', (error) => got.claim?.log.debug?.(`反向 WS 出错：${error.message}`))
      if (got.claim) return got.claim.accept(sock, req)
      route(sock, req, got.candidates, got.selfId)
    })
  })
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (listeners.get(key) !== listener) return
    listeners.delete(key)
    listener.listening = false
    listener.error = error.code || error.message
    close(listener)
    for (const c of listener.claims) c.status(false, listener.error)
  })
  server.listen(port, host, () => {
    if (listeners.get(key) !== listener) return
    listener.listening = true
    for (const c of listener.claims) c.status(true, '')
  })
  listeners.set(key, listener)
  return listener
}

function close(listener: Listener) {
  for (const sock of listener.sockets.clients) sock.terminate()
  listener.sockets.close()
  try {
    listener.server.close()
  } catch {}
  listener.server.closeAllConnections?.()
}

/** 挂到 host:port 的共享监听上，返回退出函数；最后一个实例退出时关掉端口 */
export function claimReverse(host: string, port: number, claim: ReverseClaim) {
  const key = `${host}:${port}`
  const listener = listeners.get(key) ?? open(key, host, port)
  listener.claims.add(claim)
  if (listener.listening) queueMicrotask(() => claim.status(true, ''))
  return () => {
    listener.claims.delete(claim)
    if (listener.claims.size || listeners.get(key) !== listener) return
    listeners.delete(key)
    close(listener)
  }
}

/** 测试与诊断用：当前共享监听里挂了几个实例 */
export function reverseClaims(host: string, port: number) {
  return listeners.get(`${host}:${port}`)?.claims.size ?? 0
}
