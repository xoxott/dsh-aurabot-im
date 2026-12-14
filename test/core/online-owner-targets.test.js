import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  onlineOwnerTargets,
  configurableOwnerTargets,
} from '../../src/core/bot/owner-targets.ts'

test('onlineOwnerTargets：无 botId 的主人不会扇出到同平台每个号', () => {
  const targets = onlineOwnerTargets(
    [
      { platform: 'onebot', userId: '10001', role: 5 },
      { platform: 'onebot', botId: 'wx-bot', userId: '20002', role: 5 },
    ],
    [
      { platform: 'onebot', id: 'qq-bot', status: 'online', selfId: '1' },
      { platform: 'onebot', id: 'wx-bot', status: 'online', selfId: '2' },
    ],
  )
  assert.deepEqual(
    targets.map((t) => [t.botId, t.id]),
    [['wx-bot', '20002']],
  )
})

test('onlineOwnerTargets：botId 必须与在线实例一致', () => {
  const targets = onlineOwnerTargets(
    [{ platform: 'onebot', botId: 'missing', userId: '10001', role: 5 }],
    [{ platform: 'onebot', id: 'wx-bot', status: 'online', selfId: '2' }],
  )
  assert.equal(targets.length, 0)
})

test('configurableOwnerTargets：离线号也能进面板，方便改节奏并保存', () => {
  const online = onlineOwnerTargets(
    [{ platform: 'onebot', botId: 'wx-bot', userId: '20002', role: 5 }],
    [{ platform: 'onebot', id: 'wx-bot', status: 'offline', selfId: '2' }],
  )
  assert.equal(online.length, 0)
  const configurable = configurableOwnerTargets(
    [{ platform: 'onebot', botId: 'wx-bot', userId: '20002', role: 5 }],
    [{ platform: 'onebot', id: 'wx-bot', status: 'offline', selfId: '2' }],
  )
  assert.deepEqual(
    configurable.map((t) => [t.botId, t.id]),
    [['wx-bot', '20002']],
  )
})
