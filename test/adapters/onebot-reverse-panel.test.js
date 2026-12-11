import { tempV2Dir } from '../helpers/v2-data.js'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockOneBot } from '../helpers/mock-onebot.js'
import { createFakeDsh } from '../helpers/fake-dsh.js'
import { portOpen } from '../../packages/adapters/onebot/src/probe.ts'

const BOT = '20000002'
const BASE = '/ext/adapter-onebot'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 10000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return true
    await sleep(30)
  }
  return false
}
let mock
let fake
let port
let url

before(async () => {
  const dataDir = tempV2Dir(join(tmpdir(), 'aurabot-onebot-reverse-'))
  process.env.AURABOT_DATA_DIR = dataDir
  process.env.AURABOT_WORKSPACE = join(dataDir, 'ws')
  mock = await startMockOneBot({ selfId: BOT })
  const probe = net.createServer()
  await new Promise((r) => probe.listen(0, '127.0.0.1', r))
  port = probe.address().port
  await new Promise((r) => probe.close(r))
  url = `ws://127.0.0.1:${port}/onebot/v11/ws`
  writeFileSync(
    join(dataDir, 'config.json'),
    JSON.stringify({
      enabled: true,
      setupDone: true,
      owners: [{ platform: 'onebot', userId: '10000001' }],
      modules: { 'adapter-onebot': { enabled: true, instanceBotIds: ['adapter-onebot'] } },
      ext: {
        'adapter-onebot': {
          mode: 'reverse',
          reversePort: port,
          wsToken: mock.token,
          selfId: BOT,
        },
      },
    }),
  )
  fake = createFakeDsh({ brain: async () => '嗯' })
  const host = await import('../../packages/app/index.ts')
  host.apply(fake.ctx)
})

after(async () => {
  fake?.dispose()
  await mock?.close()
  setTimeout(() => process.exit(0), 200).unref()
})

test('反向模式：面板报告监听状态，网关连入后上线', async () => {
  assert.ok(
    await until(async () => (await fake.call(BASE + '/status')).json().reverse?.listening),
    '反向 WS 服务应该开始监听',
  )
  let status = (await fake.call(BASE + '/status')).json()
  assert.equal(status.endpoint.mode, 'reverse')
  assert.equal(status.endpoint.reverseUrl, url)
  assert.match(status.problem, /等网关连进来/)
  let diag = (await fake.call(BASE + '/diagnose')).json()
  const item = (id) => diag.items.find((row) => row.id === id)
  assert.equal(item('reverse-server').ok, true)
  assert.equal(item('gateway').ok, false)
  assert.equal(item('ws-port'), undefined, '反向模式不探测正向 WS 端口')

  await mock.reverse(url)
  assert.ok(
    await until(async () => {
      const s = (await fake.call(BASE + '/status')).json()
      return s.state === 'connected' && s.verified
    }),
  )
  status = (await fake.call(BASE + '/status')).json()
  assert.equal(status.login.uin, BOT)
  assert.equal(status.problem, '')
  diag = (await fake.call(BASE + '/diagnose')).json()
  assert.equal(diag.ok, true)
  const tested = (await fake.call(BASE + '/test')).json()
  assert.equal(tested.ok, true, tested.message)
})

test('反向模式：宿主卸载后端口释放', async () => {
  assert.equal(await portOpen(port), true)
  fake.dispose()
  assert.ok(await until(async () => !(await portOpen(port)), 5000), '卸载后端口不能还占着')
})
