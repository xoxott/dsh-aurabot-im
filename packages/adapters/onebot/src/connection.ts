import { OneBotBot } from './bot.ts'
import { createOneBotClient } from './client.ts'
import type { VoiceResolver } from '../../../../src/core/message/element/voice-element.ts'

interface ConnectionOptions {
  id?: string
  expandForwards?: boolean
  imageByPath?: boolean
  endpoint(): { httpUrl: string; wsUrl: string; httpToken: string; wsToken: string }
  expectedAccount(): string | undefined
  enabled(): boolean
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
}

export function createOneBotConnection(options: ConnectionOptions) {
  let generation = 0
  let boundAccount: string | undefined
  let verified = false
  let wrongAccount = ''
  let login = { uin: '', nickname: '', at: 0 }
  let pending: unknown[] = []

  const client = createOneBotClient({
    endpoint: options.endpoint,
    log: options.log,
    onEvent(event) {
      if (verified) return options.onEvent(event)
      if (client.state !== 'connected') return
      if (pending.length === 200) pending.shift()
      pending.push(event)
    },
    onState(state, detail) {
      const current = ++generation
      pending = []
      if (state === 'connected') {
        void verify(current).catch((error) => options.log.warn('处理登录事件失败', error))
      } else {
        stopHealthPoll()
        const wasVerified = verified
        verified = false
        login = { uin: '', nickname: '', at: login.at }
        bot.markOffline(state)
        if (wasVerified) options.onOffline(bot, state)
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
    call: (action, params, opts) =>
      options.enabled()
        ? client.call(action, params, opts)
        : Promise.resolve({ ok: false, simulated: true }),
  })

  /**
   * 网关健康轮询。
   *
   * OneBot 的 WS 通着不等于「账号可用」：wxbot 这类网关在微信会话被登出后
   * 仍会保持 WS 服务，只是所有动作都会失败。只按 WS 状态判断在线，
   * 面板会一直显示「在线」，排查时极具误导。
   * 这里周期性问一次 get_status，online=false 就标记离线（支持恢复）。
   */
  let healthTimer: ReturnType<typeof setInterval> | undefined

  function stopHealthPoll() {
    if (healthTimer) clearInterval(healthTimer)
    healthTimer = undefined
  }

  function startHealthPoll(current: number) {
    stopHealthPoll()
    healthTimer = setInterval(() => {
      if (current !== generation) return stopHealthPoll()
      void (async () => {
        try {
          const st = await client.call('get_status', {}, { timeoutMs: 8_000 })
          if (current !== generation) return
          // 网关没实现 get_status 时 properties 里不会带 online，按在线处理
          if (st && typeof st === 'object' && 'online' in st && st.online === false) {
            const reason = typeof st.state === 'string' ? st.state : 'offline'
            options.log.warn('网关报告账号不可用：' + reason)
            stopHealthPoll()
            bot.markOffline('网关账号' + reason)
            options.onOffline(bot, 'offline')
          }
        } catch {
          // 轮询失败不立刻判死：可能只是一次超时，交给 WS 生命周期处理
        }
      })()
    }, 30_000)
    // 不要因为这个定时器让进程退不出去
    healthTimer.unref?.()
  }

  async function verify(current: number) {
    let info: { user_id?: string | number; nickname?: string }
    try {
      info = await client.call('get_login_info', {}, { timeoutMs: 10_000 })
    } catch (error) {
      if (current === generation) {
        options.log.warn('核对登录账号失败', error)
        client.stop()
      }
      return
    }
    if (current !== generation) return
    const uin = String(info?.user_id ?? '')
    // 配置里填的可能是数字 user_id，也可能是更好认的微信号/昵称，
    // 三种都认，避免用户被迫填一串数字。
    const wxid = String((info as { wxid?: unknown } | undefined)?.wxid ?? '')
    const nick = String(info?.nickname ?? '')
    const matches = (value: string) =>
      value === uin || (Boolean(wxid) && value === wxid) || (Boolean(nick) && value === nick)
    const expected = options.expectedAccount() ?? boundAccount
    if (!uin || (expected !== undefined && !matches(String(expected)))) {
      wrongAccount = uin
      client.stop()
      return
    }
    boundAccount = uin
    login = { uin, nickname: info.nickname || '', at: Date.now() }
    wrongAccount = ''
    verified = true
    bot.setSelfId(uin, info.nickname)
    bot.markOnline()
    startHealthPoll(current)
    void bot.discoverNativeActions().catch((error) => options.log.debug(String(error)))
    options.onOnline(bot)
    for (const event of pending.splice(0)) {
      if (current !== generation) return
      options.onEvent(event)
    }
    if (current === generation) await options.onReady?.()
  }

  return {
    client,
    bot,
    get verified() {
      return verified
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
