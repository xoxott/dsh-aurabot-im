import { test } from 'node:test'
import assert from 'node:assert/strict'
import { noticeRoom, ownerRoom } from '../../src/core/config/owners.ts'
import { normalize } from '../../src/core/config/state/normalize.ts'

const owners = [{ platform: 'onebot', botId: 'adapter-onebot', userId: '787192042', role: 5 }]

test('通知目标：没配就用主人私聊', () => {
  const room = noticeRoom({ owners })
  assert.match(room, /^private:787192042#/)
  assert.equal(room, ownerRoom({ owners }))
})

test('通知目标：配了小号就发到小号（共用账号时主人私聊等于自己发给自己）', () => {
  const cfg = normalize({
    owners,
    noticeTarget: { platform: 'onebot', botId: 'adapter-onebot', id: '491735319' },
  })
  assert.deepEqual(cfg.noticeTarget, {
    platform: 'onebot',
    botId: 'adapter-onebot',
    id: '491735319',
  })
  const room = noticeRoom(cfg)
  assert.match(room, /^private:491735319#/)
  assert.notEqual(room, ownerRoom(cfg))
})

test('通知目标：字段不完整时忽略，退回主人私聊', () => {
  for (const bad of [{}, { platform: 'onebot' }, { platform: '', id: '1' }, { platform: 'onebot', id: '   ' }]) {
    const cfg = normalize({ owners, noticeTarget: bad })
    assert.equal(cfg.noticeTarget, null, JSON.stringify(bad) + ' 应被忽略')
    assert.match(noticeRoom(cfg), /^private:787192042#/)
  }
})

test('通知目标：可以不填 botId（单账号场景）', () => {
  const cfg = normalize({ owners, noticeTarget: { platform: 'onebot', id: '491735319' } })
  assert.equal(cfg.noticeTarget.botId, undefined)
  assert.match(noticeRoom(cfg), /^private:491735319#/)
})
