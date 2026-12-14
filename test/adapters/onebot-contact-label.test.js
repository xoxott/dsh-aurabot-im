import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  contactDisplayName,
  contactPrimaryName,
  contactResolved,
} from '../../packages/adapters/onebot/src/contact-label.ts'
import { inboundOf } from '../../packages/adapters/onebot/src/inbound.ts'
import { mapMessage } from '../../packages/adapters/onebot/src/bot.ts'

test('联系人展示：备注 + 自定义微信号；不挂自动 wxid_', () => {
  assert.equal(
    contactDisplayName({ remark: '老王', alias: 'wang88', nickname: '昵称', wxid: 'wxid_abc' }),
    '老王 · wang88',
  )
  assert.equal(
    contactDisplayName({ remark: '温', wxid: 'wxid_q224iliwq4nb22' }, '1186774797'),
    '温',
  )
})

test('联系人主名：不附带微信号，供面板/目录使用', () => {
  assert.equal(
    contactPrimaryName({ remark: '老王', alias: 'wang88', nickname: '昵称' }, '1186774797'),
    '老王',
  )
  assert.equal(contactPrimaryName({ wxid: 'wxid_only' }, '3194635005'), '3194635005')
  assert.equal(contactResolved({ remark: '老王' }), true)
  assert.equal(contactResolved({ wxid: 'wxid_only' }), false)
  assert.equal(contactResolved({ nickname: '' }), false)
})

test('联系人展示：有昵称时不拼 wxid_；仅有 wxid 时才露出以免只剩数字哈希', () => {
  assert.equal(contactDisplayName({ nickname: '小陈', wxid: 'wxid_chen' }, '1186774797'), '小陈')
  assert.equal(contactDisplayName({ wxid: 'wxid_only' }, '3194635005'), 'wxid_only')
})

test('入站私聊：有昵称时 userName 是主名，不再拖 wxid_', () => {
  const msg = inboundOf({
    message_type: 'private',
    user_id: 1186774797,
    message: 'hi',
    sender: { user_id: 1186774797, nickname: '阿花', wxid: 'wxid_ahua' },
  })
  assert.equal(msg.userName, '阿花')
})

test('历史消息 mapMessage：同样走 contactDisplayName', () => {
  const msg = mapMessage(
    {
      message_id: 1,
      user_id: 1186774797,
      message: 'hi',
      sender: { user_id: 1186774797, nickname: '阿花', remark: '温', wxid: 'wxid_ahua' },
    },
    '1186774797',
  )
  assert.equal(msg.userName, '温')
})

test('入站群消息：有 group_name 时写入 channelName', () => {
  const msg = inboundOf({
    message_type: 'group',
    user_id: 1,
    group_id: 999,
    group_name: '测试群',
    message: 'hi',
    sender: { nickname: '甲' },
  })
  assert.equal(msg.channelName, '测试群')
  assert.equal(msg.guildName, '测试群')
})
