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
  const { OneBotBot } = await import('../../packages/adapters/onebot/src/index.ts')
  const bot = new OneBotBot({ id: 'x', selfId: '1', isConnected: () => false })
  assert.equal(bot.platform, 'onebot')
})

test('迁移：入站白名单/黑名单/整机放行也迁到 onebot，官方 QQ 适配器不动', () => {
  const c = normalize({
    inboundAccess: {
      privateUsers: [
        { platform: 'qq', botId: 'adapter-onebot', id: '10001' },
        { platform: 'qq', botId: 'adapter-qq-official', id: '10002' },
      ],
      groups: [{ platform: 'qq', botId: 'adapter-onebot', id: '777' }],
      blockedUsers: [{ platform: 'qq', botId: 'adapter-onebot', id: '10003' }],
      blockedGroups: [{ platform: 'qq', botId: 'adapter-onebot', id: '888' }],
      allBots: [{ platform: 'qq', botId: 'adapter-onebot' }],
      platformLimits: [{ platform: 'qq', limitPrivate: false, limitGroups: true }],
      blacklistEnabled: true,
      limitPrivate: false,
      limitGroups: false,
    },
  })
  const access = c.inboundAccess
  assert.equal(
    access.privateUsers.find((row) => row.id === '10001').platform,
    'onebot',
    '白名单要跟着平台改名，否则老用户升级后被挡',
  )
  assert.equal(access.privateUsers.find((row) => row.id === '10002').platform, 'qq')
  assert.equal(access.groups[0].platform, 'onebot')
  assert.equal(access.blockedUsers[0].platform, 'onebot')
  assert.equal(access.blockedGroups[0].platform, 'onebot')
  assert.equal(access.allBots[0].platform, 'onebot')
  assert.ok(
    access.platformLimits.some((row) => row.platform === 'onebot' && row.limitPrivate === false),
    '平台级开关要复制一份给 onebot，官方 QQ 的那份保留',
  )
  assert.ok(access.platformLimits.some((row) => row.platform === 'qq'))
})

test('迁移：老房间键换成 onebot，其它平台与普通字符串不动', async () => {
  const { canonicalBotScope, canonicalRoomRef, canonicalRoomRefs } = await import(
    '../../src/core/store/migrations/onebot-scope.ts'
  )
  assert.equal(canonicalBotScope('qq/adapter-onebot'), 'onebot/adapter-onebot')
  assert.equal(canonicalBotScope('qq/adapter-qq-official'), 'qq/adapter-qq-official')
  assert.equal(
    canonicalRoomRef('private:123#qq/adapter-onebot'),
    'private:123#onebot/adapter-onebot',
  )
  assert.equal(
    canonicalRoomRef('group:777#qq/adapter-qq-official'),
    'group:777#qq/adapter-qq-official',
  )
  assert.equal(canonicalRoomRef('就是一段普通文本'), '就是一段普通文本')
  const state = {
    items: [{ chatId: 'private:123#qq/adapter-onebot', text: '喜欢茶' }],
    chats: { 'group:777#qq/adapter-onebot': { vibe: '热闹' } },
    _note: 1,
  }
  const next = canonicalRoomRefs(state)
  assert.equal(next.items[0].chatId, 'private:123#onebot/adapter-onebot')
  assert.ok(next.chats['group:777#onebot/adapter-onebot'], '把房间键当 key 的结构也要改')
  assert.equal(next._note, 1, '非房间键的键/值保持不变')
})

test('迁移：多实例与旧模块名的 OneBot 实例同样迁到 onebot', async () => {
  const c = normalize({
    owners: [
      { platform: 'qq', botId: 'adapter-onebot@bot-second', userId: '10001', role: 5 },
      { platform: 'qq', botId: 'adapter-qq-onebot-v11@old', userId: '10002', role: 5 },
      { platform: 'qq', botId: 'adapter-qq-official@x', userId: '10003', role: 5 },
      { platform: 'qq', botId: 'adapter-onebotx', userId: '10004', role: 5 },
    ],
    inboundAccess: {
      privateUsers: [{ platform: 'qq', botId: 'adapter-onebot@bot-second', id: '10001' }],
    },
  })
  const owner = (id) => c.owners.find((o) => o.userId === id).platform
  assert.equal(owner('10001'), 'onebot')
  assert.equal(owner('10002'), 'onebot')
  assert.equal(owner('10003'), 'qq', '官方 QQ 的实例不动')
  assert.equal(owner('10004'), 'qq', '只是前缀相似的 botId 不算')
  assert.equal(c.inboundAccess.privateUsers[0].platform, 'onebot')

  const { canonicalBotScope, legacyBotScope, canonicalRoomRef } = await import(
    '../../src/core/store/migrations/onebot-scope.ts'
  )
  assert.equal(canonicalBotScope('qq/adapter-onebot@bot-second'), 'onebot/adapter-onebot@bot-second')
  assert.equal(legacyBotScope('onebot/adapter-onebot@bot-second'), 'qq/adapter-onebot@bot-second')
  assert.equal(legacyBotScope('onebot/adapter-qq-official'), '')
  assert.equal(
    canonicalRoomRef('group:777#qq/adapter-onebot@bot-second'),
    'group:777#onebot/adapter-onebot@bot-second',
  )
})

test('迁移：botOverrides 的 JSON 数组键与旧斜杠键都迁到 onebot', async () => {
  const { migrateLegacyAdapterPlatforms } = await import(
    '../../src/core/config/state/legacy-adapter-platform.ts'
  )
  const cfg = {
    botOverrides: {
      '["qq","adapter-onebot"]': { a: 1 },
      '["qq","adapter-onebot@bot-second"]': { b: 2 },
      '["qq","adapter-qq-official"]': { c: 3 },
      'qq/adapter-onebot@legacy': { d: 4 },
    },
  }
  migrateLegacyAdapterPlatforms(cfg)
  assert.deepEqual(Object.keys(cfg.botOverrides).sort(), [
    '["onebot","adapter-onebot"]',
    '["onebot","adapter-onebot@bot-second"]',
    '["qq","adapter-qq-official"]',
    'onebot/adapter-onebot@legacy',
  ].sort())
  assert.deepEqual(cfg.botOverrides['["onebot","adapter-onebot@bot-second"]'], { b: 2 })
})

test('adapter-onebot 包清单声明的平台与运行时一致', async () => {
  const { readFileSync } = await import('node:fs')
  const pkg = JSON.parse(
    readFileSync(new URL('../../packages/adapters/onebot/package.json', import.meta.url), 'utf8'),
  )
  assert.deepEqual(pkg.aurabot.platforms, ['onebot'])
})
