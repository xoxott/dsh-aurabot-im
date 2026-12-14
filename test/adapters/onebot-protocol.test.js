import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { startMockOneBot } from '../helpers/mock-onebot.js'
import { createOneBotConnection } from '../../packages/adapters/onebot/src/connection.ts'
import { createOneBotClient, OneBotError } from '../../packages/adapters/onebot/src/client.ts'
import { isMessageEvent } from '../../packages/adapters/onebot/src/inbound.ts'
import { forwardNodes, readForward } from '../../packages/adapters/onebot/src/message/forward.ts'
import { matchesAccount } from '../../packages/adapters/onebot/src/account.ts'
import { portOpen, urlTarget } from '../../packages/adapters/onebot/src/probe.ts'
import { config as schema } from '../../packages/adapters/onebot/src/plugin.ts'
import { schemaToSettings } from '../../src/core/config/shape/schema.ts'

const BOT = '20000002'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 8000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return true
    await sleep(20)
  }
  return false
}
const quiet = { info() {}, warn() {}, debug() {} }

async function freePort() {
  const srv = net.createServer()
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const { port } = srv.address()
  await new Promise((r) => srv.close(r))
  return port
}

function connect(endpoint, extra = {}) {
  const states = []
  const events = []
  const offline = []
  let online = 0
  const conn = createOneBotConnection({
    id: 'adapter-onebot',
    endpoint,
    expectedAccount: () => BOT,
    log: quiet,
    onState: (state) => states.push(state),
    onOnline: () => online++,
    onOffline: (_, reason) => offline.push(reason),
    onEvent: (event) => events.push(event),
    ...extra,
  })
  return { conn, states, events, offline, online: () => online }
}

const forwardEp = (mock) => () => ({
  wsUrl: mock.wsUrl,
  wsToken: mock.token,
  httpUrl: '',
  httpToken: '',
})

async function reverseSetup(extra = {}) {
  const mock = await startMockOneBot({ selfId: BOT })
  const port = await freePort()
  const ep = {
    mode: 'reverse',
    reverseHost: '127.0.0.1',
    reversePort: port,
    reversePath: '/onebot/v11/ws',
    wsToken: mock.token,
    wsUrl: '',
    httpUrl: '',
    httpToken: '',
    selfId: BOT,
    ...extra,
  }
  const url = `ws://127.0.0.1:${port}/onebot/v11/ws`
  return { mock, port, ep, url }
}

const msg = (id, extra = {}) => ({
  message_type: 'private',
  user_id: 10001,
  message_id: id,
  message: [{ type: 'text', data: { text: 'hi' } }],
  sender: { user_id: 10001, nickname: '主人' },
  ...extra,
})

test('反向 WS：网关带 Bearer 令牌连入后核对上线，动作和事件都走这条连接', async () => {
  const { mock, port, ep, url } = await reverseSetup()
  const h = connect(() => ep)
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.states.includes('listening')))
    assert.equal(h.conn.client.transport.listening, true)
    assert.equal(h.conn.client.transport.address, url)
    await mock.reverse(url)
    assert.ok(await until(() => h.online() === 1))
    assert.equal(h.conn.verified, true)
    assert.equal(h.conn.bot.selfId, BOT)
    mock.push(msg(1))
    assert.ok(await until(() => h.events.some((e) => e.message_id === 1)))
    assert.equal(await portOpen(port), true)
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
  assert.equal(await portOpen(port), false, 'stop 之后端口必须释放')
})

test('反向 WS：令牌、路径、X-Self-ID、客户端角色不对时拒绝；查询参数令牌可用', async () => {
  const { mock, ep, url, port } = await reverseSetup()
  const h = connect(() => ep)
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.states.includes('listening')))
    await assert.rejects(mock.reverse(url, { accessToken: 'wrong' }), { status: 401 })
    assert.ok(
      await until(() => h.offline.some((r) => /访问令牌不对/.test(String(r)))),
      '令牌错误应浮到机器人离线原因，面板不再停在「正在连接…」',
    )
    assert.match(h.conn.bot.lastErrorMessage, /访问令牌不对/)
    await assert.rejects(mock.reverse(url, { accessToken: '' }), { status: 401 })
    await assert.rejects(mock.reverse(`ws://127.0.0.1:${port}/other`), { status: 404 })
    await assert.rejects(mock.reverse(url, { self: '99999' }), { status: 403 })
    await assert.rejects(mock.reverse(url, { role: 'Event' }), { status: 400 })
    assert.equal(h.conn.client.isConnected(), false)
    await mock.reverse(url, { auth: 'query' })
    assert.ok(await until(() => h.online() === 1))
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('反向 WS：新连接替换旧连接；reconnect 只断开并等网关连回来；重启能重新监听同一端口', async () => {
  const { mock, ep, url } = await reverseSetup()
  const h = connect(() => ep)
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.states.includes('listening')))
    const first = await mock.reverse(url)
    assert.ok(await until(() => h.online() === 1))
    const closed = new Promise((r) => first.once('close', r))
    await mock.reverse(url)
    await closed
    assert.ok(await until(() => h.online() === 2), '替换后应重新核对上线')
    assert.equal(mock.connected(), 1)

    h.conn.client.reconnect()
    assert.ok(await until(() => mock.connected() === 0))
    assert.ok(await until(() => h.conn.client.state === 'listening'))
    assert.equal(h.conn.client.transport.listening, true)

    h.conn.client.restart()
    assert.ok(await until(() => h.conn.client.state === 'listening'))
    await mock.reverse(url)
    assert.ok(await until(() => h.online() === 3))
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('反向 WS：端口被占用时报告监听失败并重试，不影响进程', async () => {
  const { mock, ep, port } = await reverseSetup()
  const blocker = net.createServer()
  await new Promise((r) => blocker.listen(port, '127.0.0.1', r))
  const h = connect(() => ep)
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.conn.client.transport.error === 'EADDRINUSE'))
    assert.equal(h.conn.client.transport.listening, false)
    await new Promise((r) => blocker.close(r))
    assert.ok(await until(() => h.conn.client.transport.listening, 10000))
  } finally {
    h.conn.client.stop()
    blocker.close()
    await mock.close()
  }
})

test('反向 WS 多账号：两个实例共用一个端口，按 X-Self-ID 各收各的连接', async () => {
  const OTHER = '20000003'
  const { mock, port, ep, url } = await reverseSetup()
  const other = await startMockOneBot({ selfId: OTHER, token: mock.token })
  const a = connect(() => ep)
  const b = connect(() => ({ ...ep, selfId: OTHER }), { expectedAccount: () => OTHER })
  try {
    a.conn.client.start()
    b.conn.client.start()
    assert.ok(await until(() => a.states.includes('listening') && b.states.includes('listening')))
    await mock.reverse(url)
    await other.reverse(url)
    assert.ok(await until(() => a.online() === 1 && b.online() === 1))
    assert.equal(a.conn.bot.selfId, BOT)
    assert.equal(b.conn.bot.selfId, OTHER)
    assert.equal(mock.connected() + other.connected(), 2, '两条连接互不替换')
    other.push(msg(7))
    assert.ok(await until(() => b.events.some((e) => e.message_id === 7)))
    assert.equal(a.events.length, 0)

    a.conn.client.stop()
    assert.equal(await portOpen(port), true, '还有实例挂着时端口不能关')
  } finally {
    a.conn.client.stop()
    b.conn.client.stop()
    await mock.close()
    await other.close()
  }
  assert.equal(await portOpen(port), false, '最后一个实例停掉后释放端口')
})

test('反向 WS 多账号：连接没带 X-Self-ID 时用 get_login_info 认出是哪个账号', async () => {
  const OTHER = '20000003'
  const { mock, ep, url } = await reverseSetup()
  const other = await startMockOneBot({ selfId: OTHER, token: mock.token })
  const a = connect(() => ep)
  const b = connect(() => ({ ...ep, selfId: OTHER }), { expectedAccount: () => OTHER })
  try {
    a.conn.client.start()
    b.conn.client.start()
    assert.ok(await until(() => a.states.includes('listening') && b.states.includes('listening')))
    await other.reverse(url, { self: '' })
    assert.ok(await until(() => b.online() === 1))
    assert.equal(a.online(), 0)

    const stray = await startMockOneBot({ selfId: '20000009', token: mock.token })
    const ws = await stray.reverse(url, { self: '' })
    const closed = await new Promise((r) => ws.once('close', (code) => r(code)))
    assert.equal(closed, 4003, '谁都不认的账号直接断开')
    await stray.close()
  } finally {
    a.conn.client.stop()
    b.conn.client.stop()
    await mock.close()
    await other.close()
  }
})

test('正向 WS：配置了账号时带 X-Self-ID，同一网关上的多个账号各连各的', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  const h = connect(() => ({ ...forwardEp(mock)(), selfId: BOT }))
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.online() === 1))
    assert.equal(mock.upgrades.at(-1).selfId, BOT)
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('正向 WS：令牌放在 Authorization 头里（也保留 access_token 查询参数）', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  const h = connect(forwardEp(mock))
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.online() === 1))
    assert.equal(mock.upgrades[0].authorization, `Bearer ${mock.token}`)
    assert.equal(mock.upgrades[0].query, mock.token)
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('正向 WS：握手卡住超时后断开重连', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  mock.state.hangUpgrade = true
  const h = connect(forwardEp(mock), { handshakeTimeoutMs: 200 })
  try {
    h.conn.client.start()
    assert.ok(await until(() => mock.upgrades.length >= 2, 8000), '超时后应重新发起握手')
    assert.ok(h.states.includes('disconnected'))
    mock.state.hangUpgrade = false
    assert.ok(await until(() => h.online() === 1, 8000))
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('meta_event 不当作普通事件；心跳超时强制重连', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  const h = connect(forwardEp(mock), { heartbeatMinMs: 300 })
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.online() === 1))
    mock.push({ post_type: 'meta_event', meta_event_type: 'heartbeat', interval: 50, status: {} })
    mock.push({ post_type: 'meta_event', meta_event_type: 'lifecycle', sub_type: 'connect' })
    await sleep(100)
    assert.equal(h.events.length, 0, '元事件不能交给上层')
    assert.ok(await until(() => h.states.includes('disconnected'), 3000), '心跳停了要断开')
    assert.ok(await until(() => h.online() === 2, 8000), '断开后自动重连上线')
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('心跳报告离线：标记离线、期间事件缓冲，恢复在线后补投', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  const h = connect(forwardEp(mock))
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.online() === 1))
    const beat = (online) =>
      mock.push({
        post_type: 'meta_event',
        meta_event_type: 'heartbeat',
        interval: 5000,
        status: { online, good: online },
      })
    beat(false)
    assert.ok(await until(() => h.offline.length === 1))
    assert.equal(h.conn.bot.status, 'offline')
    assert.equal(h.conn.accountOnline, false)
    mock.push(msg(7))
    await sleep(100)
    assert.equal(h.events.length, 0, '离线期间不能当作在线投递')
    beat(true)
    assert.ok(await until(() => h.online() === 2))
    assert.equal(h.conn.bot.status, 'online')
    assert.ok(await until(() => h.events.some((e) => e.message_id === 7)), '恢复后补投')

    mock.push({ post_type: 'meta_event', meta_event_type: 'lifecycle', sub_type: 'disable' })
    assert.ok(await until(() => h.offline.length === 2))
    mock.push({ post_type: 'meta_event', meta_event_type: 'lifecycle', sub_type: 'enable' })
    assert.ok(await until(() => h.online() === 3))
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('健康轮询：仅有 good=false 也标记离线（兼容只回 good 的网关）', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  const h = connect(forwardEp(mock), { healthIntervalMs: 80 })
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.online() === 1))
    mock.state.status = { good: false, state: 'logged_out' }
    assert.ok(
      await until(() => h.offline.length >= 1, 3000),
      'get_status 只有 good=false 也应判离线',
    )
    assert.equal(h.conn.bot.status, 'offline')
    mock.state.status = { good: true }
    assert.ok(await until(() => h.online() === 2, 3000), 'good=true 后应恢复')
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('bot_offline 通知标记离线；健康轮询看到 online 后恢复', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  const h = connect(forwardEp(mock), { healthIntervalMs: 100 })
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.online() === 1))
    mock.state.status = { online: false, state: 'kicked' }
    mock.push({
      post_type: 'notice',
      notice_type: 'bot_offline',
      tag: '被踢',
      message: '在别处登录',
    })
    assert.ok(await until(() => h.offline.length === 1))
    assert.ok(
      h.events.some((e) => e.notice_type === 'bot_offline'),
      '通知本身仍交给上层记录',
    )
    await sleep(400)
    assert.equal(h.online(), 1, '轮询仍报告离线时不恢复')
    mock.state.status = { online: true }
    assert.ok(await until(() => h.online() === 2))
    mock.state.status = { online: false, state: 'logout' }
    assert.ok(await until(() => h.offline.length === 2), '轮询报告离线后继续轮询')
    mock.state.status = { online: true }
    assert.ok(await until(() => h.online() === 3))
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('事件 self_id 和核对的账号不一致时丢弃', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  const h = connect(forwardEp(mock))
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.online() === 1))
    mock.push(msg(11, { self_id: 30000003 }))
    mock.push(msg(12))
    assert.ok(await until(() => h.events.some((e) => e.message_id === 12)))
    assert.equal(
      h.events.some((e) => e.message_id === 11),
      false,
    )
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('status=async / retcode=1 按成功处理（WS 与 HTTP）', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  mock.state.asyncActions = ['set_group_kick']
  const ws = createOneBotClient({
    endpoint: forwardEp(mock),
    onEvent() {},
    log: quiet,
  })
  const http = createOneBotClient({
    endpoint: () => ({ httpUrl: mock.httpUrl, httpToken: mock.token, wsUrl: '', wsToken: '' }),
    onEvent() {},
    log: quiet,
  })
  try {
    ws.start()
    http.start()
    assert.ok(await until(() => ws.isConnected()))
    assert.equal(await ws.call('set_group_kick', { group_id: 1, user_id: 2 }), null)
    assert.equal(await http.call('set_group_kick', { group_id: 1, user_id: 2 }), null)
  } finally {
    ws.stop()
    http.stop()
    await mock.close()
  }
})

test('HTTP 404 视为动作不支持、401/403 提示令牌，都不重试', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  mock.state.httpStatus = { get_cookies: 404, send_like: 401, get_status: 403 }
  const c = createOneBotClient({
    endpoint: () => ({ httpUrl: mock.httpUrl, httpToken: mock.token, wsUrl: '', wsToken: '' }),
    onEvent() {},
    log: quiet,
    retryDelays: [10, 10],
  })
  try {
    c.start()
    await assert.rejects(c.call('get_cookies'), (error) => {
      assert.ok(error instanceof OneBotError)
      assert.equal(error.outcome, 'rejected')
      assert.match(error.message, /不支持/)
      return true
    })
    for (const action of ['send_like', 'get_status'])
      await assert.rejects(c.call(action), (error) => {
        assert.equal(error.outcome, 'rejected')
        assert.match(error.message, /令牌/)
        return true
      })
    assert.equal(mock.sent('get_cookies').length, 1)
    assert.equal(mock.sent('send_like').length, 1)
  } finally {
    c.stop()
    await mock.close()
  }
})

test('message_sent 回显不当作收到的消息', () => {
  const base = {
    post_type: 'message',
    message_type: 'private',
    user_id: 1,
    self_id: 2,
    message: [],
  }
  assert.equal(isMessageEvent(base), true)
  assert.equal(isMessageEvent({ ...base, post_type: 'message_sent' }), false)
  assert.equal(isMessageEvent({ ...base, self_id: undefined }), true)
})

test('公众号 / 微信系统号私聊不当作收到的消息', () => {
  const base = {
    post_type: 'message',
    message_type: 'private',
    user_id: 672218291,
    self_id: 2,
    message: [],
  }
  assert.equal(
    isMessageEvent({ ...base, sender: { wxid: 'gh_c7e6050a63bd', nickname: '乾坤知评' } }),
    false,
  )
  assert.equal(isMessageEvent({ ...base, user_id: 'filehelper' }), false)
  assert.equal(isMessageEvent({ ...base, sender: { wxid: 'wxid_friend' } }), true)
})

test('只丢机器人自己发出的 message_id；同号在别的设备发的消息照常收到', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  const h = connect(forwardEp(mock))
  try {
    h.conn.client.start()
    assert.ok(await until(() => h.online() === 1))
    mock.state.sendMessageId = 501
    const sent = await h.conn.client.call('send_private_msg', { user_id: 1, message: 'hi' })
    assert.equal(sent.message_id, 501)
    mock.push(msg(501, { user_id: BOT }))
    mock.push(msg(502, { user_id: BOT }))
    mock.push(msg(503))
    assert.ok(await until(() => h.events.some((e) => e.message_id === 503)))
    assert.ok(await until(() => h.events.some((e) => e.message_id === 502)))
    assert.equal(
      h.events.some((e) => e.message_id === 501),
      false,
      '机器人自己发出的消息回显要丢掉',
    )
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})

test('合并转发：兼容标准 OneBot 11 的 node 段（data.message）和 messages 两种形状', async () => {
  const node = (user_id, nickname, text) => ({
    type: 'node',
    data: { user_id, nickname, content: [{ type: 'text', data: { text } }] },
  })
  assert.equal(forwardNodes({ message: [node(1, 'a', 'x')] }).length, 1)
  assert.equal(forwardNodes({ messages: [{}, {}] }).length, 2)
  assert.equal(forwardNodes([{}]).length, 1)
  assert.deepEqual(forwardNodes(null), [])

  const responses = {
    std: { message: [node(10, '小明', '你好'), node(11, '小红', '在吗')] },
    old: { messages: [{ sender: { user_id: 12, nickname: '老王' }, message: '吃了吗' }] },
  }
  const onebot = { call: async (_, { id }) => responses[id] }
  const std = await readForward(onebot, 'std', { selfId: BOT })
  assert.deepEqual(std.lines, ['  小明：你好', '  小红：在吗'])
  const old = await readForward(onebot, 'old', { selfId: BOT })
  assert.deepEqual(old.lines, ['  老王：吃了吗'])
})

test('账号匹配：数字 id、wxid、昵称都认', () => {
  const info = { user_id: 123, wxid: 'wxid_abc', nickname: '小鱼' }
  for (const value of ['123', 'wxid_abc', '小鱼']) assert.equal(matchesAccount(value, info), true)
  assert.equal(matchesAccount('456', info), false)
  assert.equal(matchesAccount('', { user_id: 123 }), false)
})

test('端口探测用地址里的主机，并按协议补默认端口', () => {
  assert.deepEqual(urlTarget('ws://gateway:3001'), { host: 'gateway', port: 3001 })
  assert.deepEqual(urlTarget('wss://example.com/ws'), { host: 'example.com', port: 443 })
  assert.deepEqual(urlTarget('ws://10.0.0.2'), { host: '10.0.0.2', port: 80 })
  assert.deepEqual(urlTarget('http://[::1]:3000'), { host: '::1', port: 3000 })
  assert.equal(urlTarget(''), undefined)
  assert.equal(urlTarget('不是地址'), undefined)
})

test('配置：旧配置没有 mode 按正向；反向字段有默认值；面板按 mode 显示字段', () => {
  const old = schema({ wsUrl: 'ws://127.0.0.1:3001', selfId: '1' })
  assert.equal(old.mode, 'forward')
  assert.equal(old.wsUrl, 'ws://127.0.0.1:3001')
  assert.equal(schema({}).wsUrl, 'ws://127.0.0.1:3001')
  const reverse = schema({ mode: 'reverse' })
  assert.equal(reverse.reversePort, 8095)
  assert.equal(reverse.reversePath, '/onebot/v11/ws')
  assert.equal(reverse.reverseHost, '127.0.0.1')
  assert.equal(reverse.wsUrl, undefined)
  const fields = Object.fromEntries(schemaToSettings(schema).map((f) => [f.key, f]))
  assert.equal(fields.mode.default, 'forward')
  assert.deepEqual(fields.wsUrl.when, { mode: 'forward' })
  for (const key of ['reverseHost', 'reversePort', 'reversePath'])
    assert.deepEqual(fields[key].when, { mode: 'reverse' })
  assert.equal(fields.wsToken.when, undefined)
  assert.equal(fields.httpUrl.visibleWhen, 'httpEnabled')
})

test('正向 WS：访问令牌被拒（401）时保留认证失败原因，不被重连状态覆盖', async () => {
  const mock = await startMockOneBot({ selfId: BOT, token: 'correct-token' })
  const h = connect(() => ({
    wsUrl: mock.wsUrl,
    wsToken: 'wrong-token',
    httpUrl: '',
    httpToken: '',
  }))
  try {
    h.conn.client.start()
    assert.ok(
      await until(() => h.offline.some((r) => /访问令牌被拒绝/.test(String(r))), 5000),
      '401 拒绝时应立即回报认证失败原因',
    )
    // 等一轮 disconnected -> connecting 重连尝试，确认原因不被冲掉
    await sleep(350)
    assert.match(h.conn.bot.lastErrorMessage, /访问令牌被拒绝/)
    assert.ok(
      h.offline.every((r) => /访问令牌被拒绝/.test(String(r))),
      '重连期间的 disconnected/connecting 不应把原因改成 connecting/disconnected',
    )
  } finally {
    h.conn.client.stop()
    await mock.close()
  }
})
