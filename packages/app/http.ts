import { encodeResponse } from '../../src/core/net/http-compress.ts'
import { redact } from '../../src/core/support/log/redact.ts'

export interface HttpOptions {
  ctx: any
  getConfig: () => any
  log: any
  prefix: string
  getMods: () => {
    routeAccess: (path: string, method?: string) => string | null
    handle: (path: string, req: any, res: any) => unknown
  } | null
}

export type RouteOptions = Partial<Record<'skipHostCheck', any>>

export function createHttp({ ctx, getConfig, log, prefix, getMods }: HttpOptions) {
  const send = (res, code, body, type = 'application/json; charset=utf-8', req = null) => {
    try {
      const { payload, encoding } = encodeResponse(
        body,
        type,
        req?.headers?.['accept-encoding'] || '',
      )
      res.statusCode = code
      res.setHeader?.('content-type', type)
      res.setHeader?.('cache-control', 'no-store')
      if (encoding) {
        res.setHeader?.('content-encoding', encoding)
        res.setHeader?.('vary', 'accept-encoding')
      }
      res.end?.(payload)
    } catch (error) {}
  }
  const readBody = async (req): Promise<Record<string, any>> => {
    let s = ''
    try {
      for await (const c of req) s += c
    } catch (error) {}
    try {
      return JSON.parse(s || '{}')
    } catch (error) {
      return {}
    }
  }

  const readRaw = async (req, max) => {
    const parts = []
    let n = 0
    for await (const c of req) {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c)
      n += b.length
      if (n > max) throw new Error(`文件太大了（最多 ${Math.round(max / 1024 / 1024)}MB）`)
      parts.push(b)
    }
    return Buffer.concat(parts)
  }
  const query = (req) => {
    try {
      return Object.fromEntries(new URL(req.url, 'http://x').searchParams)
    } catch (error) {
      return {}
    }
  }

  const answer = async (req, res, fn) => {
    try {
      const r = await fn()
      if (r !== undefined)
        send(res, res.statusCode || 200, r, 'application/json; charset=utf-8', req)
    } catch (error) {
      send(
        res,
        200,
        { ok: false, message: redact(String(error && error.message ? error.message : error)) },
        'application/json; charset=utf-8',
        req,
      )
    }
  }

  const isLoopbackAddr = (ip) => {
    const s = String(ip || '')
    return (
      s === '::1' ||
      s === '127.0.0.1' ||
      s === '::ffff:127.0.0.1' ||
      /^127\./.test(s) ||
      s.startsWith('::ffff:127.')
    )
  }
  const normAddr = (ip) =>
    String(ip || '')
      .trim()
      .replace(/^::ffff:/i, '')
      .replace(/^\[|\]$/g, '')
  // 同机反代转发的请求 socket 也是回环，只能靠转发头识别；无 socket 是宿主进程内调用
  const PROXY_HEADERS = ['x-forwarded-for', 'x-real-ip', 'forwarded']
  const requestIsLocal = (req) => {
    const sock = normAddr(req?.socket?.remoteAddress || req?.connection?.remoteAddress || '')
    if (sock && !isLoopbackAddr(sock)) return false
    return !PROXY_HEADERS.some((name) => req?.headers?.[name])
  }

  /**
   * 向宿主要 Peer：判断这次请求是不是已登录的 DSH owner。
   *
   * 注意宿主约束：connection.admit() 内部会用到 connection.authentication，
   * Cordis 要求调用方先在 inject 里声明该依赖，否则直接抛
   *   cannot get property "connection.authentication" without inject
   * 所以在 apply 阶段申请一个注入作用域，把可用的 admit 捕获下来；
   * 宿主没有提供该服务时保持 null，退回到原来的 Host 白名单判定。
   */
  let admitWithinScope = null
  try {
    ctx.inject?.(['connection.authentication'], (child) => {
      admitWithinScope = (req) => {
        const connection = child.get?.('connection')
        if (!connection?.admit) return undefined
        const admission = connection.admit({
          headers: req?.headers ?? {},
          method: req?.method,
          url: req?.url,
          socket: { destroyed: Boolean(req?.socket?.destroyed) },
        })
        return admission && 'peer' in admission ? admission.peer : undefined
      }
    })
  } catch {
    admitWithinScope = null
  }

  const admitPeer = (req) => {
    if (!admitWithinScope) return undefined
    try {
      return admitWithinScope(req)
    } catch {
      return undefined
    }
  }

  const lanOwner = (req) => {
    const address = getConfig()?.consoleNetwork?.host
    const local = normAddr(req?.socket?.localAddress)
    if (!local || address !== '0.0.0.0' || stripHostPort(req.headers?.host) !== local) return false
    return admitPeer(req)?.principal?.kind === 'owner'
  }
  const normalizeHost = (raw) =>
    String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.$/, '')
  const stripHostPort = (raw) => String(raw || '').replace(/:\d+$/, '')
  const localHost = (raw) => {
    const h = normalizeHost(raw)
    return Boolean(h) && (h === 'localhost' || h.endsWith('.localhost') || isLoopbackAddr(h))
  }
  const originAllowed = (hostname) => localHost(hostname)

  const hostAllowedForAdmin = (hostRaw) => localHost(stripHostPort(hostRaw))

  /**
   * 请求是否来自已登录 DSH 的 owner。
   *
   * Host 白名单只是「本机/局域网」的启发式：部署在反代后面时 Host 是公网域名，
   * 但请求其实来自反代（socket 是回环），白名单照样过不了。
   * 而 DSH 会话本身已经完成过认证，identity 比 Host 更可靠——
   * 只要宿主确认这次请求是 owner，就应当放行管理接口，不再拿 Host 二次刁难。
   * 未登录 / 非 owner 的请求仍然会被这里挡掉（admit 返回非 owner）。
   */
  const dsOwner = (req) => admitPeer(req)?.principal?.kind === 'owner'

  const ADMIN_EXEMPT_PREFIXES = [prefix + '/ext/', prefix + '/asset/', prefix + '/open/']
  const panelBlocked = (req, res, force = false) => {
    let path = ''
    try {
      path = new URL(req.url, 'http://x').pathname
    } catch {
      send(res, 400, { ok: false, message: '请求地址无法解析' })
      return true
    }
    if (!path.startsWith(prefix + '/') && path !== prefix) return false
    if (!force && ADMIN_EXEMPT_PREFIXES.some((p) => path.startsWith(p))) return false
    if (requestIsLocal(req) || lanOwner(req) || dsOwner(req)) return false
    log.warn(`管理接口拒绝远端访问：${path}`)
    send(res, 403, {
      ok: false,
      message: isLoopbackAddr(getConfig()?.consoleNetwork?.host || '127.0.0.1')
        ? '管理接口只允许本机访问'
        : '局域网管理需要使用已登录的 DSH 控制台',
    })
    return true
  }

  const adminHostBlocked = (req, res) => {
    const hostHeader = String(req.headers?.host || '')
    if (hostAllowedForAdmin(hostHeader) || lanOwner(req) || dsOwner(req)) return false
    // 排障用：把「为什么没拿到 owner」的关键信息打出来，否则只会看到一句 403
    let diag = 'no-connection-service'
    try {
      const connection = ctx.get?.('connection')
      if (connection?.admit) {
        const a = connection.admit(req)
        diag = a && 'peer' in a
          ? `peer principal=${a.peer?.principal?.kind}`
          : `rejection=${a?.rejection}`
      } else {
        diag = `connection keys=${connection ? Object.keys(connection).slice(0, 8).join(',') : 'undefined'}`
      }
    } catch (error) {
      diag = `admit threw: ${error && error.message}`
    }
    log.warn(`管理接口拒绝异常 Host：${hostHeader} | ${diag}`)
    send(res, 403, { ok: false, message: '管理接口只接受本机回环、localhost 或已登录的 DSH 管理员' })
    return true
  }

  /** Origin 的主机名是否与本次请求的 Host 相同（同源） */
  const sameOrigin = (req) => {
    const origin = String(req.headers?.origin || '').trim()
    if (!origin) return false
    try {
      const o = new URL(origin)
      const host = stripHostPort(req.headers?.host || '')
      return Boolean(host) && o.hostname.toLowerCase() === host.toLowerCase()
    } catch {
      return false
    }
  }

  const csrfBlocked = (req, res) => {
    const method = String(req.method || 'GET').toUpperCase()
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false
    const site = String(req.headers?.['sec-fetch-site'] || '')
      .trim()
      .toLowerCase()
    if (site && !['same-origin', 'same-site', 'none'].includes(site)) {
      log.warn(`CSRF 拒绝（Sec-Fetch-Site=${site}）：${req.method} ${req.url}`)
      send(res, 403, { ok: false, message: '跨站请求被拒绝（Sec-Fetch-Site 不符）' })
      return true
    }
    const origin = String(req.headers?.origin || '').trim()
    if (origin) {
      let host = ''
      try {
        host = new URL(origin).hostname
      } catch {}
      // CSRF 的正解是「同源」判定：Origin 的主机名与本次请求的 Host 一致即为同源。
      // 原来只认 localhost 白名单，导致部署在反代后面（Host 是公网域名）时
      // 保存配置这类写操作一律 403，而跨站攻击者的 Origin 是自己的站点，照样被挡。
      if (!originAllowed(host) && !sameOrigin(req) && !lanOwner(req) && !dsOwner(req)) {
        log.warn(`CSRF 拒绝（Origin=${origin}, Host=${req.headers?.host}）：${req.method} ${req.url}`)
        send(res, 403, { ok: false, message: '跨站请求被拒绝（Origin 与请求不是同源）' })
        return true
      }
    }
    return false
  }

  const route = (path, handler, opts: RouteOptions = {}) =>
    ctx.effect(
      () =>
        ctx.webServer.register({
          kind: 'exact',
          path: prefix + path,
          handler: (req, res) =>
            answer(req, res, () => {
              if (panelBlocked(req, res)) return undefined
              if (!opts.skipHostCheck && adminHostBlocked(req, res)) return undefined
              if (csrfBlocked(req, res)) return undefined
              return handler(req, res)
            }),
        }),
      `aurabot: 路由 ${path}`,
    )
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: prefix,
        handler: (req, res) =>
          answer(req, res, () => {
            let path = ''
            try {
              path = new URL(req.url, 'http://x').pathname
            } catch (error) {}

            if (csrfBlocked(req, res)) return undefined
            const admin = getMods().routeAccess(path, req.method) === 'panel'
            if (panelBlocked(req, res, admin) || (admin && adminHostBlocked(req, res)))
              return undefined
            return getMods().handle(path, req, res)
          }),
      }),
    'aurabot: 模块接口',
  )

  return {
    send,
    readBody,
    readRaw,
    query,
    answer,
    route,
    panelBlocked,
    adminHostBlocked,
    csrfBlocked,
    isLoopbackAddr,
  }
}
