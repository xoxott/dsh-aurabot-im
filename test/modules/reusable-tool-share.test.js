import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createContributions } from '../../src/core/module/kernel/contributions.ts'
import { registerMomentsTools } from '../../packages/adapters/onebot/src/moments-tools.ts'

function makeMomentsRec(key, botId) {
  const tools = []
  const ctx = {
    harness: null,
    root: { config: {} },
    logger: {},
    tool(builder) {
      tools.push(
        Object.assign((where) => (typeof builder === 'function' ? builder(where) : builder), {}),
      )
      return () => {}
    },
  }
  registerMomentsTools(ctx, {
    botIds: () => [botId],
    enabled: () => true,
    supportsAction: () => true,
    call: async () => ({ moments: [] }),
    log: {},
  })
  return {
    key,
    moduleId: 'adapter-onebot',
    id: 'adapter-onebot',
    instance: key.includes('@') ? key.split('@')[1] : undefined,
    tools,
    def: { platforms: ['onebot'], name: 'adapter-onebot', kind: 'adapter', reusable: true },
    source: 'builtin',
  }
}

function session(botId) {
  return {
    target: { platform: 'onebot', botId, type: 'private', id: '1' },
    chat: { chatId: `private:1#onebot/${botId}`, kind: 'private', userId: '1' },
    sessionId: 's',
    level: 'full',
    images: [],
    actors: [],
  }
}

test('可复用 OneBot 多实例：朋友圈工具同名不互相拆掉', () => {
  const live = new Map()
  const conflicts = []
  const { validateTools, buildTools } = createContributions(
    live,
    () => ({}),
    (_rec, err) => conflicts.push(err.message),
    () => {},
  )

  const primary = makeMomentsRec('adapter-onebot', 'adapter-onebot')
  const second = makeMomentsRec(
    'adapter-onebot@bot-93cb460f06547be5cfb8ee7d5d849254',
    'adapter-onebot@bot-93cb460f06547be5cfb8ee7d5d849254',
  )
  live.set(primary.key, primary)
  live.set(second.key, second)

  assert.doesNotThrow(() => validateTools(primary))
  assert.doesNotThrow(() => validateTools(second))

  const forPrimary = buildTools(session('adapter-onebot'))
  assert.ok(forPrimary.some((t) => t.name === 'aura-tool-moments_timeline'))
  assert.equal(conflicts.length, 0)

  const forSecond = buildTools(session('adapter-onebot@bot-93cb460f06547be5cfb8ee7d5d849254'))
  assert.ok(forSecond.some((t) => t.name === 'aura-tool-moments_timeline'))
  assert.equal(conflicts.length, 0, '第二实例不该因同名朋友圈工具被关掉')
})

test('不同插件抢同名工具时仍然冲突', () => {
  const live = new Map()
  const conflicts = []
  const { buildTools } = createContributions(
    live,
    () => ({}),
    (rec, err) => {
      conflicts.push({ key: rec.key, message: err.message })
      live.delete(rec.key)
    },
    () => {},
  )

  const left = {
    key: 'alpha',
    moduleId: 'alpha',
    id: 'alpha',
    tools: [() => [{ name: 'shared_probe', execute: async () => ({ ok: true }) }]],
    def: { platforms: ['*'], reusable: false },
    source: 'user',
  }
  const right = {
    key: 'beta',
    moduleId: 'beta',
    id: 'beta',
    tools: [() => [{ name: 'shared_probe', execute: async () => ({ ok: true }) }]],
    def: { platforms: ['*'], reusable: false },
    source: 'user',
  }
  live.set(left.key, left)
  live.set(right.key, right)

  buildTools(session('x'))
  assert.equal(conflicts.length, 1)
  assert.match(conflicts[0].message, /aura-tool-shared_probe/)
})
