import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dirtyPrivateSessionTitle,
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
