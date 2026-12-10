import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalize } from '../../src/core/config/state/normalize.ts'

test('迁移：绑到 adapter-onebot 的 platform qq 改为 onebot，其它适配器的 qq 不动', () => {
  const raw = {
    owners: [
      { platform: 'qq', botId: 'adapter-onebot', userId: '10001', role: 5 },
      { platform: 'qq', botId: 'adapter-qq-official', userId: '10002', role: 4 },
    ],
    persona: {
      current: 'dafeiyu',
      bindings: [
        { platform: 'qq', botId: 'adapter-onebot', type: 'group', id: '777', persona: 'dafeiyu' },
      ],
    },
  }
  const c = normalize(raw)
  const onebotOwner = c.owners.find((o) => o.userId === '10001')
  const officialOwner = c.owners.find((o) => o.userId === '10002')
  assert.equal(onebotOwner.platform, 'onebot', 'adapter-onebot 的绑定应迁到 onebot')
  assert.equal(officialOwner.platform, 'qq', '官方 QQ 适配器的平台不应被改动')
  assert.equal(c.persona.bindings[0].platform, 'onebot')
})

test('适配器自身的 platform 已改为 onebot', async () => {
  const { OneBotBot } = await import('../../packages/adapters/qq/onebot-v11/src/index.ts')
  const bot = new OneBotBot({ id: 'x', selfId: '1', isConnected: () => false })
  assert.equal(bot.platform, 'onebot')
})
