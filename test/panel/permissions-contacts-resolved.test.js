import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerPermissionRoutes } from '../../packages/app/panel/system/permissions.ts'

// 服务号/助手号不应出现在面板好友候选里

function createHarness(bot) {
  const routes = new Map()
  const http = {
    route(path, fn) {
      routes.set(path, fn)
    },
    query(req) {
      return req.query || {}
    },
    readBody: async (req) => req.body || {},
  }
  const directory = {
    list: () => ({ rows: [], more: false }),
    relabel: async () => {},
    edit: async () => {},
    remove: async () => {},
  }
  registerPermissionRoutes({
    http,
    logger: { recent: () => [] },
    pipeline: { list: () => [] },
    getConfig: () => ({}),
    setConfig: () => {},
    bots: {
      get: (id, platform) => (bot && bot.id === id && bot.platform === platform ? bot : undefined),
      list: () => (bot ? [bot] : []),
    },
    directory,
  })
  return (path, query = {}) => routes.get(path)({ method: 'GET', query })
}

test('/permissions/contacts：未解析好友标记 resolved=false，已解析好友带出 remark/nick/wxid/alias', async () => {
  const call = createHarness({
    id: 'bot1',
    platform: 'onebot',
    selfId: '999',
    status: 'online',
    getFriendList: async () => [
      { id: '111222', name: '111222', nick: '', raw: { user_id: 111222, wxid: 'wxid_raw' } },
      {
        id: '333444',
        name: '老王',
        nick: '王哥',
        raw: { user_id: 333444, remark: '老王', nickname: '王哥', wxid: 'wxid_w', alias: 'wang88' },
      },
      { id: '555666', name: 'Alice', nick: '', raw: {} },
    ],
    getGuildList: async () => [
      { id: '777', name: '12345@chatroom', raw: {} },
      { id: '888', name: '研发群', raw: {} },
    ],
  })

  const res = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'friends',
  })
  assert.equal(res.ok, true)
  assert.equal(res.kind, 'friends')
  assert.equal(res.friends.length, 3)
  assert.equal(res.groups.length, 0, 'kind=friends 不应下发群')
  const byId = Object.fromEntries(res.friends.map((f) => [f.id, f]))

  assert.equal(byId['111222'].resolved, false)
  assert.equal(byId['111222'].name, 'wxid_raw')
  assert.equal(byId['111222'].wxid, 'wxid_raw')

  assert.equal(byId['333444'].resolved, true)
  assert.equal(byId['333444'].name, '老王')
  assert.equal(byId['333444'].remark, '老王')
  assert.equal(byId['333444'].nick, '王哥')
  assert.equal(byId['333444'].alias, 'wang88')

  assert.equal(byId['555666'].resolved, true)
  assert.equal(byId['555666'].name, 'Alice')
  assert.equal(res.friends[0].resolved, true, '已解析好友应排在未解析前面')

  const groups = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'groups',
  })
  assert.equal(groups.ok, true)
  assert.equal(groups.friends.length, 0)
  assert.equal(groups.groups[0].resolved, false)
  assert.equal(groups.groups[1].resolved, true)
  assert.equal(groups.groups[1].name, '研发群')
})

test('/permissions/friends：与 contacts 共享归一化逻辑，返回 resolved/wxid/alias', async () => {
  const call = createHarness({
    id: 'bot1',
    platform: 'onebot',
    selfId: '999',
    status: 'online',
    getFriendList: async () => [
      { id: '111222', name: '111222', nick: '', raw: { wxid: 'wxid_u' } },
      {
        id: '333444',
        name: '小陈',
        nick: '小陈',
        raw: { nickname: '小陈', wxid: 'wxid_c', alias: 'chen_id' },
      },
    ],
    getGuildList: async () => [],
  })

  const res = await call('/permissions/friends', { platform: 'onebot', botId: 'bot1' })
  assert.equal(res.ok, true)
  const byId = Object.fromEntries(res.friends.map((f) => [f.id, f]))
  assert.equal(byId['111222'].resolved, false)
  assert.equal(byId['333444'].resolved, true)
  assert.equal(byId['333444'].alias, 'chen_id')
  assert.equal(byId['333444'].wxid, 'wxid_c')
  assert.equal(res.friends[0].id, '333444', '已解析应排前')
})

test('/permissions/contacts：过滤助手号/公众号/银行客服，不当事好友候选', async () => {
  const call = createHarness({
    id: 'bot1',
    platform: 'onebot',
    selfId: '999',
    status: 'online',
    getFriendList: async () => [
      { id: '1', name: '真人', nick: '真人', raw: { nickname: '真人', wxid: 'wxid_real' } },
      { id: '2', name: '2', nick: '', raw: { wxid: 'mphelper' } },
      { id: '3', name: '3', nick: '', raw: { wxid: 'weixinguanhaozhushou' } },
      { id: '4', name: '4', nick: '', raw: { wxid: 'cmb4008205555' } },
      { id: '5', name: '乾坤', nick: '乾坤', raw: { nickname: '乾坤', wxid: 'gh_c7e6050a63bd' } },
      { id: '6', name: '6', nick: '', raw: { wxid: 'nana986262' } },
      { id: '7', name: '7', nick: '', raw: { wxid: 'pingan95511' } },
      { id: '8', name: '8', nick: '', raw: { wxid: '95588' } },
      { id: '9', name: '9', nick: '', raw: { wxid: 'desk@openim' } },
    ],
    getGuildList: async () => [],
  })
  const res = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'friends',
  })
  assert.equal(res.ok, true)
  assert.deepEqual(
    res.friends.map((f) => f.wxid || f.id),
    ['wxid_real', 'nana986262'],
  )
})

test('/permissions/contacts：缺昵称时不点查 getUser，交给适配器通讯录缓存', async () => {
  let looked = 0
  const call = createHarness({
    id: 'bot1',
    platform: 'onebot',
    selfId: '999',
    status: 'online',
    getFriendList: async () => [
      { id: '10', name: '10', nick: '', raw: { wxid: 'nana986262' } },
      { id: '20', name: '阿花', nick: '阿花', raw: { nickname: '阿花', wxid: 'wxid_hua' } },
    ],
    getUser: async () => {
      looked += 1
      return { id: '10', name: '娜娜', nick: '娜娜', raw: { nickname: '娜娜' } }
    },
    getGuildList: async () => [],
  })
  const res = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'friends',
  })
  assert.equal(res.ok, true)
  assert.equal(res.friends[0].id, '20', '已有昵称的应排在前面')
  assert.equal(res.friends.find((f) => f.id === '10')?.resolved, false)
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(looked, 0, '面板不应再 getUser 补名')
})

test('/permissions/contacts：默认分页，limit/offset 从缓存切片', async () => {
  let friendCalls = 0
  let guildCalls = 0
  const call = createHarness({
    id: 'bot1',
    platform: 'onebot',
    selfId: '999',
    status: 'online',
    getFriendList: async () => {
      friendCalls += 1
      return [
        { id: '1', name: '阿一', nick: '阿一', raw: { nickname: '阿一' } },
        { id: '2', name: '阿二', nick: '阿二', raw: { nickname: '阿二' } },
        { id: '3', name: '阿三', nick: '阿三', raw: { nickname: '阿三' } },
        { id: '4', name: '阿四', nick: '阿四', raw: { nickname: '阿四' } },
      ]
    },
    getGuildList: async () => {
      guildCalls += 1
      return [{ id: 'g1', name: '群', raw: { group_id: 'g1', group_name: '群' } }]
    },
  })
  const page1 = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'friends',
    offset: 0,
    limit: 2,
  })
  assert.equal(page1.ok, true)
  assert.equal(page1.friends.length, 2)
  assert.equal(page1.friendsTotal, 4)
  assert.equal(page1.moreFriends, true)
  assert.equal(page1.groups.length, 0)
  assert.equal(guildCalls, 0, '拉好友时不应打群列表')

  const page2 = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'friends',
    offset: 2,
    limit: 2,
  })
  assert.equal(page2.friends.length, 2)
  assert.equal(page2.moreFriends, false)
  assert.equal(friendCalls, 1, '分页应只打一次适配器')

  const bare = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'friends',
  })
  assert.equal(bare.friends.length, 4, '默认 limit=40，少于一页则全返回')
  assert.ok(bare.friends.length <= 40)

  const search = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'friends',
    q: '阿三',
    limit: 10,
  })
  assert.equal(search.friends.length, 1)
  assert.equal(search.friends[0].id, '3')
  assert.equal(friendCalls, 1)
})

test('/permissions/contacts：kind=groups 只拉群，不打好友表', async () => {
  let friendCalls = 0
  let guildCalls = 0
  const call = createHarness({
    id: 'bot1',
    platform: 'onebot',
    selfId: '999',
    status: 'online',
    getFriendList: async () => {
      friendCalls += 1
      return [{ id: '1', name: 'A', nick: 'A', raw: { nickname: 'A' } }]
    },
    getGuildList: async () => {
      guildCalls += 1
      return [{ id: 'g1', name: '群', raw: { group_id: 'g1', group_name: '群' } }]
    },
  })
  const res = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'groups',
  })
  assert.equal(res.ok, true)
  assert.equal(res.groups.length, 1)
  assert.equal(res.friends.length, 0)
  assert.equal(friendCalls, 0)
  assert.equal(guildCalls, 1)
})

test('/permissions/friends 与 /contacts 共用好友表缓存，不重复 getFriendList', async () => {
  let friendCalls = 0
  const call = createHarness({
    id: 'bot1',
    platform: 'onebot',
    selfId: '999',
    status: 'online',
    getFriendList: async () => {
      friendCalls += 1
      return [{ id: '1', name: 'A', nick: 'A', raw: { nickname: 'A' } }]
    },
    getGuildList: async () => [],
  })
  const friends = await call('/permissions/friends', { platform: 'onebot', botId: 'bot1' })
  const contacts = await call('/permissions/contacts', {
    platform: 'onebot',
    botId: 'bot1',
    kind: 'friends',
  })
  assert.equal(friends.ok, true)
  assert.equal(contacts.ok, true)
  assert.equal(friendCalls, 1, '私聊页与通讯录应共享一次好友拉取')
  assert.equal(contacts.friends[0].name, 'A')
})
