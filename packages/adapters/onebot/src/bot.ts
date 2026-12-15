import type {
  BotStatus,
  Capability,
  Channel,
  FileRef,
  Guild,
  GuildMember,
  Message,
  MessageQuery,
  ReplyElements,
  SendOptions,
  User,
} from '../../../../src/types/adapter/bot.ts'
import { Bot, BotStateError } from '../../../../src/core/bot/index.ts'
import { createForwardExpansion, forwardBudget } from './message/project.ts'
import { messageSource } from './message/source.ts'
import { OneBotMessageEncoder } from './message/encoder.ts'
import { fromOneBot, supportsOneBotElement } from './element.ts'
import { contactDisplayName, contactPrimaryName } from './contact-label.ts'
import { toText, type ElementSource } from '../../../../src/core/message/element/element.ts'
import { type VoiceResolver } from '../../../../src/core/message/element/voice-element.ts'

export interface OneBotCall {
  (
    action: string,
    params?: Record<string, unknown>,
    options?: { retries?: number; timeoutMs?: number },
  ): Promise<any>
}

export interface OneBotBotInit {
  expandForwards?: boolean
  imageByPath?: boolean
  call: OneBotCall
  isConnected: () => boolean
  selfId?: string
  id?: string

  speak?: VoiceResolver
  recordFile?: VoiceResolver
  log?: { warn: (...args: any[]) => void }
}

const pokeAttributes = {
  id: '可选。填写目标成员的 user_id（该账号在网关上的数字 ID）。私聊只能戳当前对方。群聊省略时戳本条消息的发言人，没有发言人时需指定目标。',
}

/**
 * 网关账号头像。
 *
 * OneBot 11 是通用协议，网关背后不一定是 QQ——wxbot 提供的就是微信，
 * 而且它的 selfId 是 wxid 的数字哈希，照样长得像 QQ uin。
 * 所以**不去猜**：默认不生成头像，由面板上传或昵称首字兜底。
 * 需要 qlogo 之类可以显式配置模板（{id} 为占位符）：
 *   AURABOT_ONEBOT_AVATAR_TEMPLATE='https://q1.qlogo.cn/g?b=qq&nk={id}&s=100'
 */
function avatarOf(id: string): string | undefined {
  const bare = String(id || '').trim()
  if (!bare) return undefined
  const template = String(process.env.AURABOT_ONEBOT_AVATAR_TEMPLATE ?? '').trim()
  if (!template) return undefined
  return template.replace('{id}', encodeURIComponent(bare))
}

export class OneBotBot extends Bot {
  readonly platform = 'onebot'
  readonly replyConstraints =
    '合并转发请使用已有的转发 ID，例如 <message><message id="转发ID" forward/></message>。自行拼接的子消息只会按普通内容发送。'
  /**
   * 回复里可用的原生元素。
   *
   * 之前是静态列表，微信网关也会被提示可以去 poke——
   * 但微信没有戳一戳，调 send_poke 只会得到 unknown action。
   * 现在按网关自报的 get_supported_actions 收敛（见 discoverNativeActions）。
   */
  replyElements: ReplyElements = {}
  private readonly pokeElements = {
    'onebot:poke': {
      description: '想轻轻提醒对方或回应对方的戳一戳时，戳一下对方。需要网关支持；不支持时（例如微信）调用会失败。',
      attributes: pokeAttributes,
      example: '<message><onebot:poke/></message>',
    },
    poke: {
      description: '戳一戳的兼容写法，作用同 onebot:poke。新回复优先用 onebot:poke。',
      attributes: pokeAttributes,
      example: '<message><poke/></message>',
    },
  } as const satisfies ReplyElements
  readonly call: OneBotCall
  readonly expandForwards: ReturnType<typeof createForwardExpansion>
  private readonly connected: () => boolean
  private nickname?: string
  /** 真实微信号 / 配置的账号标识，面板副标题用（比数字 user_id 好认） */
  private accountId?: string
  private self: string
  private readonly key: string
  private readonly imageByPath: boolean
  private readonly speak?: VoiceResolver
  private readonly recordFile?: VoiceResolver
  private readonly log?: { warn: (...args: any[]) => void }
  private state: BotStatus = 'registered'
  private lastError = ''
  private versionInfo?: Promise<
    { app_name?: string; name?: string; app_version?: string } | undefined
  >
  private loginGeneration = 0
  private actions: readonly string[] = []

  get nativeActions(): readonly string[] {
    return this.status === 'online' ? this.actions : []
  }

  constructor(init: OneBotBotInit) {
    super()
    this.expandForwards = createForwardExpansion(this, init.expandForwards !== false)
    this.call = init.call
    this.connected = init.isConnected
    this.self = init.selfId ?? ''
    this.key = init.id || init.selfId || 'onebot'
    this.imageByPath = init.imageByPath !== false
    this.speak = init.speak
    this.recordFile = init.recordFile
    this.log = init.log
  }

  get id(): string {
    return this.key
  }

  get selfId(): string {
    return this.self
  }

  get status(): BotStatus {
    if (this.state === 'online' && !this.connected()) return 'offline'
    return this.state
  }

  get lastErrorMessage(): string {
    return this.lastError
  }

  get user(): User {
    const id = this.selfId
    return {
      id,
      name: this.nickname,
      ...(this.accountId ? { account: this.accountId } : {}),
      avatar: avatarOf(id),
      ...(this.accountId ? { raw: { wxid: this.accountId } } : {}),
    }
  }

  setSelfId(selfId: string, nickname?: string, accountId?: string): void {
    this.nickname = nickname
    this.self = String(selfId)
    if (accountId !== undefined) {
      const account = String(accountId || '').trim()
      this.accountId = account && account !== String(selfId) ? account : undefined
    }
  }

  markOnline(): void {
    this.loginGeneration++
    this.versionInfo = undefined
    this.actions = []
    this.state = 'online'
  }

  markOffline(reason?: string): void {
    this.loginGeneration++
    this.actions = []
    this.versionInfo = undefined
    this.state = 'offline'
    if (reason) this.lastError = reason
  }

  markError(error: Error): void {
    this.state = 'error'
    this.lastError = error.message
  }

  private readVersion() {
    return (this.versionInfo ??= this.call(
      'get_version_info',
      {},
      { timeoutMs: 4000, retries: 0 },
    ).catch(() => undefined))
  }

  async discoverNativeActions(): Promise<void> {
    const generation = this.loginGeneration
    const opts = { timeoutMs: 4000, retries: 0 }
    const result = await this.call('get_supported_actions', {}, opts).catch(() => undefined)
    const names = Array.isArray(result) ? result : result?.actions
    if (generation === this.loginGeneration && this.status === 'online') {
      this.actions = Array.isArray(names)
        ? names.filter((name): name is string => typeof name === 'string')
        : []
      // 只有网关真的支持 send_poke 才把戳一戳放进回复元素
      this.replyElements = this.actions.includes('send_poke') ? this.pokeElements : {}
    }
  }

  supports(capability: Capability): boolean {
    return capability === 'reaction' || supportsOneBotElement(capability)
  }

  protected createMessageEncoder(id: string, options?: SendOptions, direct = false) {
    const self = this.selfId
    const call = (method: string, params: Record<string, unknown>, retries?: number) => {
      options?.signal?.throwIfAborted()
      if (this.status !== 'online' || this.selfId !== self) throw new BotStateError(this, method)
      return this.call(method, params, { timeoutMs: options?.timeoutMs, retries })
    }
    return new OneBotMessageEncoder(
      direct ? { user_id: id } : { group_id: id },
      call,
      options?.sourceUserId,
      this.speak,
      this.recordFile,
      this.log,
      this.imageByPath,
      options?.signal,
    )
  }

  async sendPrivateMessage(userId: string, content: unknown, options?: SendOptions) {
    return this.createMessageEncoder(userId, options, true).send(content as ElementSource)
  }

  async getSelf(): Promise<User> {
    const generation = this.loginGeneration
    const info = await this.callApi('get_login_info')
    if (generation !== this.loginGeneration) throw new BotStateError(this, 'getSelf')
    const id = String(info?.user_id ?? this.selfId)
    const account = String(info?.wxid ?? info?.alias ?? '').trim()
    if (id)
      this.setSelfId(
        id,
        info?.nickname ?? (id === this.selfId ? this.nickname : undefined),
        account || this.accountId,
      )
    return { ...this.user, raw: info }
  }

  async getUser(userId: string): Promise<User> {
    const info = await this.callApi('get_stranger_info', {
      user_id: String(userId),
      no_cache: true,
    })
    return {
      id: String(info?.user_id ?? userId),
      // 面板/权限用主名；聊天展示另走 contactDisplayName
      name: contactPrimaryName(info, String(info?.user_id ?? userId)),
      nick: String(info?.nickname || ''),
      raw: info,
    }
  }

  async getFriendList(): Promise<User[]> {
    // wxbot：resolve>0 会当场补缺名（一次 1~2 个），面板打开白名单会被拖成「正在读取好友」。
    // 通讯录已有缓存时（wxbot「已缓存名字」）直接 resolve:0 吃缓存即可；
    // 缺名交给 wxbot 后台 filler /「补一批名字」，不要在每次拉表时同步补。
    const list = await this.callApi('get_friend_list', { resolve: 0 })
    return (Array.isArray(list) ? list : []).map((item) => ({
      id: String(item?.user_id ?? ''),
      name: contactPrimaryName(item, String(item?.user_id ?? '')),
      nick: String(item?.nickname || ''),
      raw: item,
    }))
  }

  async getGuild(guildId: string): Promise<Guild> {
    const info = await this.callApi('get_group_info', { group_id: String(guildId), no_cache: true })
    return {
      id: String(info?.group_id ?? guildId),
      name: String(info?.group_name ?? ''),
      raw: info,
    }
  }

  async getGuildList(): Promise<Guild[]> {
    // 同上：群名也从缓存取，不在面板请求里触发批量补齐
    const list = await this.callApi('get_group_list', { resolve: 0 })
    return (Array.isArray(list) ? list : []).map((item) => ({
      id: String(item?.group_id ?? ''),
      name: String(item?.group_name ?? ''),
      raw: item,
    }))
  }

  async getUserList(guildId: string): Promise<GuildMember[]> {
    const list = await this.callApi('get_group_member_list', { group_id: String(guildId) })
    return (Array.isArray(list) ? list : []).map((item) => {
      const role = String(item?.role ?? '')
      return {
        user: {
          id: String(item?.user_id ?? ''),
          name: String(item?.card || item?.nickname || ''),
          nick: String(item?.nickname || ''),
        },
        nick: String(item?.card || ''),
        roles: role === 'owner' ? ['owner'] : role === 'admin' ? ['admin'] : [],
        joinedAt: Number(item?.join_time) ? Number(item.join_time) * 1000 : undefined,
        raw: item,
      }
    })
  }

  async getChannel(channelId: string, type?: Message['channelType']): Promise<Channel> {
    const id = String(channelId)
    if (type === 'private') return { id, type: 'direct' }
    const info = await this.callApi('get_group_info', { group_id: id, no_cache: true })
    return { id, type: 'text', name: String(info?.group_name ?? ''), guildId: id, raw: info }
  }

  async getChannelList(guildId: string): Promise<Channel[]> {
    if (guildId) return [await this.getChannel(guildId)]
    const guilds = await this.getGuildList()
    return guilds.map((guild) => ({
      id: guild.id,
      type: 'text' as const,
      name: guild.name,
      guildId: guild.id,
    }))
  }

  async getMessage(channelId: string, messageId: string): Promise<Message> {
    const info = await this.callApi('get_msg', { message_id: String(messageId) })
    const { type, id: channel } = messageSource(info, this.selfId)
    if (!channel || channel !== channelId) throw Error('引用消息不属于当前会话')
    return this.projectMessage(info, channel, type, forwardBudget())
  }

  async getMessagePage(channelId: string, query: MessageQuery = {}) {
    const limit = Math.max(1, Math.min(Math.trunc(query.limit || 20), 100))
    const history = await this.getMessageList(channelId, {
      ...query,
      limit: Math.min(limit + 2, 100),
      order: 'asc',
    })
    const preceding = history.filter((message) => message.id !== query.next)
    const data = preceding.slice(-limit)
    const oldest = data[0]?.id
    const prev = oldest && (preceding.length > limit || history.length === 100) ? oldest : undefined
    return { data: query.order === 'desc' ? data.reverse() : data, prev }
  }

  async getMessageList(channelId: string, query: MessageQuery = {}): Promise<Message[]> {
    if (query.direction && query.direction !== 'before') throw Error('OneBot 仅支持向前翻阅历史')
    const id = String(channelId)
    const count = Math.max(1, Math.min(Number(query.limit) || 20, 100))
    const direct = query.address === 'user' || query.channelType === 'private'
    const target = direct ? { user_id: id } : { group_id: id }
    const params: Record<string, unknown> = { ...target, count }
    if (query.next !== undefined) {
      if (
        !/^-?\d+$/.test(query.next) ||
        !Number.isSafeInteger(Number(query.next)) ||
        Number(query.next) === 0
      )
        throw new Error('无效的 OneBot 消息游标')
      params.message_id = Number(query.next)
      params.reverse_order = true
    }
    const result = await this.callApi(
      direct ? 'get_friend_msg_history' : 'get_group_msg_history',
      params,
    )
    const rows = Array.isArray(result) ? result : result?.messages
    if (!Array.isArray(rows)) return []
    const budget = forwardBudget()
    const resultRows: Message[] = []
    for (const item of rows)
      resultRows.push(
        await this.projectMessage(item, channelId, direct ? 'private' : 'group', budget),
      )
    return resultRows.sort(
      (a, b) => (query.order === 'desc' ? -1 : 1) * ((a.createdAt ?? 0) - (b.createdAt ?? 0)),
    )
  }

  private async projectMessage(
    raw,
    channel: string,
    channelType: Message['channelType'],
    budget: ReturnType<typeof forwardBudget>,
  ) {
    const row = mapMessage(raw, channel)
    const elements = await this.expandForwards(row.elements, row.id, budget)
    return { ...row, channelType, elements, content: toText(elements) }
  }

  async deleteMessage(channelId: string, messageId: string): Promise<void> {
    void channelId
    await this.callApi('delete_msg', { message_id: String(messageId) })
  }

  async getGuildMember(guildId: string, userId: string): Promise<GuildMember> {
    const row = await this.callApi('get_group_member_info', {
      group_id: guildId,
      user_id: userId,
      no_cache: true,
    })
    return {
      user: { id: String(row.user_id), name: row.nickname },
      nick: row.card || undefined,
      roles: row.role ? [row.role] : [],
      joinedAt: row.join_time ? Number(row.join_time) * 1000 : undefined,
      raw: row,
    }
  }

  async handleFriendRequest(flag: string, approve: boolean) {
    await this.callApi('set_friend_add_request', { flag, approve })
  }

  async handleGuildMemberRequest(flag: string, approve: boolean, reason = '') {
    await this.callApi('set_group_add_request', { flag, sub_type: 'add', approve, reason })
  }

  async handleGuildRequest(flag: string, approve: boolean, reason = '') {
    await this.callApi('set_group_add_request', { flag, sub_type: 'invite', approve, reason })
  }

  async kickGuildMember(guildId: string, userId: string, permanent = false) {
    await this.callApi('set_group_kick', {
      group_id: guildId,
      user_id: userId,
      reject_add_request: permanent,
    })
  }

  async muteGuildMember(guildId: string, userId: string, duration: number) {
    if (!Number.isFinite(duration) || duration < 0) throw Error('禁言时长应为非负毫秒数')
    await this.callApi('set_group_ban', {
      group_id: guildId,
      user_id: userId,
      duration: Math.ceil(duration / 1000),
    })
  }

  _request<T = any>(
    action: string,
    params: Record<string, unknown> = {},
    options?: { timeoutMs?: number },
  ): Promise<T> {
    return this.internal<T>(action, params, options)
  }

  async createReaction(
    channelId: string,
    messageId: string,
    emoji: string,
    channelType?: 'private' | 'group',
  ): Promise<void> {
    if (!/^\d+$/.test(emoji) || !Number.isSafeInteger(Number(emoji)))
      throw new Error('OneBot 表情回应需要数字编号')
    const selfId = this.selfId
    const connection = this.readVersion()
    const version = await connection
    if (this.selfId !== selfId || this.versionInfo !== connection)
      throw new BotStateError(this, 'createReaction')
    const implementation = String(version?.app_name || version?.name || '').toLowerCase()
    if (implementation.includes('lagrange')) {
      if (channelType === 'private') throw new Error('该 OneBot 实现只支持群消息表情回应')
      await this._request('set_group_reaction', {
        group_id: channelId,
        message_id: messageId,
        code: emoji,
        is_add: true,
      })
    } else {
      await this._request('set_msg_emoji_like', { message_id: messageId, emoji_id: Number(emoji) })
    }
  }

  override async sendTyping(channelId: string, type?: Message['channelType']): Promise<void> {
    if (type !== 'private') return
    await this.call(
      'set_input_status',
      { user_id: Number(channelId), event_type: 1 },
      { timeoutMs: 5000 },
    )
  }

  override async getFileUrl(
    channelId: string,
    file: FileRef,
    type?: Message['channelType'],
  ): Promise<string> {
    if (file.url && /^(?:https?:|base64:\/\/|data:)/i.test(file.url)) return file.url
    if (!file.id) return ''
    const actions = this.actions
    // 微信网关只有 get_file（CDN fileid + aeskey），没有 QQ 那套 *_file_url
    const wechatFile =
      actions.includes('get_file') &&
      !actions.includes('get_private_file_url') &&
      !actions.includes('get_group_file_url')
    if (wechatFile) {
      const r = await this.call('get_file', { file: file.id }, { timeoutMs: 60000 })
      if (r?.base64) return 'base64://' + String(r.base64)
      if (r?.file) return String(r.file)
      return String(r?.url || '')
    }
    const extra = file.extra || {}
    const r =
      type === 'private'
        ? await this.call(
            'get_private_file_url',
            { user_id: Number(channelId), file_id: file.id, file_hash: String(extra.hash || '') },
            { timeoutMs: 15000 },
          )
        : await this.call(
            'get_group_file_url',
            {
              group_id: Number(channelId),
              file_id: file.id,
              ...(extra.busid ? { busid: extra.busid } : {}),
            },
            { timeoutMs: 15000 },
          )
    return String(r?.url || '')
  }

  override async internal<T = any>(
    action: string,
    params: Record<string, unknown> = {},
    options?: { timeoutMs?: number },
  ): Promise<T> {
    if (this.status !== 'online') throw new BotStateError(this, action)
    return this.call(action, params, options)
  }

  private async callApi<T = any>(action: string, params: Record<string, unknown> = {}): Promise<T> {
    if (this.status !== 'online') throw new BotStateError(this, action)
    return this.call(action, params)
  }
}

export function mapMessage(raw: any, channelId: string): Message {
  const elements = fromOneBot(raw?.message ?? raw?.raw_message ?? '')
  const sender = raw?.sender || {}
  const userId = String(raw?.user_id ?? sender?.user_id ?? '')
  return {
    id: String(raw?.message_id ?? ''),
    channelId: String(channelId),
    userId,
    userName: contactDisplayName(
      {
        card: sender?.card,
        nickname: sender?.nickname ?? raw?.nickname,
        remark: sender?.remark,
        alias: sender?.alias,
        account: sender?.account,
        wxid: sender?.wxid,
      },
      userId,
    ),
    content: toText(elements),
    elements,
    createdAt: Number(raw?.time) ? Number(raw.time) * 1000 : undefined,
    raw,
  }
}
