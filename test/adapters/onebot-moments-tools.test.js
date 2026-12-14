import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerMomentsTools } from '../../packages/adapters/onebot/src/moments-tools.ts'

/** 造一个最小 PluginContext，只实现 ctx.tool */
function fakeCtx() {
  let tools = []
  const ctx = {
    harness: null,
    root: { config: {} },
    logger: { debug() {}, warn() {} },
    tool(builder) {
      ctx._builder = builder
      return () => {}
    },
  }
  return ctx
}

function captureTools(ctx, target) {
  const list = ctx._builder({ target, chat: { kind: 'group', id: '1' }, sessionId: 's' })
  return list
}

const TIMELINE = {
  moments: [
    {
      moment_id: '15073362103565103717',
      wxid: 'wxid_a',
      nickname: '阿花',
      time: 1796884787,
      text: '今天爬山[呲牙]',
      medias: [{ mediaType: 2, url: 'http://shmmsns.qpic.cn/x', md5: 'm', width: 1920, height: 1080 }],
      like_count: 3,
      comment_count: 1,
      location: { poiName: '香山' },
      link: null,
    },
  ],
  status: 'ok',
  footer: '',
}

function makeTools(overrides = {}) {
  const calls = []
  const ctx = fakeCtx()
  registerMomentsTools(ctx, {
    botIds: () => ['adapter-onebot'],
    enabled: () => true,
    call: async (action, params) => {
      calls.push([action, params])
      if (overrides[action]) return overrides[action](params)
      return TIMELINE
    },
    log: { debug() {}, warn() {} },
  })
  return { ctx, calls }
}

test('朋友圈工具：只对本适配器的机器人暴露', () => {
  const { ctx } = makeTools()
  assert.equal(captureTools(ctx, { platform: 'onebot', botId: 'adapter-onebot' }).length, 3)
  // 别的机器人 → 不给工具
  assert.equal(captureTools(ctx, { platform: 'onebot', botId: 'other-bot' }).length, 0)
  assert.equal(captureTools(ctx, null).length, 0)
})

test('朋友圈工具：适配器未连接时不暴露', () => {
  const ctx = fakeCtx()
  registerMomentsTools(ctx, {
    botIds: () => ['adapter-onebot'],
    enabled: () => false,
    call: async () => TIMELINE,
    log: {},
  })
  assert.equal(captureTools(ctx, { platform: 'onebot', botId: 'adapter-onebot' }).length, 0)
})

test('朋友圈工具：按网关 nativeActions 收敛，未声明动作不暴露', () => {
  const ctx = fakeCtx()
  const actions = new Set(['get_moments', 'get_moment_media'])
  registerMomentsTools(ctx, {
    botIds: () => ['adapter-onebot'],
    enabled: () => true,
    supportsAction: (action) => actions.has(action),
    call: async () => TIMELINE,
    log: {},
  })
  const names = captureTools(ctx, { platform: 'onebot', botId: 'adapter-onebot' }).map((t) => t.name)
  assert.deepEqual(names, ['aura-tool-moments_timeline', 'aura-tool-moments_media'])
  const empty = fakeCtx()
  registerMomentsTools(empty, {
    botIds: () => ['adapter-onebot'],
    enabled: () => true,
    supportsAction: () => false,
    call: async () => TIMELINE,
    log: {},
  })
  assert.equal(captureTools(empty, { platform: 'onebot', botId: 'adapter-onebot' }).length, 0)
})

test('moments_timeline：把网关数据压成好读的形状', async () => {
  const { ctx, calls } = makeTools()
  const [timeline] = captureTools(ctx, { platform: 'onebot', botId: 'adapter-onebot' })
  const r = await timeline.execute({ count: 5 })
  assert.deepEqual(calls[0], ['get_moments', { count: 5 }])
  assert.equal(r.ok, true)
  assert.equal(r.条数, 1)
  const p = r.动态[0]
  assert.equal(p.作者, '阿花')
  assert.equal(p.正文, '今天爬山[呲牙]')
  assert.equal(p.图片数, 1)
  assert.equal(p.点赞, 3)
  assert.equal(p.位置, '香山')
  // 原始 XML 不该出现在工具结果里
  assert.equal(JSON.stringify(r).includes('<TimelineObject'), false)
})

test('moments_timeline：空时间线给出可读说明而不是空数组', async () => {
  const { ctx } = makeTools({ get_moments: async () => ({ moments: [], status: 'end' }) })
  const [timeline] = captureTools(ctx, { platform: 'onebot', botId: 'adapter-onebot' })
  const r = await timeline.execute({})
  assert.equal(r.ok, true)
  assert.equal(r.条数, 0)
  assert.match(r.说明, /时间线是空的/)
})

test('moments_user：数字 id 转数字，wxid 原样传', async () => {
  const { ctx, calls } = makeTools()
  const tools = captureTools(ctx, { platform: 'onebot', botId: 'adapter-onebot' })
  const user = tools.find((t) => t.name.endsWith('moments_user'))

  await user.execute({ user_id: '651510657' })
  assert.equal(calls[0][0], 'get_user_moments')
  assert.equal(calls[0][1].user_id, 651510657)

  await user.execute({ user_id: 'wxid_abc123' })
  assert.equal(calls[1][1].user_id, 'wxid_abc123')

  const noId = await user.execute({})
  assert.equal(noId.ok, false)
  assert.match(noId.message, /需要 user_id/)
})

test('moments_user：受限时说明是可见范围问题', async () => {
  const { ctx } = makeTools({
    get_user_moments: async () => ({ moments: [], status: 'limited', footer: '朋友仅展示最近三天' }),
  })
  const tools = captureTools(ctx, { platform: 'onebot', botId: 'adapter-onebot' })
  const user = tools.find((t) => t.name.endsWith('moments_user'))
  const r = await user.execute({ user_id: 'wxid_a' })
  assert.match(r.说明, /可见范围/)
  assert.match(r.footer, /三天/)
})

test('moments_media：把图片解出来交给模型看', async () => {
  const img = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  const { ctx, calls } = makeTools({
    get_moment_media: async () => ({
      file: 'base64://' + img.toString('base64'),
      size: img.length,
      content_type: 'image/png',
    }),
  })
  const tools = captureTools(ctx, { platform: 'onebot', botId: 'adapter-onebot' })
  const media = tools.find((t) => t.name.endsWith('moments_media'))
  const r = await media.execute({ moment_id: '15073362103565103717', index: 1 })
  assert.equal(calls[0][0], 'get_moment_media')
  assert.equal(calls[0][1].index, 1)
  assert.equal(r.ok, true)
  assert.equal(r.bytes, img.length)
  assert.equal(r.content_type, 'image/png')
  // // ctx.harness 为 null 时不该崩，只是没有图
  assert.match(r.说明, /预览/)

  const noId = await media.execute({})
  assert.equal(noId.ok, false)
  assert.match(noId.message, /需要 moment_id/)
})
