import { test } from 'node:test'
import assert from 'node:assert/strict'
import { onlineOwnerTargets } from '../../src/core/bot/owner-targets.ts'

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
