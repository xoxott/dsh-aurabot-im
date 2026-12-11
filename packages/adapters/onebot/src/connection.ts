import { OneBotBot } from './bot.ts'
import { createOneBotClient, type OneBotEndpoint } from './client.ts'
import { matchesAccount, type LoginInfo } from './account.ts'
import type { VoiceResolver } from '../../../../src/core/message/element/voice-element.ts'

interface ConnectionOptions {
  id?: string
  expandForwards?: boolean
  imageByPath?: boolean
  endpoint(): OneBotEndpoint
  expectedAccount(): string | undefined
  speak?: VoiceResolver
  recordFile?: VoiceResolver
  log: {
    info(message: string): void
    warn(message: string, detail?: unknown): void
    debug(message: string): void
  }
  onState(state: string, detail?: string): void
  onOnline(bot: OneBotBot): void
  onOffline(bot: OneBotBot, reason: string): void
  onEvent(event: unknown): void
  onReady?(): Promise<void>
  healthIntervalMs?: number
  handshakeTimeoutMs?: number
  heartbeatMinMs?: number
}

const MAX_PENDING = 200

export function createOneBotConnection(options: ConnectionOptions) {
  let generation = 0
  let boundAccount: string | undefined
  let verified = false
  let accountOnline = false
  let wrongAccount = ''
  let login = { uin: '', nickname: '', wxid: '' }
  let pending: unknown[] = []

  function buffer(event: unknown) {
    if (pending.length === MAX_PENDING) pending.shift()
    pending.push(event)
  }

  function deliver(event: unknown) {
    const self = (event as { self_id?: unknown } | undefined)?.self_id
    if (self != null && login.uin && String(self) !== login.uin) {
      options.log.debug(`忽略不属于 ${login.uin} 的事件（self_id=${String(self)}）`)
      return
    }
    options.onEvent(event)
  }

  function flush(current: number) {
    for (const event of pending.splice(0)) {
      if (current !== generation || !accountOnline) return
      deliver(event)
    }
  }

  const client = createOneBotClient({
    endpoint: options.endpoint,
    log: options.log,
    accounts: () =>
      [options.expectedAccount(), boundAccount, login.uin].filter((v): v is string => Boolean(v)),
    matches: (info) => {
      const expected = options.expectedAccount() ?? boundAccount
      return Boolean(expected) && matchesAccount(String(expected), info as LoginInfo)
    },
    handshakeTimeoutMs: options.handshakeTimeoutMs,
    heartbeatMinMs: options.heartbeatMinMs,
    onEvent(event) {
      if (verified && accountOnline) {
        deliver(event)
        if (event?.post_type === 'notice' && event.notice_type === 'bot_offline')
          accountDown('bot_offline')
        return
      }
      if (client.state !== 'connected') return
      buffer(event)
    },
    onMeta(event) {
      if (!verified) return
      if (
        event.meta_event_type === 'heartbeat' &&
        event.status &&
        typeof event.status === 'object'
      ) {
        if (event.status.online === false) accountDown('心跳报告离线')
        else if (event.status.online === true) accountUp(generation)
      } else if (event.meta_event_type === 'lifecycle') {
        if (event.sub_type === 'disable') accountDown('disable')
        else if (event.sub_type === 'enable') accountUp(generation)
      }
    },
    onState(state, detail) {
      const current = ++generation
      pending = []
      if (state === 'connected') {
        void verify(current).catch((error) => options.log.warn('处理登录事件失败', error))
      } else {
        stopHealthPoll()
        verified = false
        accountOnline = false
        login = { uin: '', nickname: '', wxid: '' }
        const reason = [state, detail].filter(Boolean).join(': ')
        bot.markOffline(reason || state)
        // 从未上线过（如令牌 401）也要回写 reason，避免面板一直显示「正在连接」
        options.onOffline(bot, reason || state)
      }
      options.onState(state, detail)
    },
  })
  const bot = new OneBotBot({
    id: options.id,
    expandForwards: options.expandForwards,
    imageByPath: options.imageByPath,
    isConnected: () => client.isConnected(),
    speak: options.speak,
    recordFile: options.recordFile,
    log: options.log,
    call: (action, params, opts) => client.call(action, params, opts),
  })

  function goOnline(current: number) {
    accountOnline = true
    bot.markOnline()
    void bot.discoverNativeActions().catch((error) => options.log.debug(String(error)))
    options.onOnline(bot)
    flush(current)
  }

  /** 网关仍连着，但报告账号掉线（会话登出 / 被踢 / 风控） */
  function accountDown(reason: string) {
    if (!verified || !accountOnline) return
    accountOnline = false
    options.log.warn('网关报告账号不可用：' + reason)
    bot.markOffline('网关账号' + reason)
    options.onOffline(bot, 'offline')
  }

  function accountUp(current: number) {
    if (!verified || accountOnline || current !== generation) return
    options.log.info('网关报告账号恢复在线')
    goOnline(current)
  }

  /**
   * 网关健康轮询。
   *
   * OneBot 的 WS 通着不等于「账号可用」：wxbot 这类网关在微信会话被登出后
   * 仍会保持 WS 服务，只是所有动作都会失败。只按 WS 状态判断在线，
   * 面板会一直显示「在线」，排查时极具误导。
   * 这里周期性问一次 get_status：online=false 标记离线，之后 online=true 再恢复。
   */
  let healthTimer: ReturnType<typeof setTimeout> | undefined

  function stopHealthPoll() {
    clearTimeout(healthTimer)
    healthTimer = undefined
  }

  function startHealthPoll(current: number) {
    stopHealthPoll()
    const next = () => {
      healthTimer = setTimeout(() => void tick(), options.healthIntervalMs ?? 30_000)
      healthTimer.unref?.()
    }
    const tick = async () => {
      if (current !== generation) return
      try {
        const st = await client.call('get_status', {}, { timeoutMs: 8_000, retries: 0 })
        // 网关没实现 get_status 时 properties 里不会带 online，维持现状
        if (current === generation && st && typeof st === 'object' && 'online' in st) {
          if (st.online === false) accountDown(typeof st.state === 'string' ? st.state : 'offline')
          else if (st.online === true) accountUp(current)
        }
      } catch {
        // 轮询失败不立刻判死：可能只是一次超时，交给 WS 生命周期处理
      }
      if (current === generation) next()
    }
    next()
  }

  async function verify(current: number) {
    let info: LoginInfo
    try {
      info = await client.call('get_login_info', {}, { timeoutMs: 10_000 })
    } catch (error) {
      if (current === generation) {
        options.log.warn('核对登录账号失败，稍后重连', error)
        client.reconnect()
      }
      return
    }
    if (current !== generation) return
    const uin = String(info?.user_id ?? '')
    if (!uin) {
      options.log.warn('网关还没返回登录账号，稍后重连')
      client.reconnect()
      return
    }
    const expected = options.expectedAccount() ?? boundAccount
    if (expected !== undefined && !matchesAccount(String(expected), info)) {
      wrongAccount = uin
      client.stop()
      return
    }
    boundAccount = uin
    const wxid = String(info?.wxid ?? '').trim()
    login = { uin, nickname: info.nickname || '', wxid }
    wrongAccount = ''
    verified = true
    bot.setSelfId(uin, info.nickname, wxid)
    startHealthPoll(current)
    goOnline(current)
    if (current === generation) await options.onReady?.()
  }

  return {
    client,
    bot,
    get verified() {
      return verified
    },
    get accountOnline() {
      return verified && accountOnline
    },
    get login() {
      return login
    },
    get wrongAccount() {
      return wrongAccount
    },
    clearMismatch() {
      wrongAccount = ''
    },
  }
}
