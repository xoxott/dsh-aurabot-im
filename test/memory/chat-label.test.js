import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatLabelForLog } from '../../packages/modules/memory/engine/chat-label.ts'
import {
  chatLabelForLog as coreLabel,
  rewriteRoomKeysInLog,
  searchableWechatId,
} from '../../src/core/bot/chat-label.ts'

const ownerCfg = () => ({
  ownerName: '主人',
  owners: [{ platform: 'onebot', userId: '787192042', botId: 'adapter-onebot' }],
})

test('主人私聊：显示主人名而不是整段 room key', () => {
  const label = chatLabelForLog('private:787192042#onebot/adapter-onebot', {
    getConfig: ownerCfg,
  })
  assert.equal(label, '主人私聊（787192042）')
})

test('主人私聊：有可搜微信号时括号用微信号', () => {
  const label = chatLabelForLog('private:787192042#onebot/adapter-onebot', {
    getConfig: ownerCfg,
    load: () => ({ profiles: { '787192042': { alias: 'wen_real88', name: '温' } } }),
  })
  assert.equal(label, '主人私聊（wen_real88）')
})

test('朋友私聊：名字 + 可搜微信号，不用数字哈希', () => {
  const label = chatLabelForLog('private:3336893712#onebot/adapter-onebot', {
    getConfig: ownerCfg,
    load: () => ({
      profiles: { '3336893712': { alias: 'wjl2273308280', name: 'Joker' } },
    }),
  })
  assert.equal(label, 'Joker（wjl2273308280）私聊')
})

test('朋友私聊：没有微信号时退回数字 id', () => {
  const label = chatLabelForLog('private:3336893712#onebot/adapter-onebot', {
    getConfig: ownerCfg,
    load: () => ({ profiles: { '3336893712': { name: 'Joker' } } }),
  })
  assert.equal(label, 'Joker（3336893712）私聊')
})

test('朋友私聊：wxid_ 不当成微信号', () => {
  const label = chatLabelForLog('private:3336893712#onebot/adapter-onebot', {
    getConfig: ownerCfg,
    load: () => ({
      profiles: { '3336893712': { alias: 'wxid_abc123', name: 'Joker' } },
    }),
  })
  assert.equal(label, 'Joker（3336893712）私聊')
})

test('朋友私聊：没有档案时至少写成「私聊 id」', () => {
  const label = chatLabelForLog('private:3336893712#onebot/adapter-onebot', {
    getConfig: ownerCfg,
    load: () => ({}),
  })
  assert.equal(label, '私聊 3336893712')
})

test('朋友私聊：档案名是「昵称 · 微信号」时拆开，不当整段当名字', () => {
  const label = chatLabelForLog('private:3045570684#onebot/adapter-onebot', {
    getConfig: ownerCfg,
    load: () => ({
      profiles: { '3045570684': { name: '绵绵. · Azure_g1413' } },
    }),
  })
  assert.equal(label, '绵绵.（Azure_g1413）私聊')
})

test('朋友私聊：侧栏标题昵称串也能补上名字', () => {
  const label = chatLabelForLog('private:54252195#onebot/adapter-onebot', {
    getConfig: ownerCfg,
    nickname: '财神爷的小宝贝 · SXX868898',
    load: () => ({}),
  })
  assert.equal(label, '财神爷的小宝贝（SXX868898）私聊')
})

test('朋友私聊：没有名字时微信号优先于微信 id，再才是数字 id', () => {
  assert.equal(
    coreLabel('private:3336893712#onebot/adapter-onebot', { alias: 'SXX868898' }),
    '私聊 SXX868898',
  )
  assert.equal(
    coreLabel('private:3336893712#onebot/adapter-onebot', {
      alias: 'wxid_abc',
      wxid: 'wxid_abc',
    }),
    '私聊 wxid_abc',
  )
  assert.equal(
    chatLabelForLog('private:3336893712#onebot/adapter-onebot', {
      getConfig: ownerCfg,
      load: () => ({
        profiles: { '3336893712': { wxid: 'wxid_only_here' } },
      }),
    }),
    '私聊 wxid_only_here',
  )
})

test('朋友私聊：昵称串已带「名 · 微信号」时也能拆开', () => {
  const label = coreLabel('private:3336893712#onebot/adapter-onebot', {
    nickname: 'Joker · wjl2273308280',
  })
  assert.equal(label, 'Joker（wjl2273308280）私聊')
})

test('群聊：带上群名', () => {
  const label = chatLabelForLog('group:99#onebot/adapter-onebot', {
    hub: { groupNames: new Map([['99', '摸鱼群']]) },
  })
  assert.equal(label, '群 摸鱼群（99）')
})

test('searchableWechatId：丢掉 wxid_、纯数字和昵称', () => {
  assert.equal(searchableWechatId('wxid_abc'), '')
  assert.equal(searchableWechatId('wjl2273308280'), 'wjl2273308280')
  assert.equal(searchableWechatId('3336893712'), '')
  assert.equal(searchableWechatId('观山海未眠'), '')
})

test('日志正文里的 room key 会被换成可读标签', () => {
  const key = 'private:3336893712#onebot/adapter-onebot'
  const out = rewriteRoomKeysInLog(`${key}：合并了 2 条消息一起交给她`, () =>
    coreLabel(key, { name: 'Joker', alias: 'wjl2273308280' }),
  )
  assert.equal(out, 'Joker（wjl2273308280）私聊：合并了 2 条消息一起交给她')
})
