import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  migrateOwnerBotIds,
  noticeRoom,
  ownerRoom,
  personRoom,
  setOwnerBots,
  ownerUserIds,
  staleOwnersWithoutBotId,
  primaryOwner,
} from '../../src/core/config/owners.ts'

test('多账号同平台：没写 botId 的主人不会随便挑号', () => {
  const stop = setOwnerBots(() => [
    { platform: 'onebot', id: 'qq-bot', status: 'online' },
    { platform: 'onebot', id: 'wx-bot', status: 'online' },
  ])
  try {
    const cfg = {
      owners: [{ platform: 'onebot', userId: '10001', role: 5 }],
    }
    assert.equal(ownerRoom(cfg), '')
    assert.equal(personRoom(cfg, '10001'), '')
    assert.equal(primaryOwner(cfg), undefined)
  } finally {
    stop()
  }
})

test('主人写了 botId：闹钟/找人走对应实例', () => {
  const stop = setOwnerBots(() => [
    { platform: 'onebot', id: 'qq-bot', status: 'online' },
    { platform: 'onebot', id: 'wx-bot', status: 'online' },
  ])
  try {
    const cfg = {
      owners: [
        { platform: 'onebot', botId: 'qq-bot', userId: '10001', role: 5 },
        { platform: 'onebot', botId: 'wx-bot', userId: 'wxid_owner', role: 5 },
      ],
    }
    assert.equal(
      personRoom(cfg, 'wxid_owner'),
      'private:' + encodeURIComponent('wxid_owner') + '#onebot/wx-bot',
    )
    assert.equal(personRoom(cfg, '10001'), 'private:10001#onebot/qq-bot')
    assert.equal(ownerRoom(cfg), 'private:10001#onebot/qq-bot')
    assert.deepEqual(ownerUserIds(cfg, 'onebot', 'wx-bot'), ['wxid_owner'])
  } finally {
    stop()
  }
})

test('单实例迁移：无 botId 主人补上唯一实例', () => {
  const { owners, changed } = migrateOwnerBotIds(
    [{ platform: 'onebot', userId: '10001', role: 5 }],
    [{ platform: 'onebot', id: 'only-bot' }],
  )
  assert.equal(changed, true)
  assert.deepEqual(owners, [{ platform: 'onebot', userId: '10001', role: 5, botId: 'only-bot' }])
  assert.equal(staleOwnersWithoutBotId(owners).length, 0)
})

test('多实例迁移：不猜 botId，留下陈旧行', () => {
  const { owners, changed } = migrateOwnerBotIds(
    [
      { platform: 'onebot', userId: '10001', role: 5 },
      { platform: 'onebot', botId: 'qq-bot', userId: '10002', role: 4 },
    ],
    [
      { platform: 'onebot', id: 'qq-bot' },
      { platform: 'onebot', id: 'wx-bot' },
    ],
  )
  assert.equal(changed, false)
  assert.deepEqual(staleOwnersWithoutBotId(owners).map((row) => row.userId), ['10001'])
})

test('noticeTarget 必须能解析 botId，禁止拼出 undefined', () => {
  const stop = setOwnerBots(() => [{ platform: 'onebot', id: 'only-bot', status: 'online' }])
  try {
    const cfg = {
      owners: [{ platform: 'onebot', botId: 'only-bot', userId: '10001', role: 5 }],
      noticeTarget: { platform: 'onebot', id: '491735319' },
    }
    assert.equal(noticeRoom(cfg), 'private:491735319#onebot/only-bot')
    assert.doesNotMatch(noticeRoom(cfg), /undefined/)
  } finally {
    stop()
  }

  const empty = noticeRoom({
    owners: [{ platform: 'onebot', userId: '10001', role: 5 }],
    noticeTarget: { platform: 'onebot', id: '491735319' },
  })
  assert.equal(empty, '')
})

test('personRoom 不走 primaryOwner 猜号：非主人 id 也不发', () => {
  const stop = setOwnerBots(() => [{ platform: 'onebot', id: 'qq-bot', status: 'online' }])
  try {
    const cfg = {
      owners: [{ platform: 'onebot', botId: 'qq-bot', userId: '10001', role: 5 }],
    }
    assert.equal(personRoom(cfg, '99999'), '')
  } finally {
    stop()
  }
})
