import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatLabelForLog } from '../../packages/modules/memory/engine/chat-label.ts'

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

test('朋友私聊：优先档案称呼，并保留数字 id', () => {
  const label = chatLabelForLog('private:3336893712#onebot/adapter-onebot', {
    getConfig: ownerCfg,
    load: () => ({ profiles: { '3336893712': { alias: 'Joker', name: '旧名' } } }),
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

test('群聊：带上群名', () => {
  const label = chatLabelForLog('group:99#onebot/adapter-onebot', {
    hub: { groupNames: new Map([['99', '摸鱼群']]) },
  })
  assert.equal(label, '群 摸鱼群（99）')
})
