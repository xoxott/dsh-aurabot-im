import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startMockOneBot } from '../helpers/mock-onebot.js'
import { createOneBotConnection } from '../../packages/adapters/onebot/src/connection.ts'

const BOT = '20000002'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 10000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (fn()) return true
    await sleep(20)
  }
  return false
}
const quiet = { info() {}, warn() {}, debug() {} }

function connect(mock, expected) {
  const states = []
  let online = 0
  const conn = createOneBotConnection({
    id: 'adapter-onebot',
    endpoint: () => ({ wsUrl: mock.wsUrl, wsToken: mock.token, httpUrl: '', httpToken: '' }),
    expectedAccount: () => expected,
    enabled: () => true,
    log: quiet,
    onState: (state) => states.push(state),
    onOnline: () => online++,
    onOffline() {},
    onEvent() {},
  })
  return { conn, states, online: () => online }
}

test('登录核对失败不会永久停止：退避重连后再次核对并上线', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  mock.state.failLogin = 1
  const { conn, states, online } = connect(mock, BOT)
  try {
    conn.client.start()
    assert.ok(await until(() => online() === 1), '重连后应该上线')
    assert.equal(mock.sent('get_login_info').length, 2)
    assert.ok(!states.includes('stopped'), '中途不应进入 stopped')
    assert.equal(conn.verified, true)
  } finally {
    conn.client.stop()
    await mock.close()
  }
})

test('登录账号不匹配：停止连接并记录实际账号', async () => {
  const mock = await startMockOneBot({ selfId: BOT })
  const { conn, states, online } = connect(mock, '99999999')
  try {
    conn.client.start()
    assert.ok(await until(() => states.includes('stopped')))
    assert.equal(conn.wrongAccount, BOT)
    assert.equal(online(), 0)
  } finally {
    conn.client.stop()
    await mock.close()
  }
})
