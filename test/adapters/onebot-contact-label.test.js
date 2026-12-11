import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contactDisplayName } from '../../packages/adapters/onebot/src/contact-label.ts'
import { inboundOf } from '../../packages/adapters/onebot/src/inbound.ts'

test('联系人展示：备注 + 微信号', () => {
  assert.equal(
    contactDisplayName({ remark: '老王', alias: 'wang88', nickname: '昵称', wxid: 'wxid_abc' }),
    '老王 · wang88',
  )
})

test('联系人展示：没有微信号时用 wxid，避免只剩数字哈希', () => {
  assert.equal(
    contactDisplayName({ nickname: '小陈', wxid: 'wxid_chen' }, '1186774797'),
    '小陈 · wxid_chen',
  )
  assert.equal(contactDisplayName({ wxid: 'wxid_only' }, '3194635005'), 'wxid_only')
})

test('入站私聊：sender 带 wxid 时 userName 不再是数字 id', () => {
  const msg = inboundOf({
    message_type: 'private',
    user_id: 1186774797,
    message: 'hi',
    sender: { user_id: 1186774797, nickname: '阿花', wxid: 'wxid_ahua' },
  })
  assert.equal(msg.userName, '阿花 · wxid_ahua')
})
