import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  botSessionLabel,
  dirtyOwnerSessionTitle,
  dirtyPrivateSessionTitle,
  ownerAccountForTitle,
  ownerSessionTitle,
  peerFromSessionTitle,
  preferSessionPeerLabel,
  privateSessionTitleScore,
  sessionPeerLabel,
} from '../../packages/modules/chat/session/title.ts'
import {
  contactAccountLabel,
  contactDisplayName,
} from '../../packages/adapters/onebot/src/contact-label.ts'

test('sessionPeerLabel：保留可搜微信号，剥掉搜不到的 wxid_', () => {
  assert.equal(
    sessionPeerLabel({ nickname: '温 · wxid_q224iliwq4nb22', userId: '1186774797' }),
    '温',
  )
  assert.equal(
    sessionPeerLabel({ nickname: '温 · wen_real88', userId: '1186774797' }),
    '温 · wen_real88',
  )
  assert.equal(sessionPeerLabel({ nickname: '温', userId: '1186774797' }), '温')
  assert.equal(sessionPeerLabel({ nickname: '3336893712', userId: '3336893712' }), '3336893712')
})

test('privateSessionTitleScore：可搜微信号 > 主名 > wxid_ > 纯数字 ID', () => {
  assert.equal(privateSessionTitleScore('onebot 私聊 · 3336893712', '3336893712'), 0)
  assert.equal(
    privateSessionTitleScore('onebot 私聊 · 温 · wxid_q224iliwq4nb22', '1186774797'),
    1,
  )
  assert.equal(privateSessionTitleScore('onebot 私聊 · 温', '1186774797'), 2)
  assert.equal(privateSessionTitleScore('onebot 私聊 · 温 · wen_real88', '1186774797'), 3)
  assert.ok(
    privateSessionTitleScore('onebot 私聊 · 温 · wen_real88', '1') >
      privateSessionTitleScore('onebot 私聊 · 温 · wxid_x', '1'),
  )
})

test('dirtyPrivateSessionTitle：纯 ID 与 wxid_ 为脏', () => {
  assert.equal(dirtyPrivateSessionTitle('onebot 私聊 · 3336893712', '3336893712'), true)
  assert.equal(
    dirtyPrivateSessionTitle('onebot 私聊 · 温 · wxid_q224iliwq4nb22（调试）', '1186774797'),
    true,
  )
  assert.equal(dirtyPrivateSessionTitle('onebot 私聊 · 温', '1186774797'), false)
  assert.equal(dirtyPrivateSessionTitle('onebot 私聊 · 温 · wen_real88', '1186774797'), false)
})

test('preferSessionPeerLabel：旧脏标题可就地剥 wxid_，通讯录可补可搜号', () => {
  assert.equal(peerFromSessionTitle('onebot 私聊 · 温 · wxid_q224iliwq4nb22（调试）'), '温 · wxid_q224iliwq4nb22')
  assert.equal(
    preferSessionPeerLabel('onebot 私聊 · 温 · wxid_q224iliwq4nb22', '1186774797'),
    '温',
  )
  assert.equal(
    preferSessionPeerLabel('onebot 私聊 · 3336893712', '3336893712', '阿花 · hua88'),
    '阿花 · hua88',
  )
  assert.equal(
    preferSessionPeerLabel('onebot 私聊 · 温', '1', '温 · wen_real88'),
    '温 · wen_real88',
  )
})

test('ownerSessionTitle：带上机器人与主人账号，多机器人可区分', () => {
  assert.equal(
    ownerSessionTitle({
      platform: 'onebot',
      botLabel: '观山海',
      ownerAccount: 'wen_real88',
    }),
    'onebot · 观山海 · 主人私聊（wen_real88）',
  )
  assert.equal(
    ownerSessionTitle({
      platform: 'onebot',
      personaPrefix: '小星 · ',
      botLabel: 'Joker',
      ownerAccount: '10000001',
    }),
    'onebot · 小星 · Joker · 主人私聊（10000001）',
  )
  assert.equal(dirtyOwnerSessionTitle('onebot · 主人私聊'), true)
  assert.equal(dirtyOwnerSessionTitle('onebot · 观山海 · 主人私聊（wen_real88）'), false)
  assert.equal(ownerAccountForTitle({ nickname: '温 · wen_real88', userId: '1' }, '1'), 'wen_real88')
  assert.equal(ownerAccountForTitle({ userId: '787192042' }, '787192042'), '787192042')
  assert.equal(
    botSessionLabel({
      id: 'adapter-onebot',
      selfId: 'wxid_abc',
      user: { nick: '观山海', account: 'gsh_bot' },
    }),
    '观山海',
  )
  assert.equal(
    botSessionLabel({ id: 'adapter-onebot', selfId: '20000002', user: {} }),
    '20000002',
  )
})

test('contactAccountLabel：绝不把 wxid_* 当成可搜微信号', () => {
  assert.equal(contactAccountLabel({ alias: 'wen_real88', wxid: 'wxid_q224iliwq4nb22' }), 'wen_real88')
  assert.equal(contactAccountLabel({ account: 'wen_real88', wxid: 'wxid_x' }), 'wen_real88')
  assert.equal(contactAccountLabel({ wxid: 'wxid_q224iliwq4nb22' }), '')
  assert.equal(
    contactDisplayName({ remark: '温', wxid: 'wxid_q224iliwq4nb22' }, '1186774797'),
    '温',
  )
  assert.equal(
    contactDisplayName({ remark: '温', alias: 'wen_real88', wxid: 'wxid_x' }, '1'),
    '温 · wen_real88',
  )
})
