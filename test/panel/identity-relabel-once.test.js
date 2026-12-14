import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerIdentityRoutes } from '../../packages/app/panel/system/identity.ts'

function setup({ userRows = [], channelRows = [], bot }) {
  const routes = new Map()
  const relabels = []
  let friendCalls = 0
  let guildCalls = 0
  const wrappedBot = bot
    ? {
        ...bot,
        getFriendList: async () => {
          friendCalls++
          return bot.getFriendList()
        },
        getGuildList: async () => {
          guildCalls++
          return bot.getGuildList()
        },
      }
    : undefined

  registerIdentityRoutes(
    {
      route(path, fn) {
        routes.set(path, fn)
      },
      query(req) {
        return req.query || {}
      },
      readBody: async (req) => req.body || {},
    },
    {
      list(table) {
        return { rows: table === 'channels' ? channelRows : userRows, more: false }
      },
      async relabel(key, name, nickname) {
        relabels.push({ key, name, nickname })
      },
      async edit() {},
      async remove() {},
    },
    {
      get: (id, platform) =>
        wrappedBot && wrappedBot.id === id && wrappedBot.platform === platform
          ? wrappedBot
          : undefined,
      list: () => (wrappedBot ? [wrappedBot] : []),
    },
  )

  return {
    get: (query) => routes.get('/panel/identities')({ method: 'GET', query }),
    relabels,
    counts: () => ({ friendCalls, guildCalls }),
  }
}

test('身份目录用户表：补齐裸 ID 名字且同一主体只写一次 relabel，未解析好友不写回', async () => {
  const h = setup({
    userRows: [
      { platform: 'onebot', botId: 'b1', kind: 'user', id: '1001', name: '1001', nickname: '' },
      { platform: 'onebot', botId: 'b1', kind: 'user', id: '1002', name: '1002', nickname: '' },
    ],
    bot: {
      id: 'b1',
      platform: 'onebot',
      selfId: '9999',
      status: 'online',
      getSelf: async () => ({ id: '9999', name: '机器人', raw: { nickname: '机器人', wxid: 'wxid_bot' } }),
      getFriendList: async () => [
        {
          id: '1001',
          name: '老张',
          nick: '张先生',
          raw: { remark: '老张', nickname: '张先生', wxid: 'wxid_z', alias: 'zhang88' },
        },
        // 未解析：只有 wxid，没有 remark/nickname
        { id: '1002', name: '1002', nick: '', raw: { wxid: 'wxid_bare' } },
      ],
      getGuildList: async () => [],
    },
  })

  const first = await h.get({ table: 'users' })
  assert.equal(first.ok, true)
  assert.equal(first.rows[0].name, '老张')
  assert.equal(first.rows[0].nickname, '张先生')
  assert.equal(first.rows[0].account, 'zhang88')
  assert.equal(first.rows[1].name, '1002')
  assert.equal(first.rows[1].account, 'wxid_bare')

  // 模拟 3.5s 轮询第二次请求：命中缓存且不再重复 relabel
  const second = await h.get({ table: 'users' })
  assert.equal(second.rows[0].name, '老张')
  assert.equal(h.relabels.length, 1, '同一主体只 relabel 一次，未解析主体不写')
  assert.equal(h.relabels[0].name, '老张')
  assert.equal(h.counts().friendCalls, 1, '60s 缓存避免轮询反复拉好友表')
})

test('身份目录频道表：从群列表补齐裸 ID 群名、跳过 @chatroom 并缓存', async () => {
  const h = setup({
    channelRows: [
      { platform: 'onebot', botId: 'b1', kind: 'group', id: '2001', name: '2001' },
      { platform: 'onebot', botId: 'b1', kind: 'group', id: '2002', name: '2002' },
    ],
    bot: {
      id: 'b1',
      platform: 'onebot',
      selfId: '9999',
      status: 'online',
      getSelf: async () => ({ id: '9999', name: '机器人' }),
      getFriendList: async () => [],
      getGuildList: async () => [
        { id: '2001', name: '家庭群' },
        { id: '2002', name: '2002@chatroom' },
      ],
    },
  })

  const first = await h.get({ table: 'channels' })
  assert.equal(first.ok, true)
  assert.equal(first.rows[0].name, '家庭群')
  assert.equal(first.rows[1].name, '2002')

  await h.get({ table: 'channels' })
  assert.equal(h.relabels.length, 1)
  assert.equal(h.relabels[0].name, '家庭群')
  assert.equal(h.counts().guildCalls, 1, '群列表也要 60s 缓存')
})
