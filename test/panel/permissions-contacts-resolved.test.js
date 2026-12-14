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
      // 适配器回退成数字 ID，raw 里没有 remark/nickname
      { id: '111222', name: '111222', nick: '', raw: { user_id: 111222, wxid: 'wxid_raw' } },
      // 有备注 + 昵称 + 微信号
      {
        id: '333444',
        name: '老王',
        nick: '王哥',
        raw: { user_id: 333444, remark: '老王', nickname: '王哥', wxid: 'wxid_w', alias: 'wang88' },
      },
      // 非 OneBot 适配器：raw 为空但 name 是真实姓名
      { id: '555666', name: 'Alice', nick: '', raw: {} },
    ],
    getGuildList: async () => [
      { id: '777', name: '12345@chatroom', raw: {} },
      { id: '888', name: '研发群', raw: {} },
    ],
  })

  const res = await call('/permissions/contacts', { platform: 'onebot', botId: 'bot1' })
  assert.equal(res.ok, true)
  assert.equal(res.friends.length, 3)
  const byId = Object.fromEntries(res.friends.map((f) => [f.id, f]))

  assert.equal(byId['111222'].resolved, false)
  // 没昵称时用 wxid/微信号当展示名，避免只剩裸数字 ID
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

  assert.equal(res.groups[0].resolved, false)
  assert.equal(res.groups[1].resolved, true)
  assert.equal(res.groups[1].name, '研发群')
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
  const res = await call('/permissions/contacts', { platform: 'onebot', botId: 'bot1' })
  assert.equal(res.ok, true)
  assert.deepEqual(
    res.friends.map((f) => f.wxid || f.id),
    ['wxid_real', 'nana986262'],
  )
})

test('/permissions/contacts：缺昵称时 getUser 点查补名，已解析排前面', async () => {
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
    getUser: async (id) => {
      looked += 1
      assert.equal(id, '10')
      return {
        id: '10',
        name: '娜娜',
        nick: '娜娜',
        raw: { nickname: '娜娜', remark: '', wxid: 'nana986262', alias: 'nana986262' },
      }
    },
    getGuildList: async () => [],
  })
  const res = await call('/permissions/contacts', { platform: 'onebot', botId: 'bot1' })
  assert.equal(res.ok, true)
  assert.equal(looked, 1)
  assert.equal(res.friends[0].id, '20', '已有昵称的应排在前面')
  assert.equal(res.friends[1].resolved, true)
  assert.equal(res.friends[1].name, '娜娜')
})

test('/permissions/contacts：自定义微信号优先点查，数字 id 空昵称时可退回用 wxid 再查', async () => {
  const looked = []
  let customStarted = false
  let wxidStartedAfterCustom = false
  const call = createHarness({
    id: 'bot1',
    platform: 'onebot',
    selfId: '999',
    status: 'online',
    getFriendList: async () => [
      { id: '1', name: '1', nick: '', raw: { wxid: 'wxid_pending' } },
      { id: '2', name: '2', nick: '', raw: { wxid: 'nana986262', alias: 'nana986262' } },
    ],
    getUser: async (id) => {
      looked.push(String(id))
      if (id === '2' || id === 'nana986262') customStarted = true
      if (id === '1' && customStarted) wxidStartedAfterCustom = true
      if (id === '2') {
        // 模拟数字 id 反查拿不到昵称
        return { id: '2', name: '2', nick: '', raw: { wxid: 'nana986262', alias: 'nana986262' } }
      }
      if (id === 'nana986262') {
        return {
          id: '2',
          name: '娜娜',
          nick: '娜娜',
          raw: { nickname: '娜娜', wxid: 'nana986262', alias: 'nana986262' },
        }
      }
      // 让 wxid_* 稍慢，方便观察自定义号是否先进入点查
      await new Promise((r) => setTimeout(r, 20))
      return { id: String(id), name: String(id), nick: '', raw: { wxid: 'wxid_pending' } }
    },
    getGuildList: async () => [],
  })
  const res = await call('/permissions/contacts', { platform: 'onebot', botId: 'bot1' })
  assert.equal(res.ok, true)
  assert.ok(looked.includes('nana986262'), '数字 id 无昵称时应再用 wxid 点查')
  assert.ok(wxidStartedAfterCustom || looked[0] === '2', '自定义微信号应优先进入点查')
  const custom = res.friends.find((f) => f.id === '2')
  assert.equal(custom?.resolved, true)
  assert.equal(custom?.name, '娜娜')
})

test('/permissions/contacts：短时间内重复请求应命中服务端缓存，不重复打适配器', async () => {
  let friendCalls = 0
  let guildCalls = 0
  const call = createHarness({
    id: 'bot1',
    platform: 'onebot',
    selfId: '999',
    status: 'online',
    getFriendList: async () => {
      friendCalls += 1
      return [{ id: '1', name: 'A', nick: 'A', raw: { user_id: 1, nickname: 'A' } }]
    },
    getGuildList: async () => {
      guildCalls += 1
      return [{ id: 'g1', name: '群', raw: { group_id: 'g1', group_name: '群' } }]
    },
  })
  const first = await call('/permissions/contacts', { platform: 'onebot', botId: 'bot1' })
  const second = await call('/permissions/contacts', { platform: 'onebot', botId: 'bot1' })
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.equal(friendCalls, 1)
  assert.equal(guildCalls, 1)
  assert.equal(second.friends[0].name, 'A')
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
  const contacts = await call('/permissions/contacts', { platform: 'onebot', botId: 'bot1' })
  assert.equal(friends.ok, true)
  assert.equal(contacts.ok, true)
  assert.equal(friendCalls, 1, '私聊页与通讯录应共享一次好友拉取')
  assert.equal(contacts.friends[0].name, 'A')
})
