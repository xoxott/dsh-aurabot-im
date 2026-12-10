import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalize } from '../../src/core/config/state/normalize.ts'

test('入站白名单：limitPrivate/limitGroups 显式 false 要能保留', () => {
  const c = normalize({
    inboundAccess: {
      limitPrivate: false,
      limitGroups: true,
      privateUsers: [],
      groups: [],
      blockedUsers: [],
      blockedGroups: [],
      allBots: [],
      blacklistEnabled: false,
    },
  })
  assert.equal(c.inboundAccess.limitPrivate, false, '显式关闭不应被强改回 true')
  assert.equal(c.inboundAccess.limitGroups, true)
})

test('入站白名单：缺字段时仍然默认要求白名单', () => {
  const d = normalize({})
  assert.equal(d.inboundAccess.limitPrivate, true)
  assert.equal(d.inboundAccess.limitGroups, true)
})
