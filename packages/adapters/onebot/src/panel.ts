import type { PluginContext } from '../../../../src/types/plugin/ctx.ts'
import type { createOneBotConnection } from './connection.ts'
import type { createWarmup } from './warmup.ts'
import { isReverse, reverseAddress, type OneBotEndpoint } from './client.ts'
import { matchesAccount } from './account.ts'
import { portOpen, urlTarget } from './probe.ts'
import { FACE_TABLE } from './face/table.ts'
import { WECHAT_FACE_TABLE, WECHAT_FACE_SPRITE } from './face/wechat.ts'
import { buildFaceIndex } from './face/index.ts'

type Connection = ReturnType<typeof createOneBotConnection>
type Warmup = ReturnType<typeof createWarmup>
interface Endpoint extends OneBotEndpoint {
  gateway?: string
  wsUrl: string
  httpUrl?: string
  selfId?: string
}

const REACT_EMOJIS = [
  { char: '👍', name: '赞', id: '128077' },
  { char: '❤️', name: '爱心', id: '10084' },
  { char: '😂', name: '笑哭', id: '128514' },
  { char: '😭', name: '大哭', id: '128557' },
  { char: '🤔', name: '思考', id: '129300' },
  { char: '😅', name: '冷汗', id: '128517' },
  { char: '😳', name: '脸红', id: '128563' },
  { char: '🥺', name: '委屈', id: '129402' },
  { char: '🎉', name: '庆祝', id: '127881' },
  { char: '🌹', name: '玫瑰', id: '127801' },
  { char: '🍬', name: '糖', id: '127852' },
  { char: '✨', name: '闪', id: '10024' },
  { char: '🔥', name: '火', id: '128293' },
  { char: '🙏', name: '拜托', id: '128591' },
]

export function oneBotState(
  connection: Connection | undefined,
  warmup: Warmup,
  endpoint: Endpoint,
) {
  const reverse = isReverse(endpoint)
  const state = connection?.client.state ?? (reverse || endpoint.wsUrl ? 'stopped' : 'unconfigured')
  const verified = Boolean(connection?.verified)
  const snap = warmup.snapshot()
  const transport = connection?.client.transport
  return {
    state,
    verified,
    accountOnline: Boolean(connection?.accountOnline),
    login: verified
      ? {
          uin: connection!.login.uin,
          nickname: connection!.login.nickname,
          ...(connection!.login.wxid ? { wxid: connection!.login.wxid } : {}),
        }
      : null,
    wrongAccount: connection?.wrongAccount ?? '',
    endpoint: {
      mode: reverse ? ('reverse' as const) : ('forward' as const),
      wsUrl: reverse ? '' : endpoint.wsUrl || '',
      httpUrl: endpoint.httpUrl || '',
      ...(reverse ? { reverseUrl: reverseAddress(endpoint) } : {}),
    },
    ...(reverse
      ? { reverse: { listening: Boolean(transport?.listening), error: transport?.error || '' } }
      : {}),
    warmup: snap.since
      ? {
          since: snap.since,
          seconds: Math.max(0, Math.round((Date.now() - snap.since) / 1000)),
          phase: snap.phase,
          label: snap.label,
        }
      : null,
  }
}

export function oneBotProblem(view: ReturnType<typeof oneBotState>, endpoint: Endpoint) {
  if (view.state === 'connected' && view.verified)
    return view.accountOnline
      ? ''
      : '网关连着，但它报告账号已离线（被登出 / 被踢 / 风控）：在 OneBot 服务里重新登录，恢复后会自动上线'
  const reverse = isReverse(endpoint)
  if (!reverse && !endpoint.wsUrl)
    return '还没填 OneBot 的 WebSocket 地址：填你的 OneBot v11 正向 WebSocket 地址（收消息要靠它；HTTP 可以不填）'
  if (view.wrongAccount)
    return `连上的是 ${view.wrongAccount}，不是限定的机器人号 ${endpoint.selfId}，已经断开：让 OneBot 服务登录机器人号，再点「重新连接」`
  if (reverse) {
    const address = reverseAddress(endpoint)
    if (view.state !== 'stopped' && view.reverse && !view.reverse.listening)
      return `反向 WebSocket 没能在 ${address} 监听${view.reverse.error ? '（' + view.reverse.error + '）' : ''}：端口可能被占用，换一个端口再试`
    if (view.state === 'stopped') return '反向 WebSocket 服务没启动：点「重新连接」'
    return `正在 ${address} 等网关连进来：在 OneBot 服务里添加反向 WebSocket（Universal），地址填这个，令牌填一样的（Docker 里要换成网关能访问到的 DSH 地址）`
  }
  if (view.warmup && view.warmup.seconds < 300)
    return `网关预热中（已等 ${Math.max(1, view.warmup.seconds)} 秒）：${view.warmup.label || '正在等 OneBot 会话'}`
  return `连 ${endpoint.wsUrl} 没连上：确认 OneBot 服务开着、地址和 token 填对了（Docker 里要用 DSH 能访问到的主机名 / 端口）`
}

export function registerOneBotPanel(
  ctx: PluginContext,
  endpoint: () => Endpoint,
  connection: () => Connection | undefined,
  warmup: Warmup,
  napukettoState?: () => { mode: 'external' | 'napuketto'; qr: string },
) {
  const view = () => oneBotState(connection(), warmup, endpoint())
  const bot = () => connection()?.bot
  ctx.server.get('/status', () => {
    const current = view()
    const napuketto = napukettoState?.()
    return {
      ok: true,
      ...current,
      ...(napuketto
        ? { connectionMode: napuketto.mode, napukettoQr: napuketto.qr || undefined }
        : {}),
      problem: oneBotProblem(current, endpoint()),
    }
  })
  ctx.server.get('/diagnose', async () => {
    const ep = endpoint()
    const items: Array<{ id: string; label: string; ok: boolean; detail: string; hint: string }> =
      []
    const add = (id: string, label: string, ok: unknown, detail: string, hint = '') =>
      items.push({ id, label, ok: Boolean(ok), detail, hint })
    const reverse = isReverse(ep)
    const current = view()
    if (reverse) {
      const address = reverseAddress(ep)
      add('onebot-config', 'OneBot 地址', true, `反向 WS ${address} / HTTP ${ep.httpUrl || '—'}`)
      add(
        'reverse-server',
        '反向 WebSocket 服务',
        current.reverse?.listening,
        current.reverse?.listening
          ? `正在 ${address} 监听`
          : `没在监听${current.reverse?.error ? '（' + current.reverse.error + '）' : ''}`,
        '端口被占用时换一个端口；停止状态下点「重新连接」',
      )
    } else
      add(
        'onebot-config',
        'OneBot 地址',
        ep.wsUrl,
        `WS ${ep.wsUrl || '—'} / HTTP ${ep.httpUrl || '—'}`,
        '填 OneBot v11 正向 WebSocket 地址（收消息靠它；HTTP 可选）',
      )
    for (const [kind, url, label] of [
      ['http', ep.httpUrl, 'OneBot HTTP'],
      ['ws', reverse ? '' : ep.wsUrl, 'OneBot WebSocket'],
    ]) {
      const target = urlTarget(url)
      if (!target) continue
      const open = await portOpen(target.port, target.host)
      add(
        `${kind}-port`,
        `${label} 端口 ${target.host}:${target.port}`,
        open,
        open ? '端口正在监听' : '端口没有监听',
        '确认 OneBot 服务（NapCat / LLOneBot / Lagrange / wxbot 等）已启动并监听该端口',
      )
    }
    const connected = current.state === 'connected'
    add(
      'gateway',
      'OneBot 网关',
      connected,
      connected
        ? reverse
          ? '网关已反向连入'
          : '已连接'
        : reverse
          ? '网关还没连进来'
          : current.state,
      reverse
        ? `在 OneBot 服务里添加反向 WebSocket（Universal），地址填 ${reverseAddress(ep)}`
        : '连不上时看上面几项，或者点「重新连接」',
    )
    return { ok: items.every((item) => item.ok), items, problem: oneBotProblem(current, ep) }
  })
  ctx.server.get('/test', async () => {
    const target = bot()
    if (!target) return { ok: false, message: 'OneBot 还没连上' }
    try {
      const info = await target.internal('get_login_info', {}, { timeoutMs: 8000 })
      const uin = String(info?.user_id ?? '')
      const expected = endpoint().selfId
      const ok = !expected || matchesAccount(expected, info)
      return {
        ok,
        message: ok
          ? `连上了：${info.nickname}（${uin}）`
          : `连上的是 ${uin}，不是限定的机器人号 ${expected}`,
        info,
      }
    } catch (error) {
      return { ok: false, message: (error as Error).message }
    }
  })
  /**
   * 网关是不是 QQ 系实现。
   *
   * OneBot 11 是通用协议，wxbot 这类网关背后是微信，没有 QQ 的表情体系。
   * 用 get_version_info 的 app_name 判断一次并缓存，用于决定是否启用 QQ 表情兜底表。
   */
  let qqLikeCache: boolean | undefined
  async function detectQqLike(): Promise<boolean> {
    const gateway = endpoint().gateway
    if (gateway === 'qq' || gateway === 'wechat') return gateway === 'qq'
    if (qqLikeCache !== undefined) return qqLikeCache
    try {
      const v: any = await bot()?.internal('get_version_info', {}, { timeoutMs: 5000 })
      const name = String(v?.app_name || v?.appName || '').toLowerCase()
      qqLikeCache = /qq|napcat|llonebot|lagrange|go-cqhttp|onebot/.test(name)
    } catch {
      qqLikeCache = false
    }
    return qqLikeCache
  }

  ctx.server.get('/faces', async () => {
    // 内置 FACE_TABLE 是 QQ 表情。网关不是 QQ（如 wxbot 提供微信）时不要兜底，
    // 否则面板会列出一堆对当前平台无效的表情编号。
    const qqLike = await detectQqLike()
    // QQ 系网关才用数字编号的 QQ 表情表；其它（wxbot 这类微信网关）
    // 给微信的文本占位符表情——微信表情就是正文里的 "[微笑]"，直接发文本即可。
    let byId = qqLike
      ? new Map(FACE_TABLE.map((f) => [String(f.id), f.name]))
      : new Map(WECHAT_FACE_TABLE.map((f) => [f.id, f.name]))
    try {
      const r: any = await bot()?.internal('fetch_sys_faces', {}, { timeoutMs: 8000 })
      const built = buildFaceIndex(r?.packs ? r : r?.data)
      if (built.byId.size) byId = new Map([...byId, ...built.byId])
    } catch (error) {
      ctx.logger.debug('网关未提供系统表情目录：', (error as Error).message)
    }
    // 微信表情没有单张图源，但有一份公开的精灵图（11 列、60px 单元、2px 间隙）。
    // 给前端 sprite 信息，用 background-position 裁切显示，比显示 [炸弹] 这种文本直观。
    const wechatIndex = new Map(WECHAT_FACE_TABLE.map((f) => [f.id, f.index]))
    const faces = [...byId.entries()]
      .map(([id, name]) => {
        if (qqLike)
          return { id, name, image: 'https://face.viki.moe/png/' + encodeURIComponent(id) + '.png' }
        const index = wechatIndex.get(id)
        return {
          id,
          name,
          image: undefined,
          ...(index === undefined ? {} : { sprite: { index } }),
        }
      })
      .sort((a, b) =>
        qqLike ? Number(a.id) - Number(b.id) : Number.isFinite(Number(a.id)) ? -1 : 0,
      )
    return {
      ok: true,
      faces,
      emojis: REACT_EMOJIS,
      sprite: qqLike ? undefined : WECHAT_FACE_SPRITE,
    }
  })
  ctx.server.post('/avatar', async (req) => {
    const target = bot()
    if (!target) return { ok: false, message: 'OneBot 还没连上' }
    const body: Record<string, any> = await ctx.server.body(req).catch(() => ({}))
    const data = String(body?.data || '').replace(/^data:[^,]+,/, '')
    if (!data || data.length > 8 * 1024 * 1024) return { ok: false, message: '图片是空的或太大' }
    try {
      await target.internal('set_qq_avatar', { file: 'base64://' + data })
      return { ok: true, message: '已经设成机器人号的头像' }
    } catch (error) {
      return { ok: false, message: '头像没换成：' + (error as Error).message }
    }
  })
}
