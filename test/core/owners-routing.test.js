import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  noticeRoom,
  ownerRoom,
  personRoom,
  setOwnerBots,
  ownerUserIds,
} from '../../src/core/config/owners.ts'

test('多账号同平台：没写 botId 的主人不会随便挑第一个在线号', () => {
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
    assert.equal(personRoom(cfg, 'wxid_owner'), 'private:' + encodeURIComponent('wxid_owner') + '#onebot/wx-bot')
    assert.equal(personRoom(cfg, '10001'), 'private:10001#onebot/qq-bot')
    assert.equal(ownerRoom(cfg), 'private:10001#onebot/qq-bot')
    assert.deepEqual(ownerUserIds(cfg, 'onebot', 'wx-bot'), ['wxid_owner'])
  } finally {
    stop()
  }
})

test('noticeTarget 没填 botId：单账号可解析，多账号不拼 undefined', () => {
  const stop = setOwnerBots(() => [
    { platform: 'onebot', id: 'only-bot', status: 'online' },
  ])
  try {
    const cfg = {
      owners: [{ platform: 'onebot', botId: 'only-bot', userId: '10001', role: 5 }],
      noticeTarget: { platform: 'onebot', id: '491735319' },
    }
    assert.equal(noticeRoom(cfg), 'private:491735319#onebot/only-bot')
  } finally {
    stop()
  }

  const stop2 = setOwnerBots(() => [
    { platform: 'onebot', id: 'qq-bot', status: 'online' },
    { platform: 'onebot', id: 'wx-bot', status: 'online' },
  ])
  try {
    const cfg = {
      owners: [
        { platform: 'onebot', botId: 'qq-bot', userId: '10001', role: 5 },
        { platform: 'onebot', botId: 'wx-bot', userId: 'wxid_owner', role: 5 },
      ],
      noticeTarget: { platform: 'onebot', id: '491735319' },
    }
    // 能从主人列表推断出 qq-bot（第一个带 botId 的同平台主人）
    assert.equal(noticeRoom(cfg), 'private:491735319#onebot/qq-bot')
    assert.doesNotMatch(noticeRoom(cfg), /undefined/)
  } finally {
    stop2()
  }
})
